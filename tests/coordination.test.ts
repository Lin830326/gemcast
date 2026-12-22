import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { FileLease, SessionStore, isLeaseActive } from '../src/coordination.ts';
import { PROJECT_ROOT } from '../src/policy.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function runNodeInline(code: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code, '--', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d: string) => {
      stdout += d;
    });
    child.stderr.on('data', (d: string) => {
      stderr += d;
    });
    child.on('error', reject);
    child.on('close', (exitCode) => resolve({ code: exitCode ?? 1, stdout, stderr }));
  });
}

test('FileLease：互斥鎖定、fencing token 防止誤刪他人租約與 refresh 偵測失鎖', () => {
  const dir = makeTempDir('gw-lease-');
  const lockPath = path.join(dir, 'tab-1.lock');
  try {
    const lease1 = FileLease.tryAcquire(lockPath, { ttlMs: 10_000, owner: 'owner-1' });
    assert.ok(lease1);
    assert.equal(isLeaseActive(lockPath), true);

    // While lease1 is alive, another acquire fails
    const blocked = FileLease.tryAcquire(lockPath, { ttlMs: 10_000, owner: 'owner-2' });
    assert.equal(blocked, null);

    // Simulate lease1 expiring and being replaced by owner-2
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: process.pid,
        host: os.hostname(),
        token: 'foreign-token',
        owner: 'owner-2',
        acquiredAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      }),
      'utf8',
    );
    assert.equal(lease1.isHeld(), false);
    assert.equal(lease1.refresh(), false);

    // Releasing lease1 must NOT delete owner-2's lock file (fencing!)
    lease1.release();
    assert.equal(fs.existsSync(lockPath), true);
    const raw = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { token: string };
    assert.equal(raw.token, 'foreign-token');
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('混沌測試 #1：持有租約的子行程意外終止後，另一行程依死 PID 立即接管租約', async () => {
  const dir = makeTempDir('gw-deadpid-');
  const lockPath = path.join(dir, 'tab-crash.lock');
  try {
    // Spawn a real child process that exits immediately so we get a guaranteed-dead PID
    const deadPid = await new Promise<number>((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', 'process.exit(0)'], { stdio: 'ignore' });
      const pid = child.pid;
      child.on('error', reject);
      child.on('close', () => resolve(pid ?? 99999999));
    });

    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        pid: deadPid,
        host: os.hostname(),
        token: 'crashed-token',
        owner: 'crashed-mcp',
        acquiredAt: Date.now(),
        expiresAt: Date.now() + 600_000, // far in future, but PID is dead!
      }),
      'utf8',
    );

    assert.equal(isLeaseActive(lockPath), false);
    const recovered = FileLease.tryAcquire(lockPath, { ttlMs: 10_000, owner: 'survivor' });
    assert.ok(recovered, '應該立即接管死行程的租約');
    assert.equal(recovered.isHeld(), true);
    recovered.release();
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('混沌測試 #2：兩個並發 Node 子行程競爭 30 次限流（共 40 次請求）→ 恰 30 次成功、0 超發', async () => {
  const stateDir = makeTempDir('gw-race-rate-');
  const policyUrl = pathToFileURL(path.join(PROJECT_ROOT, 'src', 'policy.ts')).href;
  const script = `
    import { HourlyRateLimiter } from ${JSON.stringify(policyUrl)};
    const limiter = new HourlyRateLimiter(process.argv[1]);
    let okCount = 0;
    for (let i = 0; i < 20; i += 1) {
      const r = limiter.tryRecordDispatch(30);
      if (r.ok) okCount += 1;
    }
    process.stdout.write(String(okCount));
  `;
  try {
    const [p1, p2] = await Promise.all([
      runNodeInline(script, [stateDir]),
      runNodeInline(script, [stateDir]),
    ]);
    assert.equal(p1.code, 0, p1.stderr);
    assert.equal(p2.code, 0, p2.stderr);
    const totalOk = Number(p1.stdout.trim()) + Number(p2.stdout.trim());
    assert.equal(totalOk, 30, `預期總成功數為 30，實際為 ${totalOk}`);
  } finally {
    try {
      fs.rmSync(stateDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('混沌測試 #3：兩個並發 Node 子行程競爭同一分頁租約 → 零重疊持有區間', async () => {
  const dir = makeTempDir('gw-race-tab-');
  const lockPath = path.join(dir, 'tab-shared.lock');
  const coordUrl = pathToFileURL(path.join(PROJECT_ROOT, 'src', 'coordination.ts')).href;
  const script = `
    import { FileLease, sleep } from ${JSON.stringify(coordUrl)};
    const lockPath = process.argv[1];
    const intervals = [];
    for (let i = 0; i < 3; i += 1) {
      const lease = await FileLease.acquire(lockPath, { ttlMs: 10000, waitMs: 10000, pollMs: 15, owner: 'p-' + process.pid });
      if (!lease) throw new Error('failed to acquire');
      const start = Date.now();
      await sleep(30);
      const end = Date.now();
      lease.release();
      intervals.push([start, end]);
    }
    process.stdout.write(JSON.stringify(intervals));
  `;
  try {
    const [p1, p2] = await Promise.all([
      runNodeInline(script, [lockPath]),
      runNodeInline(script, [lockPath]),
    ]);
    assert.equal(p1.code, 0, p1.stderr);
    assert.equal(p2.code, 0, p2.stderr);
    const a = JSON.parse(p1.stdout) as Array<[number, number]>;
    const b = JSON.parse(p2.stdout) as Array<[number, number]>;
    assert.equal(a.length, 3);
    assert.equal(b.length, 3);
    for (const [s1, e1] of a) {
      for (const [s2, e2] of b) {
        // Strict overlap check (allowing 1ms clock granularity at boundary)
        assert.equal(s1 + 2 < e2 && s2 + 2 < e1, false, `偵測到重疊區間 [${s1},${e1}] vs [${s2},${e2}]`);
      }
    }
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('SessionStore：跨實例持久化、重新綁定、unbindTarget 與 prune 清理失效分頁', () => {
  const dir = makeTempDir('gw-sess-');
  try {
    const s1 = new SessionStore(dir);
    s1.bind('deck', 'tab-1');
    s1.bind('research', 'tab-2');
    assert.equal(s1.get('deck'), 'tab-1');

    const s2 = new SessionStore(dir);
    assert.equal(s2.get('research'), 'tab-2');

    // Rebinding tab-1 to another key removes old binding on tab-1
    s2.bind('slides', 'tab-1');
    assert.equal(s2.get('deck'), undefined);
    assert.equal(s2.get('slides'), 'tab-1');

    // Prune drops tabs no longer in browser
    s2.prune(new Set(['tab-1']));
    assert.equal(s2.get('research'), undefined);
    assert.equal(s2.get('slides'), 'tab-1');

    s2.unbindTarget('tab-1');
    assert.equal(s2.get('slides'), undefined);
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('回歸測試（紅隊漏洞）：FileLease.acquire 已 abort signal 絕不搶鎖、refresh/release 不覆寫或誤刪他人租約', async () => {
  const dir = makeTempDir('gw-lease-reg-');
  const lockPath = path.join(dir, 'tab-reg.lock');
  try {
    // 1. Pre-aborted signal must return null without creating the lock file
    const ac = new AbortController();
    ac.abort();
    const abortedLease = await FileLease.acquire(lockPath, {
      ttlMs: 5_000,
      waitMs: 500,
      signal: ac.signal,
    });
    assert.equal(abortedLease, null);
    assert.equal(fs.existsSync(lockPath), false);

    // 2. Old owner calling refresh()/release() after lease was legitimately stolen must preserve new owner's lock
    const leaseA = FileLease.tryAcquire(lockPath, { ttlMs: 30, owner: 'owner-A' });
    assert.ok(leaseA);
    await new Promise((r) => setTimeout(r, 60));

    const leaseB = FileLease.tryAcquire(lockPath, { ttlMs: 30_000, owner: 'owner-B' });
    assert.ok(leaseB);
    assert.notEqual(leaseB.token, leaseA.token);

    assert.equal(leaseA.refresh(), false);
    assert.equal(leaseB.isHeld(), true, 'owner-A refresh() must NOT clobber owner-B lock');

    leaseA.release();
    assert.equal(leaseB.isHeld(), true, 'owner-A release() must NOT delete owner-B lock');

    // Valid refresh on live leaseB succeeds
    assert.equal(leaseB.refresh(), true);
    assert.equal(leaseB.isHeld(), true);
    leaseB.release();
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  }
});

test('回歸測試（紅隊漏洞）：SessionStore.mutate 遇損毀 sessions.json 必拋錯拒絕覆寫清空', () => {
  const dir = makeTempDir('gw-sess-corrupt-');
  try {
    fs.writeFileSync(path.join(dir, 'sessions.json'), '{corrupt-json', 'utf8');
    const store = new SessionStore(dir);
    assert.throws(() => store.bind('arch', 'tab-99'), /E_SESSION_STORE_READ_FAILED/);
    // File must remain untouched on disk rather than wiped to empty bindings
    assert.equal(fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8'), '{corrupt-json');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
  }
});
