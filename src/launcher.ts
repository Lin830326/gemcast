import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileLease, isPidAlive, sleep, writeFileAtomic } from './coordination.ts';
import { readDevToolsActivePort, resolveEndpoint, type ResolvedEndpoint } from './endpoint.ts';
import {
  canonicalizePath,
  isIsolatedProfilePath,
  type SessionMarker,
  type WorkerPolicyConfig,
} from './policy.ts';

/**
 * Isolated Chrome launcher — single source of truth for flags (the PowerShell / Bash
 * scripts are thin wrappers around `node src/cli.ts launch`).
 *
 * Flag rationale:
 *  --remote-debugging-port=0            OS-assigned ephemeral port => no collision with 9222 users.
 *  --remote-debugging-address=127.0.0.1 loopback only.
 *  --disable-backgrounding-occluded-windows / CalculateNativeWinOcclusion
 *                                       a worker window hidden behind Desktop Gemini or the IDE
 *                                       must stay "visible" so streaming, rAF and lazy images run.
 *  --disable-renderer-backgrounding / --disable-background-timer-throttling /
 *  IntensiveWakeUpThrottling            keep polling & Gemini's own timers at full speed.
 *  --hide-crash-restore-bubble          no modal UI after an unclean shutdown.
 * We deliberately do NOT pass --enable-automation (infobar + Google sign-in friction).
 */
export const WORKER_CHROME_FLAGS: readonly string[] = [
  '--remote-debugging-address=127.0.0.1',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling',
  '--hide-crash-restore-bubble',
];

export const WORKER_START_URL = 'https://gemini.google.com/app';

export function buildChromeArgs(opts: { port: number; profileDir: string; startUrl?: string }): string[] {
  if (!Number.isInteger(opts.port) || opts.port < 0 || opts.port > 65535) {
    throw new Error(`E_POLICY_INVALID_PORT: ${opts.port}`);
  }
  return [
    `--remote-debugging-port=${opts.port}`,
    `--user-data-dir=${opts.profileDir}`,
    ...WORKER_CHROME_FLAGS,
    opts.startUrl ?? WORKER_START_URL,
  ];
}

/**
 * Plain, unmodified Chrome arguments for first-time manual Google Sign-In on a new device/network.
 * Deliberately omits --remote-debugging-port, --remote-debugging-address, and background-throttling
 * flags so accounts.google.com sees a standard undebugged Chrome window on the isolated profile.
 */
