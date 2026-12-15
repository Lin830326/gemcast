import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { CdpClientLike, CdpSessionLike, CdpTarget, CdpVersion } from '../src/cdp.ts';
import { GeminiWorker } from '../src/gemini_adapter.ts';
import { HourlyRateLimiter, loadPolicy } from '../src/policy.ts';

function setupIsolatedProfile(port: number): { root: string; profileDir: string; outDir: string; stateDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-worker-'));
  const profileDir = path.join(root, 'GeminiWorkerChrome');
  const outDir = path.join(root, 'out');
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });

  const policy = loadPolicy();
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
  return { root, profileDir, outDir, stateDir };
}

class MockCdpSession implements CdpSessionLike {
  insertedTexts: string[] = [];
  navigatedUrls: string[] = [];
  private evalCallCount = 0;
  private readonly handlers: Array<(expr: string) => unknown>;

  constructor(handlers: Array<(expr: string) => unknown>) {
    this.handlers = handlers;
  }

  async send<T = Record<string, unknown>>(): Promise<T> {
    return {} as T;
  }

  async evaluate<T = unknown>(expression: string): Promise<T> {
    const idx = this.evalCallCount++;
    const handler = this.handlers[Math.min(idx, this.handlers.length - 1)];
    return handler(expression) as T;
  }

  async navigate(url: string): Promise<void> {
    this.navigatedUrls.push(url);
  }

  async setFileInputFiles(): Promise<void> {}

  async insertText(text: string): Promise<void> {
    this.insertedTexts.push(text);
  }

  async close(): Promise<void> {}
}

class MockCdpClient implements CdpClientLike {
  listTargetsCalls = 0;
  private readonly targets: CdpTarget[];
  private readonly sessionFactory: () => CdpSessionLike;

  constructor(targets: CdpTarget[], sessionFactory: () => CdpSessionLike) {
    this.targets = targets;
    this.sessionFactory = sessionFactory;
  }

  async getVersion(): Promise<CdpVersion> {
    return { Browser: 'Chrome/144.0.0.0-mock' };
  }

  async listTargets(): Promise<CdpTarget[]> {
    this.listTargetsCalls += 1;
    return this.targets;
  }

  async newTab(url: string): Promise<CdpTarget> {
    return {
      id: 'new-1',
      type: 'page',
      title: 'Gemini',
      url,
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/new-1',
    };
  }

  async connectTarget(): Promise<CdpSessionLike> {
    return this.sessionFactory();
  }
}

const DEFAULT_TARGET: CdpTarget = {
  id: 't1',
  type: 'page',
  title: 'Gemini',
  url: 'https://gemini.google.com/app',
  webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/t1',
};

