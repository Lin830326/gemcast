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
      // Atomic create via tmp + hardlink (never leaves a 0-byte corrupt lock file on crash/ENOSPC).
      // Fallback to O_EXCL ('wx') with cleanup if hardlinks are unsupported on the filesystem.
      const tmp = `${filePath}.acq-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;
      const payload = JSON.stringify(record);
      try {
        fs.writeFileSync(tmp, payload, 'utf8');
        try {
          fs.linkSync(tmp, filePath);
          return new FileLease(filePath, token, opts.ttlMs, owner);
        } catch (linkErr) {
          const linkCode = (linkErr as NodeJS.ErrnoException).code;
          if (linkCode === 'EEXIST') {
            // Contended — fall through to stale check below
          } else if (linkCode === 'EPERM' || linkCode === 'EXDEV' || linkCode === 'ENOTSUP') {
            let fd: number | null = null;
            let created = false;
            try {
              fd = fs.openSync(filePath, 'wx');
              created = true;
              fs.writeSync(fd, payload);
              fs.closeSync(fd);
              fd = null;
              return new FileLease(filePath, token, opts.ttlMs, owner);
            } catch (wxErr) {
              if (fd !== null) {
                try {
                  fs.closeSync(fd);
                } catch {
                  // ignore
                }
              }
              if (created) {
                try {
                  fs.rmSync(filePath, { force: true });
                } catch {
                  // ignore
                }
              }
              if ((wxErr as NodeJS.ErrnoException).code !== 'EEXIST') throw wxErr;
            }
          } else {
            throw linkErr;
          }
        }
      } finally {
        try {
          fs.rmSync(tmp, { force: true });
        } catch {
          // ignore
        }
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
    const deadline = performance.now() + Math.max(0, opts.waitMs);
    const pollMs = opts.pollMs ?? 200;
    while (true) {
      if (opts.signal?.aborted) return null;
      const lease = FileLease.tryAcquire(filePath, opts);
      if (lease) return lease;
      if (opts.signal?.aborted || performance.now() >= deadline) return null;
      await sleep(pollMs, opts.signal);
      if (opts.signal?.aborted) return null;
    }
  }

  /**
   * Returns false when the lease was lost (stolen after expiry) or refresh could not be
   * atomically persisted — caller must stop writing.
   * Moves the lock file aside before verifying token to eliminate refresh TOCTOU Split-Brain.
   */
  refresh(): boolean {
    if (this.released) return false;
    const tomb = `${this.filePath}.refresh-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    const nextTmp = `${this.filePath}.next-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.renameSync(this.filePath, tomb);
    } catch {
      // Lock disappeared or could not be exclusively moved; verify ownership conservatively.
      return false;
    }

    try {
      const moved = readLeaseRecord(tomb);
      if (!moved || moved.token !== this.token) {
        // Another process legitimately holds this lock — restore it immediately!
        if (moved && !isLeaseStale(tomb, moved, Date.now())) {
          try {
            fs.linkSync(tomb, this.filePath);
          } catch {
            // Another process already re-claimed the slot
          }
        }
        return false;
      }

      const now = Date.now();
      const next: LeaseRecord = { ...moved, owner: this.owner, expiresAt: now + this.ttlMs };
      fs.writeFileSync(nextTmp, JSON.stringify(next), 'utf8');
      try {
        fs.linkSync(nextTmp, this.filePath);
        return true;
      } catch {
        // If someone raced in while slot was empty, do NOT overwrite their lease.
        const racer = readLeaseRecord(this.filePath);
        if (racer && racer.token !== this.token) {
          return false;
        }
        // Fallback rename only if slot is still vacant
        try {
          fs.renameSync(nextTmp, this.filePath);
          return true;
        } catch {
          return false;
        }
      }
    } catch {
      // Attempt best-effort restoration of our own record if write failed before placing nextTmp
      try {
        if (!fs.existsSync(this.filePath) && fs.existsSync(tomb)) {
          fs.linkSync(tomb, this.filePath);
        }
      } catch {
        // ignore
      }
      return false;
    } finally {
      try {
        fs.rmSync(tomb, { force: true });
      } catch {
        // ignore
      }
      try {
        fs.rmSync(nextTmp, { force: true });
      } catch {
        // ignore
      }
    }
  }

  isHeld(): boolean {
    if (this.released) return false;
    const rec = readLeaseRecordStable(this.filePath);
    return Boolean(rec && rec.token === this.token);
  }

  /**
   * Atomically move lock aside before verifying token so a stale owner can never
   * delete another process's newly acquired lease (eliminates release TOCTOU).
   */
  release(): void {
    if (this.released) return;
    this.released = true;
    const tomb = `${this.filePath}.rel-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.renameSync(this.filePath, tomb);
    } catch {
      return;
    }
    try {
      const moved = readLeaseRecord(tomb);
      if (moved && moved.token !== this.token && !isLeaseStale(tomb, moved, Date.now())) {
        try {
          fs.linkSync(tomb, this.filePath);
        } catch {
          // ignore if slot already re-claimed
        }
      }
    } finally {
      try {
        fs.rmSync(tomb, { force: true });
      } catch {
        // ignore
      }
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
  const deadline = performance.now() + timeoutMs;
  let lease: FileLease | null = null;
  let backoff = 5;
  while (!lease) {
    lease = FileLease.tryAcquire(lockPath, { ttlMs, owner: `mutex:${process.pid}` });
    if (lease) break;
    if (performance.now() >= deadline) {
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

  private read(strict = false): SessionFile {
    let lastErr: unknown;
    const maxAttempts = strict ? 8 : 3;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as Partial<SessionFile>;
        if (parsed && parsed.version === 1 && parsed.bindings && typeof parsed.bindings === 'object') {
          return { version: 1, bindings: parsed.bindings };
        }
        if (strict) {
          throw new Error('E_SESSION_STORE_CORRUPT: invalid sessions.json schema');
        }
        return { version: 1, bindings: {} };
      } catch (err) {
        lastErr = err;
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') return { version: 1, bindings: {} };
        if (attempt < maxAttempts - 1) sleepSync(10 + attempt * 10);
      }
    }
    if (strict) {
      throw new Error(
        `E_SESSION_STORE_READ_FAILED: refusing to overwrite sessions.json after transient/corrupt read failure (${String(lastErr)})`,
      );
    }
    return { version: 1, bindings: {} };
  }

  private write(data: SessionFile): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    writeFileAtomic(this.filePath, JSON.stringify(data, null, 2));
  }

  private mutate<T>(fn: (data: SessionFile) => T): T {
    return withFileMutexSync(this.lockPath, () => {
      const data = this.read(true);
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