export function buildLoginChromeArgs(opts: { profileDir: string; startUrl?: string }): string[] {
  return [
    `--user-data-dir=${opts.profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    opts.startUrl ?? WORKER_START_URL,
  ];
}

export function chromeCandidates(): string[] {
  if (process.platform === 'win32') {
    const roots = [
      process.env.ProgramFiles,
      process.env['ProgramFiles(x86)'],
      process.env.LOCALAPPDATA,
    ].filter((r): r is string => Boolean(r));
    return roots.map((r) => path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      path.join(os.homedir(), 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'];
  const out: string[] = [];
  for (const n of names) for (const d of dirs) out.push(path.join(d, n));
  return out;
}

export function resolveChromePath(explicit?: string): string | null {
  const candidates = [explicit, process.env.GEMINI_WORKER_CHROME_PATH, ...chromeCandidates()].filter(
    (p): p is string => typeof p === 'string' && p.trim().length > 0,
  );
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch {
      // try next
    }
  }
  return null;
}

function windowsChromeUsesProfile(profileDir: string): boolean | null {
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | ForEach-Object { $_.CommandLine }",
      ],
      { encoding: 'utf8', timeout: 10_000, windowsHide: true },
    );
    const needle = profileDir.replace(/[\\/]+$/, '').toLowerCase();
    return out
      .split(/\r?\n/)
      .some((line) => {
        const lower = line.toLowerCase();
        const idx = lower.indexOf('--user-data-dir=');
        if (idx < 0) return false;
        const rest = lower.slice(idx + '--user-data-dir='.length).replace(/^"/, '');
        return rest.startsWith(needle) && /^["\s\\/]|^$/.test(rest.slice(needle.length));
      });
  } catch {
    return null;
  }
}

/** Whether a Chrome process currently owns the profile (Chrome's process singleton). */
export function inspectProfileLock(profileDir: string): 'IN_USE' | 'FREE' {
  if (process.platform === 'win32') {
    const lockfile = path.join(profileDir, 'lockfile');
    if (fs.existsSync(lockfile)) {
      try {
        const fd = fs.openSync(lockfile, 'r+');
        fs.closeSync(fd);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return 'IN_USE';
      }
    }
    // `lockfile` is not always present/locked; the process table is authoritative.
    return windowsChromeUsesProfile(profileDir) === true ? 'IN_USE' : 'FREE';
  }
  const singleton = path.join(profileDir, 'SingletonLock');
  try {
    const target = fs.readlinkSync(singleton); // "<hostname>-<pid>"
    const m = /-(\d+)$/.exec(target);
    if (!m) return 'IN_USE';
    const host = target.slice(0, target.length - m[0].length);
    if (host && host !== os.hostname()) return 'IN_USE';
    return isPidAlive(Number(m[1])) ? 'IN_USE' : 'FREE';
  } catch {
    return 'FREE';
  }
}

export interface DesktopGeminiInfo {
  platform: NodeJS.Platform;
  installed: boolean;
  running: boolean | null;
  installDir?: string;
  userDataDir?: string;
  sharesProfileWithWorker: boolean;
  notes: string[];
}

export function inspectDesktopGemini(workerProfileDir: string): DesktopGeminiInfo {
  const notes: string[] = [];
  let installDir: string | undefined;
  let userDataDir: string | undefined;
  let running: boolean | null = null;

  if (process.platform === 'win32') {
    installDir = process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google', 'Gemini') : undefined;
    userDataDir = process.env.APPDATA ? path.join(process.env.APPDATA, 'gemini') : undefined;
    try {
      const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq Gemini.exe', '/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        timeout: 3_000,
        windowsHide: true,
      });
      running = /"Gemini\.exe"/i.test(out);
    } catch {
      running = null;
    }
  } else if (process.platform === 'darwin') {
    installDir = '/Applications/Gemini.app';
    userDataDir = path.join(os.homedir(), 'Library', 'Application Support', 'Gemini');
    try {
      execFileSync('pgrep', ['-x', 'Gemini'], { timeout: 3_000 });
      running = true;
    } catch {
      running = false;
    }
  }

  const installed = Boolean(installDir && fs.existsSync(installDir));
  const canonicalWorker = canonicalizePath(workerProfileDir).toLowerCase();
  const sharesProfileWithWorker = Boolean(
    userDataDir && canonicalWorker.startsWith(canonicalizePath(userDataDir).toLowerCase()),
  );
  if (installed) {
    notes.push('桌面版 Gemini 為 Electron 程式，啟動時拒絕任何 remote-debugging 參數，因此不會佔用 CDP 埠。');
    notes.push('worker 不送出任何作業系統層級按鍵/滑鼠事件，也不呼叫 Page.bringToFront，不會觸發桌面版 Overlay 失焦隱藏或全域快捷鍵。');
  }
  return { platform: process.platform, installed, running, installDir, userDataDir, sharesProfileWithWorker, notes };
}

export interface LaunchResult {
  ok: boolean;
  status: 'ALREADY_RUNNING' | 'LAUNCHED' | 'BLOCKED' | 'ERROR';
  code?: string;
  details: string;
  profileDir: string;
  endpoint?: ResolvedEndpoint;
  chromePath?: string;
  pid?: number;
}

export interface LaunchOptions {
  policy: WorkerPolicyConfig;
  profileDir: string;
  chromePath?: string;
  port?: number;
  timeoutMs?: number;
  spawnImpl?: typeof spawn;
}

export interface CleanLoginOptions {
  policy: WorkerPolicyConfig;
  profileDir: string;
  chromePath?: string;
  startUrl?: string;
  spawnImpl?: typeof spawn;
  profileLockInspector?: (profileDir: string) => 'IN_USE' | 'FREE';
}

function writeMarker(markerPath: string, marker: SessionMarker): void {
  writeFileAtomic(markerPath, JSON.stringify(marker, null, 2));
}

export function coordinationDirFor(profileDir: string): string {
  return path.join(canonicalizePath(profileDir), 'gemini-worker-state');
}

/** Serialized across processes: concurrent MCP servers must not double-launch / delete each other's DevToolsActivePort. */
export async function launchIsolatedChrome(opts: LaunchOptions): Promise<LaunchResult> {
  const profileDir = canonicalizePath(opts.profileDir);
  if (!isIsolatedProfilePath(profileDir, opts.policy.isolatedProfileDirName)) {
    return {
      ok: false,
      status: 'BLOCKED',
      code: 'E_SHARED_CHROME_PROFILE',
      details: `拒絕使用非隔離 Profile（日常瀏覽器或桌面版 Gemini）：${profileDir}`,
      profileDir,
    };
  }
  const lease = await FileLease.acquire(path.join(coordinationDirFor(profileDir), 'locks', 'launch.lock'), {
    ttlMs: 60_000,
    waitMs: (opts.timeoutMs ?? 20_000) + 10_000,
    owner: `launch:${process.pid}`,
  });
  if (!lease) {
    return { ok: false, status: 'ERROR', code: 'E_LAUNCH_LOCK_TIMEOUT', details: '等待其他行程啟動隔離 Chrome 逾時。', profileDir };
  }
  try {
    return await launchIsolatedChromeLocked({ ...opts, profileDir });
  } finally {
    lease.release();
  }
}

async function launchIsolatedChromeLocked(opts: LaunchOptions): Promise<LaunchResult> {
  const { policy } = opts;
  const profileDir = opts.profileDir;
  const port = opts.port ?? policy.cdpPort;

  if (!isIsolatedProfilePath(profileDir, policy.isolatedProfileDirName)) {
    return {
      ok: false,
      status: 'BLOCKED',
      code: 'E_SHARED_CHROME_PROFILE',
      details: `拒絕使用非隔離 Profile（日常瀏覽器或桌面版 Gemini）：${profileDir}`,
      profileDir,
    };
  }

  const existing = await resolveEndpoint(profileDir, policy, { timeoutMs: 1_500 });
  if (existing.ok) {
    return {
      ok: true,
      status: 'ALREADY_RUNNING',
      details: `隔離 Chrome 已在 127.0.0.1:${existing.port} 運行（身分已驗證）。`,
      profileDir,
      endpoint: existing,
    };
  }

  if (inspectProfileLock(profileDir) === 'IN_USE') {
    return {
      ok: false,
      status: 'BLOCKED',
      code: existing.code === 'CHROME_OFFLINE' ? 'E_PROFILE_IN_USE_NO_CDP' : existing.code,
      details:
        '隔離 Profile 正被一個無法驗證 CDP 身分的 Chrome 使用中（可能是舊版固定埠啟動或未開除錯埠）。請關閉所有「GeminiWorkerChrome」視窗後重試。',
      profileDir,
    };
  }

  if (port !== 0) {
    try {
      await fetch(`http://${policy.cdpHost}:${port}/json/version`, { signal: AbortSignal.timeout(800) });
      return {
        ok: false,
        status: 'BLOCKED',
        code: 'E_CDP_PORT_OCCUPIED',
        details: `127.0.0.1:${port} 已被其他除錯瀏覽器佔用。建議將 policy.cdpPort 設為 0（自動臨時埠）。`,
        profileDir,
      };
    } catch {
      // port free => good
    }
  }

  const chromePath = resolveChromePath(opts.chromePath ?? policy.chromePath);
  if (!chromePath) {
    return {
      ok: false,
      status: 'ERROR',
      code: 'E_CHROME_NOT_FOUND',
      details: '找不到 Chrome/Chromium 執行檔，請以 --chrome-path 或 GEMINI_WORKER_CHROME_PATH 指定。',
      profileDir,
    };
  }

  fs.mkdirSync(profileDir, { recursive: true });
  // A stale DevToolsActivePort would make us wait on a dead endpoint.
  fs.rmSync(path.join(profileDir, 'DevToolsActivePort'), { force: true });

  const markerPath = path.join(profileDir, policy.sessionMarkerFile);
  const baseMarker: SessionMarker = {
    port,
    requestedPort: port,
    profileDir,
    startedAt: new Date().toISOString(),
    marker: policy.sessionMarkerTag,
  };
  writeMarker(markerPath, baseMarker);

  const spawnImpl = opts.spawnImpl ?? spawn;
  const child = spawnImpl(chromePath, buildChromeArgs({ port, profileDir }), {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.on('error', () => {
    // surfaced by the readiness timeout below
  });
  child.unref();

  const deadline = Date.now() + (opts.timeoutMs ?? 20_000);
  while (Date.now() < deadline) {
    await sleep(250);
    const dap = readDevToolsActivePort(profileDir);
    if (!dap && port === 0) continue;
    if (!dap && port !== 0) {
      // Fixed-port mode: Chrome may not write DevToolsActivePort; bind the GUID we observe
      // on the port we just verified was free before spawning.
      try {
        const res = await fetch(`http://${policy.cdpHost}:${port}/json/version`, { signal: AbortSignal.timeout(800) });
        const ver = (await res.json()) as { webSocketDebuggerUrl?: string };
        const wsPath = new URL(String(ver.webSocketDebuggerUrl ?? '')).pathname;
        writeMarker(markerPath, { ...baseMarker, browserWsPath: wsPath, pid: child.pid });
      } catch {
        continue;
      }
    }
    const resolved = await resolveEndpoint(profileDir, policy, { timeoutMs: 1_500 });
    if (resolved.ok) {
      writeMarker(markerPath, {
        ...baseMarker,
        port: resolved.port,
        browserWsPath: new URL(resolved.browserWsUrl).pathname,
        pid: child.pid,
      });
      return {
        ok: true,
        status: 'LAUNCHED',
        details: `隔離 Chrome 已啟動：127.0.0.1:${resolved.port}（${resolved.browserVersion}）。首次使用請在視窗中手動登入 Google。`,
        profileDir,
        endpoint: resolved,
        chromePath,
        pid: child.pid,
      };
    }
  }

  return {
    ok: false,
    status: 'ERROR',
    code: 'E_LAUNCH_TIMEOUT',
    details: '已啟動 Chrome，但逾時內未取得可驗證的 CDP 端點（DevToolsActivePort）。',
    profileDir,
    chromePath,
    pid: child.pid,
  };
}

/**
 * Launches a clean, undebugged Chrome instance on the isolated profile for manual first-time
 * Google Sign-In (avoids Google's "This browser or app may not be secure" block on fresh devices
 * or networks when --remote-debugging-port is active). Refuses to run if the profile is already
 * locked by an active debug Chrome process (which would otherwise reuse the debugged process).
 */
export async function launchCleanLoginChrome(opts: CleanLoginOptions): Promise<LaunchResult> {
  const profileDir = canonicalizePath(opts.profileDir);
  if (!isIsolatedProfilePath(profileDir, opts.policy.isolatedProfileDirName)) {
    return {
      ok: false,
      status: 'BLOCKED',
      code: 'E_SHARED_CHROME_PROFILE',
      details: `拒絕使用非隔離 Profile（日常瀏覽器或桌面版 Gemini）：${profileDir}`,
      profileDir,
    };
  }

  const lease = await FileLease.acquire(path.join(coordinationDirFor(profileDir), 'locks', 'launch.lock'), {
    ttlMs: 30_000,
    waitMs: 10_000,
    owner: `login:${process.pid}`,
  });
  if (!lease) {
    return {
      ok: false,
      status: 'ERROR',
      code: 'E_LAUNCH_LOCK_TIMEOUT',
      details: '等待其他行程釋放隔離 Chrome 啟動鎖逾時。',
      profileDir,
    };
  }

  try {
    const lockInspector = opts.profileLockInspector ?? inspectProfileLock;
    if (lockInspector(profileDir) === 'IN_USE') {
      return {
        ok: false,
        status: 'BLOCKED',
        code: 'E_PROFILE_IN_USE',
        details:
          '隔離 Profile 正被開啟中的 Chrome 使用中（若直接啟動會沿用原本帶有 --remote-debugging-port 的行程）。請先關閉所有隔離 Chrome 視窗後，再執行 node src/cli.ts login。',
        profileDir,
      };
    }

    const chromePath = resolveChromePath(opts.chromePath ?? opts.policy.chromePath);
    if (!chromePath) {
      return {
        ok: false,
        status: 'ERROR',
        code: 'E_CHROME_NOT_FOUND',
        details: '找不到 Chrome/Chromium 執行檔，請以 --chrome-path 或 GEMINI_WORKER_CHROME_PATH 指定。',
        profileDir,
      };
    }

    fs.mkdirSync(profileDir, { recursive: true });
    // Clear any stale DevToolsActivePort from a previous debug session.
    fs.rmSync(path.join(profileDir, 'DevToolsActivePort'), { force: true });

    const spawnImpl = opts.spawnImpl ?? spawn;
    const child = spawnImpl(
      chromePath,
      buildLoginChromeArgs({ profileDir, startUrl: opts.startUrl }),
      {
        detached: true,
        stdio: 'ignore',
        windowsHide: false,
      },
    );
    child.on('error', () => {
      // handled by user observing browser window or explicit spawn throw
    });
    child.unref();

    return {
      ok: true,
      status: 'LAUNCHED',
      details:
        '已以純原生 Chrome（無 --remote-debugging-port、無額外節流旗標）開啟隔離 Profile。請在視窗內親自完成 Google 登入並確認看到 Gemini 對話頁後，關閉該 Chrome 視窗，再執行 node src/cli.ts launch 與 health。',
      profileDir,
      chromePath,
      pid: child.pid,
    };
  } finally {
    lease.release();
  }
}