test('GeminiWorker.ask：完整快樂路徑落盤 .md 與圖片並推進 A-Lang 至 completed', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  try {
    const session = new MockCdpSession([
      // 1. inspectPageAuth
      () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
      // 2. beforeCount
      () => 0,
      // 3. focus promptInput
      () => true,
      // 4. click sendButton
      () => true,
      // 4b. confirm submission -> true
      () => true,
      // 5. poll 1 (generating)
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: true,
        hasResearchConfirm: false,
        latestTextLen: 10,
        latestImageCount: 0,
      }),
      // 6. poll 2 (first settled)
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: 35,
        latestImageCount: 1,
      }),
      // 7. poll 3 (stable 1)
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: 35,
        latestImageCount: 1,
      }),
      // 8. poll 4 (stable 2 -> break)
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: 35,
        latestImageCount: 1,
      }),
      // 9. extractResponsePayload
      () => ({
        url: 'https://gemini.google.com/app/abc',
        markdown: '# 測試報告\n\n```ts\nconsole.log(1);\n```',
        images: [
          {
            src: 'https://lh3.googleusercontent.com/gg/sample.png',
            mime: 'image/png',
            base64: tinyPngBase64,
          },
        ],
      }),
    ]);

    const cdp = new MockCdpClient([DEFAULT_TARGET], () => session);
    const worker = new GeminiWorker({
      policy,
      cdpClient: cdp,
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: '測試派單',
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(res.status, 'COMPLETED', JSON.stringify(res));
    assert.equal(res.lifecycle, 'completed');
    assert.ok(res.mdPath && fs.existsSync(res.mdPath));
    assert.equal(res.downloadedFiles?.length, 1);
    assert.ok(fs.existsSync(res.downloadedFiles![0]));
    assert.ok(res.preview?.startsWith('[UNTRUSTED_GEMINI_WEB_OUTPUT'));
    const mdContent = fs.readFileSync(res.mdPath!, 'utf8');
    assert.ok(mdContent.includes('trust_level: "untrusted_external_reference"'));
    assert.ok(mdContent.includes('# 測試報告'));
    assert.deepEqual(session.insertedTexts, ['測試派單']);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('GeminiWorker.ask：資安敏感路徑或憑證（.ssh / .env）在接觸 CDP 前直接以 E_CONFIDENTIAL_WORKSPACE 阻斷', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const cdp = new MockCdpClient([DEFAULT_TARGET], () => new MockCdpSession([]));
    const worker = new GeminiWorker({
      policy,
      cdpClient: cdp,
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: '請分析設定',
      workspacePath: 'C:\\Users\\Demo\\.ssh',
      outDir: env.outDir,
    });

    assert.equal(res.status, 'BLOCKED');
    assert.ok(res.ruleErrors?.includes('E_CONFIDENTIAL_WORKSPACE'));
    assert.equal(cdp.listTargetsCalls, 0);

    const envFile = path.join(env.root, '.env');
    fs.writeFileSync(envFile, 'SECRET=123', 'utf8');
    const attachRes = await worker.ask({
      prompt: '幫我看這個檔',
      workspacePath: env.root,
      attachPaths: [envFile],
      outDir: env.outDir,
    });
    assert.equal(attachRes.status, 'BLOCKED');
    assert.ok(attachRes.ruleErrors?.includes('E_CONFIDENTIAL_WORKSPACE'));
    assert.equal(cdp.listTargetsCalls, 0);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('GeminiWorker.ask：未隔離日常 Profile 必須以 E_SHARED_CHROME_PROFILE 阻斷', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const cdp = new MockCdpClient([DEFAULT_TARGET], () => new MockCdpSession([]));
    const worker = new GeminiWorker({
      policy,
      cdpClient: cdp,
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: 'C:\\Users\\Demo\\AppData\\Local\\Google\\Chrome\\User Data',
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: 'hello',
      workspacePath: env.root,
      outDir: env.outDir,
    });

    assert.equal(res.status, 'BLOCKED');
    assert.ok(res.ruleErrors?.includes('E_SHARED_CHROME_PROFILE'));
    assert.equal(cdp.listTargetsCalls, 0);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('GeminiWorker.ask：遇到登入或驗證碼強制暫停並回傳 NEED_HUMAN_AUTH（awaiting_human_auth）', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const session = new MockCdpSession([
      () => ({ url: 'https://accounts.google.com/v3/signin', hasAuthIndicator: true, hasCaptcha: false }),
    ]);
    const cdp = new MockCdpClient([DEFAULT_TARGET], () => session);
    const worker = new GeminiWorker({
      policy,
      cdpClient: cdp,
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: 'hello',
      workspacePath: env.root,
      outDir: env.outDir,
    });

    assert.equal(res.status, 'NEED_HUMAN_AUTH');
    assert.equal(res.lifecycle, 'awaiting_human_auth');
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('GeminiWorker.ask：每小時派工達 30 次上限時以 E_HOURLY_RATE_LIMIT 阻斷', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const limiter = new HourlyRateLimiter(env.stateDir);
    const now = Date.now();
    for (let i = 0; i < 30; i += 1) {
      limiter.recordDispatch(now - i * 1000);
    }

    const cdp = new MockCdpClient([DEFAULT_TARGET], () => new MockCdpSession([]));
    const worker = new GeminiWorker({
      policy,
      cdpClient: cdp,
      rateLimiter: limiter,
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: 'hello',
      workspacePath: env.root,
      outDir: env.outDir,
    });

    assert.equal(res.status, 'BLOCKED');
    assert.ok(res.ruleErrors?.includes('E_HOURLY_RATE_LIMIT'));
    assert.equal(cdp.listTargetsCalls, 0);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('GeminiWorker.exportCurrent 與 probeSelectors：可唯讀收割分頁與診斷 Selector', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const exportSession = new MockCdpSession([
      () => ({ url: 'https://gemini.google.com/app/xyz', hasAuthIndicator: false, hasCaptcha: false }),
      () => ({ url: 'https://gemini.google.com/app/xyz', markdown: '## 既有研究結果\n\n摘要內容', images: [] }),
    ]);
    const worker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => exportSession),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const exp = await worker.exportCurrent({
      scope: 'latest',
      outDir: env.outDir,
      workspacePath: env.root,
    });
    assert.equal(exp.status, 'COMPLETED');
    assert.ok(exp.mdPath && fs.existsSync(exp.mdPath));
    assert.equal(exportSession.insertedTexts.length, 0);

    const probeSession = new MockCdpSession([
      () => ({
        url: 'https://gemini.google.com/app/xyz',
        matches: { promptInput: { matchedSelector: 'div[contenteditable="true"]', count: 1 } },
      }),
    ]);
    const probeWorker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => probeSession),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
    });
    const probed = await probeWorker.probeSelectors();
    assert.equal(probed.ok, true);
    assert.equal(probed.matches?.promptInput.count, 1);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('GeminiWorker.ask：支援 surface / model 切換且遇到 upsell 選項安全略過並記錄 warning', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const session = new MockCdpSession([
      // 1. inspectPageAuth
      () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
      // 2. selectSurface('task') -> clicked
      () => true,
      // 3. selectModelTier('pro'): open picker -> true
      () => true,
      // 4. selectModelTier('pro'): detect upsell -> UPSELL_OR_DISABLED
      () => 'UPSELL_OR_DISABLED',
      // 5. beforeCount
      () => 0,
      // 6. focus promptInput
      () => true,
      // 7. click sendButton
      () => true,
      // 7b. confirm submission -> true
      () => true,
      // 8-10. polls
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: 12,
        latestImageCount: 0,
      }),
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: 12,
        latestImageCount: 0,
      }),
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: 12,
        latestImageCount: 0,
      }),
      // 11. extractResponsePayload
      () => ({ url: 'https://gemini.google.com/app/m1', markdown: '模型切換測試回覆', images: [] }),
    ]);

    const worker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => session),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: '測試模型切換',
      surface: 'task',
      model: 'pro',
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(res.status, 'COMPLETED', JSON.stringify(res));
    assert.ok(res.warnings?.includes('MODEL_UPSELL_OR_DISABLED:pro'));
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});

