import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  HourlyRateLimiter,
  isAllowedImageUrl,
  isAllowedOrigin,
  isConfidentialPath,
  isIsolatedProfilePath,
  isLoopbackHost,
  isSafeOutputDir,
  loadPolicy,
  resolveDefaultStateDir,
  resolveImplicitWorkspacePath,
  resolveSafeDefaultOutDir,
  verifySessionMarker,
} from '../src/policy.ts';

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('isLoopbackHost：僅接受 127.0.0.1 與 localhost', () => {
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isLoopbackHost('localhost'), true);
  assert.equal(isLoopbackHost(' LOCALHOST '), true);
  assert.equal(isLoopbackHost('0.0.0.0'), false);
  assert.equal(isLoopbackHost('192.168.1.10'), false);
  assert.equal(isLoopbackHost('example.com'), false);
});

test('isAllowedOrigin：僅放行 https://gemini.google.com', () => {
  const allowed = ['https://gemini.google.com'];
  assert.equal(isAllowedOrigin('https://gemini.google.com/app', allowed), true);
  assert.equal(isAllowedOrigin('https://gemini.google.com/app/123?hl=zh-TW', allowed), true);
  assert.equal(isAllowedOrigin('http://gemini.google.com/app', allowed), false);
  assert.equal(isAllowedOrigin('https://accounts.google.com/ServiceLogin', allowed), false);
  assert.equal(isAllowedOrigin('https://evil.example.com/?next=https://gemini.google.com', allowed), false);
  assert.equal(isAllowedOrigin('javascript:alert(1)', allowed), false);
});

test('isAllowedImageUrl：允許 data/blob/白名單 Google 靜態網域並拒絕外部網域', () => {
  const policy = loadPolicy();
  const suffixes = policy.allowedImageHostSuffixes;
  assert.equal(isAllowedImageUrl('data:image/png;base64,iVBORw0KGgo=', suffixes), true);
  assert.equal(isAllowedImageUrl('blob:https://gemini.google.com/abc-123', suffixes), true);
  assert.equal(isAllowedImageUrl('https://lh3.googleusercontent.com/gg/abc', suffixes), true);
  assert.equal(isAllowedImageUrl('https://lh3.google.com/gg/abc', suffixes), true);
  assert.equal(isAllowedImageUrl('https://evil.com/steal.png', suffixes), false);
  assert.equal(isAllowedImageUrl('http://lh3.googleusercontent.com/gg/abc', suffixes), false);
  assert.equal(isAllowedImageUrl('http://lh3.google.com/gg/abc', suffixes), false);
});

test('isIsolatedProfilePath：拒絕 Windows/macOS/Linux 日常瀏覽器 Profile，接受專屬 GeminiWorkerChrome', () => {
  assert.equal(
    isIsolatedProfilePath('C:\\Users\\Demo\\AppData\\Local\\Google\\Chrome\\User Data', 'GeminiWorkerChrome'),
    false,
  );
  assert.equal(
    isIsolatedProfilePath('C:\\Users\\Demo\\AppData\\Local\\Microsoft\\Edge\\User Data\\Default', 'GeminiWorkerChrome'),
    false,
  );
  assert.equal(
    isIsolatedProfilePath('/Users/demo/Library/Application Support/Google/Chrome', 'GeminiWorkerChrome'),
    false,
  );
  assert.equal(
    isIsolatedProfilePath('/home/demo/.config/google-chrome', 'GeminiWorkerChrome'),
    false,
  );
  // Desktop Gemini (Electron) directories must also be blocked
  assert.equal(
    isIsolatedProfilePath('C:\\Users\\Demo\\AppData\\Roaming\\gemini', 'GeminiWorkerChrome'),
    false,
  );
  assert.equal(
    isIsolatedProfilePath('C:\\Users\\Demo\\AppData\\Local\\Google\\Gemini', 'GeminiWorkerChrome'),
    false,
  );
  assert.equal(
    isIsolatedProfilePath('/Users/demo/Library/Application Support/Gemini', 'GeminiWorkerChrome'),
    false,
  );
  assert.equal(
    isIsolatedProfilePath('/home/demo/.config/gemini', 'GeminiWorkerChrome'),
    false,
  );
  assert.equal(
    isIsolatedProfilePath('C:\\Users\\Demo\\AppData\\Local\\GeminiWorkerChrome', 'GeminiWorkerChrome'),
    true,
  );
  assert.equal(
    isIsolatedProfilePath('/home/demo/.local/share/GeminiWorkerChrome', 'GeminiWorkerChrome'),
    true,
  );
});

test('isConfidentialPath 與 isSafeOutputDir：封鎖 .ssh、.aws、.env、.pem 與系統根目錄', () => {
  const policy = loadPolicy();
  assert.equal(isConfidentialPath('C:\\Users\\Demo\\.ssh\\id_rsa', policy), true);
  assert.equal(isConfidentialPath('C:\\Users\\Demo\\.aws\\credentials', policy), true);
  assert.equal(isConfidentialPath('C:\\work\\project\\.env', policy), true);
  assert.equal(isConfidentialPath('C:\\work\\project\\.env.production', policy), true);
  assert.equal(isConfidentialPath('C:\\work\\certs\\server.pem', policy), true);
  assert.equal(isConfidentialPath('C:\\Users\\Demo\\Documents\\notes\\public.md', policy), false);
  assert.equal(isConfidentialPath('C:\\Users\\Demo\\Documents\\my-project\\src\\app.ts', policy), false);

  assert.equal(isSafeOutputDir('C:\\', policy), false);
  assert.equal(isSafeOutputDir('C:\\Windows\\Temp', policy), false);
  assert.equal(isSafeOutputDir('/', policy), false);
  assert.equal(isSafeOutputDir('/etc/nginx', policy), false);
  assert.equal(isSafeOutputDir('/usr/local', policy), false);
  assert.equal(isSafeOutputDir('C:\\Users\\Demo\\.aws\\out', policy), false);
  assert.equal(isSafeOutputDir('C:\\Users\\Demo\\gemini-out', policy), true);
});

