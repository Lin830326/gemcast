import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Cross-process coordination plane.
 *
 * Every MCP client (Antigravity, Claude Code, Codex, Cursor, ...) spawns its own
 * `mcp_server.ts` process, yet all of them drive the SAME isolated Chrome. In-process
 * Sets/Maps therefore cannot prevent two processes from typing into the same tab.
 * This module provides file-system based primitives that are atomic on NTFS, APFS
 * and ext4:
 *   - FileLease: exclusive, TTL-bound, PID-liveness-aware lease with a fencing token.
 *   - withFileMutexSync: short critical sections (rate limiter, session store).
 *   - SessionStore: persistent sessionKey -> CDP targetId bindings shared by all processes.
 */

const STALE_CORRUPT_LOCK_MS = 30_000;
const sleepCell = new Int32Array(new SharedArrayBuffer(4));

export function sleepSync(ms: number): void {
  if (ms <= 0) return;
  Atomics.wait(sleepCell, 0, 0, ms);
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM => process exists but belongs to another user/session.
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function safeLockName(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 120);
  return cleaned || 'lock';
}

export interface LeaseRecord {
  pid: number;
  host: string;
  token: string;
  owner: string;
  acquiredAt: number;
  expiresAt: number;
}

function readLeaseRecord(filePath: string): LeaseRecord | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<LeaseRecord>;
    if (
      typeof parsed.pid !== 'number' ||
      typeof parsed.host !== 'string' ||
      typeof parsed.token !== 'string' ||
      typeof parsed.expiresAt !== 'number'
    ) {
      return null;
    }
    return {
      pid: parsed.pid,
      host: parsed.host,
      token: parsed.token,
      owner: typeof parsed.owner === 'string' ? parsed.owner : '',
      acquiredAt: typeof parsed.acquiredAt === 'number' ? parsed.acquiredAt : 0,
      expiresAt: parsed.expiresAt,
    };
  } catch {
    return null;
  }
}

function readLeaseRecordStable(filePath: string): LeaseRecord | null {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const rec = readLeaseRecord(filePath);
    if (rec || !fs.existsSync(filePath)) return rec;
    sleepSync(5 + attempt * 10);
  }
  return readLeaseRecord(filePath);
}

function isLeaseStale(filePath: string, rec: LeaseRecord | null, nowMs: number): boolean {
  if (!rec) {
    // Unreadable/corrupt (possibly mid-write): stale only once it has been around for a while.
    try {
      return nowMs - fs.statSync(filePath).mtimeMs > STALE_CORRUPT_LOCK_MS;
    } catch {
      return true;
    }
  }
  if (rec.expiresAt <= nowMs) return true;
  if (rec.host === os.hostname() && !isPidAlive(rec.pid)) return true;
  return false;
}

/**
 * tmp + rename. On Windows, MoveFileEx fails with EPERM/EBUSY/EACCES while another
 * process holds the destination open for reading, so retry with a short backoff.
 */
export function writeFileAtomic(filePath: string, content: string): void {
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  let lastErr: unknown;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      fs.renameSync(tmp, filePath);
      return;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break;
      sleepSync(5 + attempt * 5);
    }
  }
  fs.rmSync(tmp, { force: true });
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

export interface LeaseOptions {
  ttlMs: number;
  owner?: string;
}

export class FileLease {
  readonly filePath: string;
  readonly token: string;
  private readonly ttlMs: number;
  private readonly owner: string;
  private released = false;

  private constructor(filePath: string, token: string, ttlMs: number, owner: string) {
    this.filePath = filePath;
    this.token = token;
    this.ttlMs = ttlMs;
    this.owner = owner;
  }

