import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isForeignEndpoint, resolveEndpoint } from '../src/endpoint.ts';
import { buildChromeArgs, launchIsolatedChrome } from '../src/launcher.ts';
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