test('loadPolicy：設定檔若試圖放寬 A-Lang worker_policy 上限必須拋錯', () => {
  const dir = makeTempDir('gw-policy-');
  try {
    const base = loadPolicy();
    const weakened = {
      ...base,
      limits: {
        ...base.limits,
        max_hourly_dispatches: 99,
      },
    };
    const badPath = path.join(dir, 'bad-policy.json');
    fs.writeFileSync(badPath, JSON.stringify(weakened), 'utf8');
    assert.throws(() => loadPolicy(badPath), /E_POLICY_HOURLY_RATE_CAP/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('verifySessionMarker：固定埠模式與臨時埠模式（cdpPort=0）皆正確驗證', () => {
  const root = makeTempDir('gw-marker-');
  const profileDir = path.join(root, 'GeminiWorkerChrome');
  fs.mkdirSync(profileDir, { recursive: true });
  try {
    const basePolicy = loadPolicy();
    const fixedPolicy = { ...basePolicy, cdpPort: 9222 };
    const autoPolicy = { ...basePolicy, cdpPort: 0 };

    const missing = verifySessionMarker(profileDir, fixedPolicy);
    assert.equal(missing.ok, false);

    const markerPath = path.join(profileDir, fixedPolicy.sessionMarkerFile);
    fs.writeFileSync(
      markerPath,
      JSON.stringify({
        port: 9222,
        profileDir,
        startedAt: new Date().toISOString(),
        marker: fixedPolicy.sessionMarkerTag,
      }),
      'utf8',
    );
    const validFixed = verifySessionMarker(profileDir, fixedPolicy);
    assert.equal(validFixed.ok, true);

    fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), '9999\n/devtools/browser/abc12345\n', 'utf8');
    const badFixedPort = verifySessionMarker(profileDir, fixedPolicy);
    assert.equal(badFixedPort.ok, false);

    // Ephemeral port mode (cdpPort = 0) allows dynamically bound DevToolsActivePort
    const validAuto = verifySessionMarker(profileDir, autoPolicy);
    assert.equal(validAuto.ok, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('HourlyRateLimiter：滾動 1 小時視窗持久化計數、過期淘汰與原子 tryRecordDispatch', () => {
  const stateDir = makeTempDir('gw-rate-');
  try {
    const limiter = new HourlyRateLimiter(stateDir, 3_600_000);
    const t0 = 1_700_000_000_000;
    assert.equal(limiter.countRecent(t0), 0);
    limiter.recordDispatch(t0);
    limiter.recordDispatch(t0 + 10_000);
    assert.equal(limiter.countRecent(t0 + 20_000), 2);
    assert.equal(limiter.remaining(30, t0 + 20_000), 28);

    // 超過 1 小時後自動淘汰舊紀錄
    assert.equal(limiter.countRecent(t0 + 3_600_001), 1);
    assert.equal(limiter.countRecent(t0 + 3_620_000), 0);

    // 原子 tryRecordDispatch 達到上限即拒絕
    const t1 = t0 + 4_000_000;
    assert.deepEqual(limiter.tryRecordDispatch(2, t1), { ok: true, count: 1 });
    assert.deepEqual(limiter.tryRecordDispatch(2, t1 + 1), { ok: true, count: 2 });
    assert.deepEqual(limiter.tryRecordDispatch(2, t1 + 2), { ok: false, count: 2 });
  } finally {
    fs.rmSync(stateDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('Plugin 路徑安全解析：裝於 ~/.gemini/config/plugins 時自動導向安全 outDir/stateDir 且不放寬顯式機密攔截', () => {
  const policy = loadPolicy();
  const fakePluginRoot = path.join('C:\\Users\\Demo', '.gemini', 'config', 'plugins', 'gemcast');
  const coordDir = path.join('C:\\Users\\Demo', 'AppData', 'Local', 'GeminiWorkerChrome', 'gemini-worker-state');

  // 1. defaultOutDir falls back outside confidential .gemini/config
  const safeOut = resolveSafeDefaultOutDir(policy, fakePluginRoot);
  assert.equal(isSafeOutputDir(safeOut, policy), true);
  assert.equal(isConfidentialPath(safeOut, policy), false);

  // 2. stateDir redirects to persistent coordDir
  const safeState = resolveDefaultStateDir(policy, coordDir, fakePluginRoot);
  assert.equal(safeState, coordDir);

  // 3. Implicit cwd === PLUGIN_ROOT neutralizes false-positive block, while explicit confidential path is STILL blocked
  const implicitOk = resolveImplicitWorkspacePath(undefined, policy, {
    cwd: fakePluginRoot,
    projectRoot: fakePluginRoot,
  });
  assert.equal(implicitOk, '');
  assert.equal(isConfidentialPath(implicitOk, policy), false);

  const explicitConfidential = resolveImplicitWorkspacePath(fakePluginRoot, policy, {
    cwd: fakePluginRoot,
    projectRoot: fakePluginRoot,
  });
  assert.equal(isConfidentialPath(explicitConfidential, policy), true);

  const nonPluginConfidentialCwd = resolveImplicitWorkspacePath(undefined, policy, {
    cwd: path.join('C:\\Users\\Demo', '.ssh'),
    projectRoot: fakePluginRoot,
  });
  assert.equal(isConfidentialPath(nonPluginConfidentialCwd, policy), true);
});