  static tryAcquire(filePath: string, opts: LeaseOptions): FileLease | null {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const owner = opts.owner ?? `pid:${process.pid}`;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const now = Date.now();
      const token = crypto.randomUUID();
      const record: LeaseRecord = {
        pid: process.pid,
        host: os.hostname(),
        token,
        owner,
        acquiredAt: now,
        expiresAt: now + opts.ttlMs,
      };
      let fd: number | null = null;
      try {
        fd = fs.openSync(filePath, 'wx');
        fs.writeSync(fd, JSON.stringify(record));
        fs.closeSync(fd);
        fd = null;
        return new FileLease(filePath, token, opts.ttlMs, owner);
      } catch (err) {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // ignore
          }
        }
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }

      const existing = readLeaseRecordStable(filePath);
      if (!isLeaseStale(filePath, existing, Date.now())) return null;

      // Steal a stale lease: move it aside atomically, then double-check we moved
      // exactly the record we judged stale (another process may have replaced it).
      const tomb = `${filePath}.stale-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
      try {
        fs.renameSync(filePath, tomb);
      } catch {
        continue;
      }
      const moved = readLeaseRecord(tomb);
      const sameRecord =
        (existing === null && moved === null) ||
        (existing !== null && moved !== null && existing.token === moved.token);
      if (!sameRecord && moved && !isLeaseStale(tomb, moved, Date.now())) {
        // We displaced a fresh lease: restore it if the slot is still empty.
        try {
          fs.linkSync(tomb, filePath);
        } catch {
          // Someone else already took the slot; the displaced owner will detect
          // the loss on its next refresh() and abort cleanly (fencing).
        }
      }
      fs.rmSync(tomb, { force: true });
    }
    return null;
  }

  static async acquire(
    filePath: string,
    opts: LeaseOptions & { waitMs: number; pollMs?: number; signal?: AbortSignal },
  ): Promise<FileLease | null> {
    const deadline = Date.now() + Math.max(0, opts.waitMs);
    const pollMs = opts.pollMs ?? 200;
    while (true) {
      const lease = FileLease.tryAcquire(filePath, opts);
      if (lease) return lease;
      if (opts.signal?.aborted || Date.now() >= deadline) return null;
      await sleep(pollMs, opts.signal);
    }
  }

  /** Returns false when the lease was lost (stolen after expiry) — caller must stop writing. */
  refresh(): boolean {
    if (this.released) return false;
    const rec = readLeaseRecordStable(this.filePath);
    if (!rec || rec.token !== this.token) return false;
    const now = Date.now();
    try {
      const next: LeaseRecord = { ...rec, owner: this.owner, expiresAt: now + this.ttlMs };
      writeFileAtomic(this.filePath, JSON.stringify(next));
    } catch {
      // Transient FS contention: the lease is still ours (token matched), only the
      // expiry was not extended this round. TTL is sized to survive missed refreshes.
    }
    return true;
  }

  isHeld(): boolean {
    if (this.released) return false;
    const rec = readLeaseRecordStable(this.filePath);
    return Boolean(rec && rec.token === this.token);
  }

  release(): void {
    if (this.released) return;
    this.released = true;
    const rec = readLeaseRecordStable(this.filePath);
    if (rec && rec.token === this.token) {
      fs.rmSync(this.filePath, { force: true });
    }
  }
}

/** Inspect a lease without acquiring it (true = actively held by a live owner). */
export function isLeaseActive(filePath: string): boolean {
  if (!fs.existsSync(filePath)) return false;
  return !isLeaseStale(filePath, readLeaseRecordStable(filePath), Date.now());
}

export function withFileMutexSync<T>(
  lockPath: string,
  fn: () => T,
  opts: { timeoutMs?: number; ttlMs?: number } = {},
): T {
  const timeoutMs = opts.timeoutMs ?? 5_000;
  const ttlMs = opts.ttlMs ?? 10_000;
  const deadline = Date.now() + timeoutMs;
  let lease: FileLease | null = null;
  let backoff = 5;
  while (!lease) {
    lease = FileLease.tryAcquire(lockPath, { ttlMs, owner: `mutex:${process.pid}` });
    if (lease) break;
    if (Date.now() >= deadline) {
      throw new Error(`E_LOCK_TIMEOUT: could not acquire ${path.basename(lockPath)} within ${timeoutMs}ms`);
    }
    sleepSync(backoff + Math.floor(Math.random() * 5));
    backoff = Math.min(50, backoff * 2);
  }
  try {
    return fn();
  } finally {
    lease.release();
  }
}

interface SessionBinding {
  targetId: string;
  updatedAt: number;
}

interface SessionFile {
  version: 1;
  bindings: Record<string, SessionBinding>;
}

export class SessionStore {
  private readonly filePath: string;
  private readonly lockPath: string;

  constructor(dir: string) {
    this.filePath = path.join(dir, 'sessions.json');
    this.lockPath = path.join(dir, 'locks', 'sessions.mutex');
  }

  private read(): SessionFile {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<SessionFile>;
        if (parsed && parsed.version === 1 && parsed.bindings && typeof parsed.bindings === 'object') {
          return { version: 1, bindings: parsed.bindings };
        }
        return { version: 1, bindings: {} };
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') return { version: 1, bindings: {} };
        if (attempt < 2) sleepSync(10);
      }
    }
    return { version: 1, bindings: {} };
  }

  private write(data: SessionFile): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeFileAtomic(this.filePath, JSON.stringify(data, null, 2));
  }

  private mutate<T>(fn: (data: SessionFile) => T): T {
    return withFileMutexSync(this.lockPath, () => {
      const data = this.read();
      const result = fn(data);
      this.write(data);
      return result;
    });
  }

  get(sessionKey: string): string | undefined {
    return this.read().bindings[sessionKey]?.targetId;
  }

  snapshot(): Record<string, SessionBinding> {
    return this.read().bindings;
  }

  bind(sessionKey: string, targetId: string): void {
    this.mutate((data) => {
      for (const [key, b] of Object.entries(data.bindings)) {
        if (b.targetId === targetId && key !== sessionKey) delete data.bindings[key];
      }
      data.bindings[sessionKey] = { targetId, updatedAt: Date.now() };
    });
  }

  touch(sessionKey: string): void {
    this.mutate((data) => {
      const b = data.bindings[sessionKey];
      if (b) b.updatedAt = Date.now();
    });
  }

  unbindTarget(targetId: string): void {
    this.mutate((data) => {
      for (const [key, b] of Object.entries(data.bindings)) {
        if (b.targetId === targetId) delete data.bindings[key];
      }
    });
  }

  /** Drop bindings whose tab no longer exists in the browser. */
  prune(liveTargetIds: Set<string>): void {
    const current = this.read().bindings;
    const hasDead = Object.values(current).some((b) => !liveTargetIds.has(b.targetId));
    if (!hasDead) return;
    this.mutate((data) => {
      for (const [key, b] of Object.entries(data.bindings)) {
        if (!liveTargetIds.has(b.targetId)) delete data.bindings[key];
      }
    });
  }
}
