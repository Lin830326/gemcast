import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isForeignEndpoint, resolveEndpoint } from '../src/endpoint.ts';
import {
  buildChromeArgs,
  buildLoginChromeArgs,
  launchCleanLoginChrome,
  launchIsolatedChrome,
} from '../src/launcher.ts';
import { loadPolicy } from '../src/policy.ts';

function makeTempProfile(): { root: string; profileDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-ep-'));
  const profileDir = path.join(root, 'GeminiWorkerChrome');
  fs.mkdirSync(profileDir, { recursive: true });
  return { root, profileDir };
}

async function withMockVersionServer(
  handler: (port: number) => Record<string, unknown>,
  fn: (port: number) => Promise<void>,
): Promise<void> {
  let port = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/json/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(handler(port)));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  port = (server.address() as AddressInfo).port;
  try {
    await fn(port);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test('resolveEndpoint：DevToolsActivePort GUID 完全相符時放行', async () => {
  const { root, profileDir } = makeTempProfile();
  const policy = { ...loadPolicy(), cdpPort: 0 };
  const guidPath = '/devtools/browser/11111111-2222-3333-4444-555555555555';
  try {
    await withMockVersionServer(
      (port) => ({
        Browser: 'Chrome/158.0.0.0',
        'User-Agent': 'Mozilla/5.0 Chrome/158.0.0.0 Safari/537.36',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}${guidPath}`,
      }),
      async (port) => {
        fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `${port}\n${guidPath}\n`, 'utf8');
        const res = await resolveEndpoint(profileDir, policy);
        assert.equal(res.ok, true, JSON.stringify(res));
        if (res.ok) {
          assert.equal(res.port, port);
          assert.equal(res.source, 'DevToolsActivePort');
        }
      },
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('混沌測試 #4：外來瀏覽器佔用同埠（GUID 不符）必須以 E_CDP_IDENTITY_MISMATCH 拒絕', async () => {
  const { root, profileDir } = makeTempProfile();
  const policy = { ...loadPolicy(), cdpPort: 0 };
  try {
    await withMockVersionServer(
      (port) => ({
        Browser: 'Chrome/158.0.0.0',
        'User-Agent': 'Mozilla/5.0 Chrome/158.0.0.0 Safari/537.36',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`,
      }),
      async (port) => {
        fs.writeFileSync(
          path.join(profileDir, 'DevToolsActivePort'),
          `${port}\n/devtools/browser/11111111-2222-3333-4444-555555555555\n`,
          'utf8',
        );
        const res = await resolveEndpoint(profileDir, policy);
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.equal(res.code, 'E_CDP_IDENTITY_MISMATCH');
        }
      },
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('混沌測試 #5：Electron / 桌面版 Gemini UA 端點必須以 E_FOREIGN_CDP_ENDPOINT 拒絕', async () => {
  assert.equal(isForeignEndpoint('Chrome/134.0.0.0', 'Mozilla/5.0 Electron/35.0.0 Gemini/1.27.4'), true);
  assert.equal(isForeignEndpoint('Chrome/158.0.0.0', 'Mozilla/5.0 Chrome/158.0.0.0 Safari/537.36'), false);

  const { root, profileDir } = makeTempProfile();
  const policy = { ...loadPolicy(), cdpPort: 0 };
  const guidPath = '/devtools/browser/11111111-2222-3333-4444-555555555555';
  try {
    await withMockVersionServer(
      (port) => ({
        Browser: 'Chrome/134.0.0.0',
        'User-Agent': 'Mozilla/5.0 Electron/35.0.0 Gemini/1.27.4',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}${guidPath}`,
      }),
      async (port) => {
        fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `${port}\n${guidPath}\n`, 'utf8');
        const res = await resolveEndpoint(profileDir, policy);
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.equal(res.code, 'E_FOREIGN_CDP_ENDPOINT');
        }
      },
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('resolveEndpoint：無 DevToolsActivePort 且舊 marker 缺 browserWsPath 時回 E_CDP_IDENTITY_UNVERIFIED', async () => {
  const { root, profileDir } = makeTempProfile();
  const policy = { ...loadPolicy(), cdpPort: 0 };
  try {
    await withMockVersionServer(
      (port) => ({
        Browser: 'Chrome/158.0.0.0',
        'User-Agent': 'Mozilla/5.0 Chrome/158.0.0.0',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`,
      }),
      async (port) => {
        fs.writeFileSync(
          path.join(profileDir, policy.sessionMarkerFile),
          JSON.stringify({
            port,
            profileDir,
            startedAt: new Date().toISOString(),
            marker: policy.sessionMarkerTag,
          }),
          'utf8',
        );
        const res = await resolveEndpoint(profileDir, policy);
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.equal(res.code, 'E_CDP_IDENTITY_UNVERIFIED');
        }
      },
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('buildChromeArgs 與 launchIsolatedChrome：包含反遮蔽旗標、不含 enable-automation、拒絕桌面版與日常 Profile', async () => {
  const args = buildChromeArgs({ port: 0, profileDir: 'C:\\Users\\Demo\\AppData\\Local\\GeminiWorkerChrome' });
  assert.ok(args.includes('--remote-debugging-port=0'));
  assert.ok(args.includes('--remote-debugging-address=127.0.0.1'));
  assert.ok(args.includes('--disable-backgrounding-occluded-windows'));
  assert.ok(args.includes('--disable-renderer-backgrounding'));
  assert.ok(args.includes('--disable-background-timer-throttling'));
  assert.ok(args.some((a) => a.includes('CalculateNativeWinOcclusion')));
  assert.equal(args.some((a) => a.includes('enable-automation')), false);

  const policy = loadPolicy();
  const dailyBlocked = await launchIsolatedChrome({
    policy,
    profileDir: 'C:\\Users\\Demo\\AppData\\Local\\Google\\Chrome\\User Data',
  });
  assert.equal(dailyBlocked.ok, false);
  assert.equal(dailyBlocked.code, 'E_SHARED_CHROME_PROFILE');

  const desktopBlocked = await launchIsolatedChrome({
    policy,
    profileDir: 'C:\\Users\\Demo\\AppData\\Roaming\\gemini',
  });
  assert.equal(desktopBlocked.ok, false);
  assert.equal(desktopBlocked.code, 'E_SHARED_CHROME_PROFILE');
});

test('buildLoginChromeArgs 與 launchCleanLoginChrome：零除錯埠與零節流旗標、阻斷日常與使用中 Profile、乾淨啟動', async () => {
  const loginArgs = buildLoginChromeArgs({
    profileDir: 'C:\\Users\\Demo\\AppData\\Local\\GeminiWorkerChrome',
  });
  assert.ok(loginArgs.includes('--user-data-dir=C:\\Users\\Demo\\AppData\\Local\\GeminiWorkerChrome'));
  assert.ok(loginArgs.includes('https://gemini.google.com/app'));
  assert.equal(loginArgs.some((a) => a.includes('remote-debugging')), false);
  assert.equal(loginArgs.some((a) => a.includes('enable-automation')), false);
  assert.equal(loginArgs.some((a) => a.includes('disable-background')), false);
  assert.equal(loginArgs.some((a) => a.includes('disable-renderer')), false);
  assert.equal(loginArgs.some((a) => a.includes('disable-features')), false);

  const policy = loadPolicy();

  // 1. Refuse daily Chrome / Desktop Gemini profiles
  const dailyBlocked = await launchCleanLoginChrome({
    policy,
    profileDir: 'C:\\Users\\Demo\\AppData\\Local\\Google\\Chrome\\User Data',
  });
  assert.equal(dailyBlocked.ok, false);
  assert.equal(dailyBlocked.code, 'E_SHARED_CHROME_PROFILE');

  // 2. Refuse when isolated profile is already open (would otherwise reuse debugged process)
  const { root, profileDir } = makeTempProfile();
  try {
    const busyBlocked = await launchCleanLoginChrome({
      policy,
      profileDir,
      profileLockInspector: () => 'IN_USE',
    });
    assert.equal(busyBlocked.ok, false);
    assert.equal(busyBlocked.code, 'E_PROFILE_IN_USE');

    // 3. Clean launch on free isolated profile removes stale DevToolsActivePort and spawns plain Chrome
    fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), '51234\n/devtools/browser/11111111\n', 'utf8');
    let capturedArgs: string[] = [];
    const fakeChrome = path.join(root, 'chrome.exe');
    fs.writeFileSync(fakeChrome, '', 'utf8');
    const okRes = await launchCleanLoginChrome({
      policy,
      profileDir,
      chromePath: fakeChrome,
      profileLockInspector: () => 'FREE',
      spawnImpl: ((_cmd: string, args: readonly string[]) => {
        capturedArgs = [...args];
        return {
          pid: 42424,
          on: () => {},
          unref: () => {},
        };
      }) as unknown as Parameters<typeof launchCleanLoginChrome>[0]['spawnImpl'],
    });
    assert.equal(okRes.ok, true, JSON.stringify(okRes));
    assert.equal(okRes.status, 'LAUNCHED');
    assert.equal(okRes.pid, 42424);
    assert.equal(fs.existsSync(path.join(profileDir, 'DevToolsActivePort')), false);
    assert.equal(capturedArgs.some((a) => a.includes('remote-debugging')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('回歸測試（紅隊漏洞）：resolveEndpoint 降級讀 marker.port 必強制驗證 cdpPort，且網路超時回傳 TIMEOUT 非 OFFLINE', async () => {
  const { root, profileDir } = makeTempProfile();
  const guidPath = '/devtools/browser/11111111-2222-3333-4444-555555555555';
  try {
    // 1. Marker port mismatch against fixed policy.cdpPort must fail with E_CDP_IDENTITY_MISMATCH
    const fixedPolicy = { ...loadPolicy(), cdpPort: 9222 };
    fs.writeFileSync(
      path.join(profileDir, fixedPolicy.sessionMarkerFile),
      JSON.stringify({
        port: 9333,
        profileDir,
        startedAt: new Date().toISOString(),
        marker: fixedPolicy.sessionMarkerTag,
        browserWsPath: guidPath,
      }),
      'utf8',
    );
    const mismatchRes = await resolveEndpoint(profileDir, fixedPolicy);
    assert.equal(mismatchRes.ok, false);
    if (!mismatchRes.ok) {
      assert.equal(mismatchRes.status, 'IDENTITY_MISMATCH');
      assert.equal(mismatchRes.code, 'E_CDP_IDENTITY_MISMATCH');
    }

    // 2. Fetch timeout must return TIMEOUT / E_CDP_TIMEOUT rather than misclassifying as CHROME_OFFLINE
    const autoPolicy = { ...loadPolicy(), cdpPort: 0 };
    fs.writeFileSync(path.join(profileDir, 'DevToolsActivePort'), `51234\n${guidPath}\n`, 'utf8');
    const timeoutFetch = (async () => {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }) as unknown as typeof fetch;
    const timeoutRes = await resolveEndpoint(profileDir, autoPolicy, {
      timeoutMs: 50,
      fetchImpl: timeoutFetch,
    });
    assert.equal(timeoutRes.ok, false);
    if (!timeoutRes.ok) {
      assert.equal(timeoutRes.status, 'TIMEOUT');
      assert.equal(timeoutRes.code, 'E_CDP_TIMEOUT');
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('resolveEndpoint：marker.browserWsPath 格式非法時以 E_CDP_IDENTITY_UNVERIFIED 拒絕', async () => {
  const { root, profileDir } = makeTempProfile();
  const policy = { ...loadPolicy(), cdpPort: 0 };
  const badPath = '/devtools/page/not-a-browser-guid';
  try {
    await withMockVersionServer(
      (port) => ({
        Browser: 'Chrome/159.0.0.0',
        'User-Agent': 'Mozilla/5.0 Chrome/159.0.0.0 Safari/537.36',
        webSocketDebuggerUrl: `ws://127.0.0.1:${port}${badPath}`,
      }),
      async (port) => {
        fs.writeFileSync(
          path.join(profileDir, policy.sessionMarkerFile),
          JSON.stringify({
            port,
            profileDir,
            startedAt: new Date().toISOString(),
            marker: policy.sessionMarkerTag,
            browserWsPath: badPath,
          }),
          'utf8',
        );
        const res = await resolveEndpoint(profileDir, policy);
        assert.equal(res.ok, false);
        if (!res.ok) {
          assert.equal(res.status, 'UNVERIFIED');
          assert.equal(res.code, 'E_CDP_IDENTITY_UNVERIFIED');
        }
      },
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});