test('GeminiWorker.askBatch：雙分頁平行派工自動分配不同 tabId 且不互相搶分頁', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  const connectedWsUrls: string[] = [];

  function makeFastSession(replyText: string): MockCdpSession {
    return new MockCdpSession([
      () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
      () => 0, // beforeCount
      () => true, // focus
      () => true, // click send
      () => true, // confirm submission
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: replyText.length,
        latestImageCount: 0,
      }),
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: replyText.length,
        latestImageCount: 0,
      }),
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: replyText.length,
        latestImageCount: 0,
      }),
      () => ({ url: 'https://gemini.google.com/app/b', markdown: replyText, images: [] }),
    ]);
  }

  const tabs: CdpTarget[] = [
    {
      id: 'tab-A',
      type: 'page',
      title: 'Gemini A',
      url: 'https://gemini.google.com/app',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab-A',
    },
    {
      id: 'tab-B',
      type: 'page',
      title: 'Gemini B',
      url: 'https://gemini.google.com/app',
      webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab-B',
    },
  ];

  const cdp: CdpClientLike = {
    async getVersion() {
      return { Browser: 'Chrome/144-mock' };
    },
    async listTargets() {
      return tabs;
    },
    async newTab(url) {
      return {
        id: 'tab-NEW',
        type: 'page',
        title: 'Gemini New',
        url,
        webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab-NEW',
      };
    },
    async connectTarget(wsUrl) {
      connectedWsUrls.push(wsUrl);
      return makeFastSession(wsUrl.includes('tab-A') ? '回覆 A' : '回覆 B');
    },
  };

  try {
    const worker = new GeminiWorker({
      policy,
      cdpClient: cdp,
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const batch = await worker.askBatch(
      [
        { prompt: '任務一', sessionKey: 'slot-1', outDir: env.outDir, workspacePath: env.root },
        { prompt: '任務二', sessionKey: 'slot-2', outDir: env.outDir, workspacePath: env.root },
      ],
      2,
    );

    assert.equal(batch.status, 'COMPLETED', JSON.stringify(batch));
    assert.equal(batch.succeeded, 2);
    assert.equal(batch.results[0].tabId, 'tab-A');
    assert.equal(batch.results[1].tabId, 'tab-B');
    assert.notEqual(batch.results[0].tabId, batch.results[1].tabId);
    assert.equal(new Set(connectedWsUrls).size, 2);
  } finally {
    fs.rmSync(env.root, { recursive: true, force: true });
  }
});
