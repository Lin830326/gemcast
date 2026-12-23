import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { CdpClientLike, CdpSessionLike, CdpTarget, CdpVersion } from '../src/cdp.ts';
import { GeminiWorker, IN_PAGE_MARKDOWN_SERIALIZER_FN } from '../src/gemini_adapter.ts';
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
  sentMethods: string[] = [];
  private evalCallCount = 0;
  private readonly handlers: Array<(expr: string) => unknown>;

  constructor(handlers: Array<(expr: string) => unknown>) {
    this.handlers = handlers;
  }

  async send<T = Record<string, unknown>>(method: string): Promise<T> {
    this.sentMethods.push(method);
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
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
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
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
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
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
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
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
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
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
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
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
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
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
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
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.ask：零搶焦點（絕不呼叫 Page.bringToFront）且啟用模擬焦點與頁內 settled:true 單輪完成', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const session = new MockCdpSession([
      () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
      () => 0,
      () => true,
      () => true,
      () => true,
      // Single long-poll returning settled: true immediately breaks the poll loop
      () => ({
        url: 'https://gemini.google.com/app/settled',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: 20,
        latestImageCount: 0,
        imagesPending: 0,
        settled: true,
      }),
      () => ({ url: 'https://gemini.google.com/app/settled', markdown: '事件驅動單輪完成', images: [] }),
    ]);

    const worker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => session),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: '測試零搶焦點與長輪詢',
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(res.status, 'COMPLETED', JSON.stringify(res));
    assert.equal(session.sentMethods.includes('Page.bringToFront'), false);
    assert.equal(session.sentMethods.includes('Emulation.setFocusEmulationEnabled'), true);
    assert.equal(session.sentMethods.includes('Page.setWebLifecycleState'), true);
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.ask：輪詢期間 WS 斷線可自動重連同分頁並完成，且絕不重送 prompt', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  const allInserted: string[] = [];
  let connectCount = 0;

  const firstSession = new MockCdpSession([
    () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
    () => 0,
    () => true,
    () => true,
    () => true,
    () => {
      throw new Error('CDP WebSocket closed before response');
    },
  ]);
  const origInsert1 = firstSession.insertText.bind(firstSession);
  firstSession.insertText = async (t: string) => {
    allInserted.push(t);
    return origInsert1(t);
  };

  const reconnectedSession = new MockCdpSession([
    () => ({
      url: 'https://gemini.google.com/app/rec',
      hasAuthIndicator: false,
      hasCaptcha: false,
      responseCount: 1,
      isGenerating: false,
      hasResearchConfirm: false,
      latestTextLen: 15,
      latestImageCount: 0,
      imagesPending: 0,
      settled: true,
    }),
    () => ({ url: 'https://gemini.google.com/app/rec', markdown: '重連後順利收割', images: [] }),
  ]);
  const origInsert2 = reconnectedSession.insertText.bind(reconnectedSession);
  reconnectedSession.insertText = async (t: string) => {
    allInserted.push(t);
    return origInsert2(t);
  };

  const cdp: CdpClientLike = {
    async getVersion() {
      return { Browser: 'Chrome/158-mock' };
    },
    async listTargets() {
      return [DEFAULT_TARGET];
    },
    async newTab(url) {
      return { ...DEFAULT_TARGET, url };
    },
    async connectTarget() {
      connectCount += 1;
      return connectCount === 1 ? firstSession : reconnectedSession;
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

    const res = await worker.ask({
      prompt: '不可重複送出的任務',
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(res.status, 'COMPLETED', JSON.stringify(res));
    assert.equal(connectCount, 2);
    assert.deepEqual(allInserted, ['不可重複送出的任務']);
    assert.ok(res.warnings?.includes('CDP_SESSION_RECONNECTED'));
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.ask：分頁於生成途中被關閉時回傳 E_TARGET_LOST 且不重送', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  let targetAlive = true;

  const session = new MockCdpSession([
    () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
    () => 0,
    () => true,
    () => true,
    () => true,
    () => {
      targetAlive = false;
      throw new Error('CDP WebSocket closed before response');
    },
  ]);

  const cdp: CdpClientLike = {
    async getVersion() {
      return { Browser: 'Chrome/158-mock' };
    },
    async listTargets() {
      return targetAlive ? [DEFAULT_TARGET] : [];
    },
    async newTab(url) {
      return { ...DEFAULT_TARGET, url };
    },
    async connectTarget() {
      return session;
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

    const res = await worker.ask({
      prompt: '分頁被關閉測試',
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(res.status, 'ERROR');
    assert.ok(res.error?.includes('E_TARGET_LOST'), JSON.stringify(res));
    assert.equal(session.insertedTexts.length, 1);
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.ask：達 maxTabs 上限時回收 LRU 閒置分頁並強制導向新對話（不串台）', async () => {
  const policy = { ...loadPolicy(), maxTabs: 2 };
  const env = setupIsolatedProfile(policy.cdpPort);
  const tabs: CdpTarget[] = [
    { id: 'tab-1', type: 'page', title: 'G1', url: 'https://gemini.google.com/app/1', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab-1' },
    { id: 'tab-2', type: 'page', title: 'G2', url: 'https://gemini.google.com/app/2', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/page/tab-2' },
  ];
  const navigatedByTab = new Map<string, string[]>();

  function makeSession(tabId: string, expectFreshNavigate: boolean): MockCdpSession {
    const handlers: Array<(expr: string) => unknown> = [
      () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
    ];
    if (expectFreshNavigate) {
      handlers.push(() => true); // waitForFreshGeminiReady after navigate
    }
    handlers.push(
      () => 0,
      () => true,
      () => true,
      () => true,
      () => ({
        url: 'https://gemini.google.com/app',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: 10,
        latestImageCount: 0,
        imagesPending: 0,
        settled: true,
      }),
      () => ({ url: 'https://gemini.google.com/app', markdown: `ok-${tabId}`, images: [] }),
    );
    const s = new MockCdpSession(handlers);
    const origNav = s.navigate.bind(s);
    s.navigate = async (u: string) => {
      const list = navigatedByTab.get(tabId) ?? [];
      list.push(u);
      navigatedByTab.set(tabId, list);
      return origNav(u);
    };
    return s;
  }

  let callIdx = 0;
  const cdp: CdpClientLike = {
    async getVersion() {
      return { Browser: 'Chrome/158-mock' };
    },
    async listTargets() {
      return tabs;
    },
    async newTab() {
      throw new Error('should not open 3rd tab when maxTabs=2');
    },
    async connectTarget(wsUrl) {
      callIdx += 1;
      const tabId = wsUrl.endsWith('tab-1') ? 'tab-1' : 'tab-2';
      return makeSession(tabId, callIdx === 3);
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

    const r1 = await worker.ask({ prompt: 'p1', sessionKey: 's1', outDir: env.outDir, workspacePath: env.root });
    assert.equal(r1.status, 'COMPLETED');
    assert.equal(r1.tabId, 'tab-1');

    await new Promise((r) => setTimeout(r, 15));
    const r2 = await worker.ask({ prompt: 'p2', sessionKey: 's2', outDir: env.outDir, workspacePath: env.root });
    assert.equal(r2.status, 'COMPLETED');
    assert.equal(r2.tabId, 'tab-2');

    // 3rd session must evict LRU (tab-1) AND force navigate to fresh /app
    const r3 = await worker.ask({ prompt: 'p3', sessionKey: 's3', outDir: env.outDir, workspacePath: env.root });
    assert.equal(r3.status, 'COMPLETED', JSON.stringify(r3));
    assert.equal(r3.tabId, 'tab-1');
    assert.deepEqual(navigatedByTab.get('tab-1'), ['https://gemini.google.com/app']);
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.ask：AbortSignal 取消立即中止並釋放分頁租約', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  const controller = new AbortController();
  try {
    const session = new MockCdpSession([
      () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
      () => 0,
      () => true,
      () => true,
      () => true,
      () => {
        controller.abort();
        return {
          url: 'https://gemini.google.com/app',
          hasAuthIndicator: false,
          hasCaptcha: false,
          responseCount: 1,
          isGenerating: true,
          hasResearchConfirm: false,
          latestTextLen: 5,
          latestImageCount: 0,
        };
      },
      () => true, // bestEffortStopGeneration
    ]);

    const worker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => session),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: '可取消任務',
      outDir: env.outDir,
      workspacePath: env.root,
      signal: controller.signal,
    });

    assert.equal(res.status, 'ERROR');
    assert.ok(res.error?.includes('E_ABORTED'), JSON.stringify(res));
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.ask：端點身分驗證失敗時由 A-Lang dispatch_guard 以 E_CDP_IDENTITY_MISMATCH 阻斷', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const worker = new GeminiWorker({
      policy,
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      endpointResolver: async () => ({
        ok: false,
        status: 'IDENTITY_MISMATCH',
        code: 'E_CDP_IDENTITY_MISMATCH',
        port: 9222,
        details: 'browser GUID mismatch',
      }),
    });

    const res = await worker.ask({
      prompt: '應被端點閘門阻斷',
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(res.status, 'BLOCKED', JSON.stringify(res));
    assert.ok(res.ruleErrors?.includes('E_CDP_IDENTITY_MISMATCH'), JSON.stringify(res));
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.checkHealth：分頁仍在 about:blank 時不得誤判為 READY', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  try {
    const session = new MockCdpSession([
      () => ({ url: 'about:blank', hasAuthIndicator: false, hasCaptcha: false }),
    ]);
    const worker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => session),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
    });
    const health = await worker.checkHealth();
    assert.equal(health.ok, false);
    assert.equal(health.status, 'NO_GEMINI_TAB');
    assert.equal(health.url, 'about:blank');
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.ask：Base-UI 更多工具子選單（menuitemcheckbox）切換與防重複反勾選', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  const evalExprs: string[] = [];
  try {
    const session = new MockCdpSession([
      // 1. inspectPageAuth
      () => ({ url: 'https://gemini.google.com/app', hasAuthIndicator: false, hasCaptcha: false }),
      // 2. selectToolMode('canvas') directHit -> false
      () => false,
      // 3. selectToolMode('canvas') open toolsMenuButton -> true
      () => true,
      // 4. selectToolMode('canvas') top menu findAndClickModeItem -> NOT_FOUND
      (expr) => {
        evalExprs.push(expr);
        return 'NOT_FOUND';
      },
      // 5. selectToolMode('canvas') click "更多工具" submenu -> rect
      () => ({ x: 100, y: 200 }),
      // 6. selectToolMode('canvas') submenu findAndClickModeItem -> ALREADY_ON (must NOT uncheck!)
      (expr) => {
        evalExprs.push(expr);
        return 'ALREADY_ON';
      },
      // 7. beforeCount
      () => 0,
      // 8. focus promptInput
      () => true,
      // 9. click sendButton
      () => true,
      // 10. confirm submission
      () => true,
      // 11. poll (settled)
      (expr) => {
        evalExprs.push(expr);
        return {
          url: 'https://gemini.google.com/app/c1',
          hasAuthIndicator: false,
          hasCaptcha: false,
          responseCount: 1,
          isGenerating: false,
          hasResearchConfirm: false,
          latestTextLen: 10,
          latestImageCount: 0,
          imagesPending: 0,
          settled: true,
        };
      },
      // 12. extractResponsePayload
      (expr) => {
        evalExprs.push(expr);
        return { url: 'https://gemini.google.com/app/c1', markdown: 'Canvas 測試成功', images: [] };
      },
    ]);

    const worker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => session),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
      pollIntervalMs: 5,
    });

    const res = await worker.ask({
      prompt: '測試 Canvas 子選單',
      mode: 'canvas',
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(res.status, 'COMPLETED', JSON.stringify(res));
    assert.equal(res.warnings?.includes('MODE_TOGGLE_NOT_FOUND:canvas'), false);
    assert.ok(evalExprs.some((e) => e.includes('menuitemcheckbox')), '應查詢 role="menuitemcheckbox"');
    assert.ok(evalExprs.some((e) => e.includes('data-turn-status')), '長輪詢應偵測 data-turn-status="streaming"');
    assert.ok(evalExprs.some((e) => e.includes('chat-thought-card')), '序列化與輪詢應處理 chat-thought-card');
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('IN_PAGE_MARKDOWN_SERIALIZER_FN：跳過 Base-UI data-hide-from-message-actions 編號並保留粗體與行內程式碼間距', () => {
  type FakeNode = {
    nodeType: number;
    nodeValue?: string;
    tagName?: string;
    attrs?: Record<string, string>;
    childNodes: FakeNode[];
    children: FakeNode[];
    textContent?: string;
    innerText?: string;
    hasAttribute?: (name: string) => boolean;
    getAttribute?: (name: string) => string | null;
    querySelector?: () => null;
    querySelectorAll?: () => FakeNode[];
  };

  const txt = (v: string): FakeNode => ({ nodeType: 3, nodeValue: v, childNodes: [], children: [] });
  const el = (tag: string, attrs: Record<string, string>, kids: FakeNode[]): FakeNode => {
    const collectText = (n: FakeNode): string =>
      n.nodeType === 3 ? (n.nodeValue ?? '') : n.childNodes.map(collectText).join('');
    const node: FakeNode = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      attrs,
      childNodes: kids,
      children: kids.filter((k) => k.nodeType === 1),
      hasAttribute: (name: string) => Object.prototype.hasOwnProperty.call(attrs, name),
      getAttribute: (name: string) => (Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null),
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    node.textContent = collectText(node);
    node.innerText = node.textContent;
    return node;
  };

  const root = el('div', {}, [
    el('ol', { start: '1' }, [
      el('li', {}, [
        el('div', { 'data-hide-from-message-actions': '' }, [el('span', {}, [txt('1.')])]),
        el('div', {}, [
          el('p', {}, [
            el('b', {}, [txt('Flag values starting with ')]),
            el('code', {}, [txt('--')]),
            el('b', {}, [txt(' are dropped:')]),
          ]),
        ]),
      ]),
    ]),
    el('div', { role: 'toolbar' }, [txt('thumb_up content_copy')]),
    el('div', { 'data-stream-block': 'assistant_boq_bard_application_ast_FollowUp' }, [txt('prompt_suggestion 是')]),
  ]);

  const serialize = new Function(`${IN_PAGE_MARKDOWN_SERIALIZER_FN}; return serializeNodeToMarkdown;`)() as (
    n: FakeNode,
  ) => string;
  const md = serialize(root);
  assert.equal(md, '1. **Flag values starting with** `--` **are dropped:**');
  assert.equal(md.includes('1. 1.'), false);
  assert.equal(md.includes('thumb_up'), false);
  assert.equal(md.includes('prompt_suggestion'), false);
});

test('GeminiWorker.ask：同 sessionKey 多輪對話（newChat: false）複用單一分頁、不開新分頁且不重導向', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  let newTabCalls = 0;
  let turn = 0;
  const navigatedUrls: string[] = [];

  const makeTurnSession = (expectedBefore: number, replyText: string): MockCdpSession => {
    const s = new MockCdpSession([
      () => ({ url: 'https://gemini.google.com/app/thread-1', hasAuthIndicator: false, hasCaptcha: false }),
      () => expectedBefore, // beforeCount
      () => true, // focus
      () => true, // click send
      () => true, // confirm submission
      () => ({
        url: 'https://gemini.google.com/app/thread-1',
        hasAuthIndicator: false,
        hasCaptcha: false,
        responseCount: expectedBefore + 1,
        isGenerating: false,
        hasResearchConfirm: false,
        latestTextLen: replyText.length,
        latestImageCount: 0,
        imagesPending: 0,
        settled: true,
      }),
      () => ({ url: 'https://gemini.google.com/app/thread-1', markdown: replyText, images: [] }),
    ]);
    const origNav = s.navigate.bind(s);
    s.navigate = async (u: string) => {
      navigatedUrls.push(u);
      return origNav(u);
    };
    return s;
  };

  const cdp: CdpClientLike = {
    async getVersion() {
      return { Browser: 'Chrome/159-mock' };
    },
    async listTargets() {
      return [DEFAULT_TARGET];
    },
    async newTab(url) {
      newTabCalls += 1;
      return { ...DEFAULT_TARGET, id: `new-${newTabCalls}`, url };
    },
    async connectTarget() {
      turn += 1;
      return makeTurnSession(turn - 1, `第 ${turn} 輪回覆`);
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

    const r1 = await worker.ask({
      prompt: '第一輪：建立背景脈絡',
      sessionKey: 'arch-thread',
      newChat: false,
      outDir: env.outDir,
      workspacePath: env.root,
    });
    const r2 = await worker.ask({
      prompt: '第二輪：延續上一輪追問',
      sessionKey: 'arch-thread',
      newChat: false,
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(r1.status, 'COMPLETED');
    assert.equal(r2.status, 'COMPLETED');
    assert.equal(r1.tabId, 't1');
    assert.equal(r2.tabId, 't1');
    assert.equal(newTabCalls, 0, '同 sessionKey 續聊絕不得新開分頁');
    assert.deepEqual(navigatedUrls, [], 'newChat: false 續聊絕不得導向 /app 清空對話');
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.exportCurrent：跨域 lh3.google.com 圖片遇 CORS 時自動改走 CDP Network.loadNetworkResource + IO.read 撈取原圖', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  // Minimal valid WEBP header bytes (RIFF....WEBP)
  const fakeWebp = Buffer.from('5249464610000000574542505650385800000000', 'hex');
  const loadedUrls: string[] = [];
  let closedHandle = '';

  const session = new MockCdpSession([
    // 1. inspectPageAuth
    () => ({ url: 'https://gemini.google.com/app/img-1', hasAuthIndicator: false, hasCaptcha: false }),
    // 2. extractResponsePayload returns empty images + unresolvedImageUrls (CORS failed in-page)
    () => ({
      url: 'https://gemini.google.com/app/img-1',
      markdown: '',
      images: [],
      unresolvedImageUrls: [
        'https://lh3.google.com/gg/sample-generated-image',
        'https://evil.example.com/blocked.png',
      ],
    }),
  ]);
  session.send = async <T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> => {
    session.sentMethods.push(method);
    if (method === 'Page.getResourceTree') {
      return { frameTree: { frame: { id: 'FRAME-1' } } } as T;
    }
    if (method === 'Network.loadNetworkResource') {
      loadedUrls.push(String(params?.url ?? ''));
      return {
        resource: {
          success: true,
          httpStatusCode: 200,
          stream: 'STREAM-1',
          headers: { 'content-type': 'image/webp' },
        },
      } as T;
    }
    if (method === 'IO.read') {
      return {
        data: fakeWebp.toString('base64'),
        base64Encoded: true,
        eof: true,
      } as T;
    }
    if (method === 'IO.close') {
      closedHandle = String(params?.handle ?? '');
      return {} as T;
    }
    return {} as T;
  };

  try {
    const worker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => session),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
    });
    const res = await worker.exportCurrent({
      scope: 'latest',
      outDir: env.outDir,
      workspacePath: env.root,
    });
    assert.equal(res.status, 'COMPLETED', JSON.stringify(res));
    assert.deepEqual(loadedUrls, ['https://lh3.google.com/gg/sample-generated-image']);
    assert.equal(closedHandle, 'STREAM-1');
    assert.equal(res.downloadedFiles?.length, 1);
    assert.ok(res.downloadedFiles![0].endsWith('.webp'));
    assert.deepEqual(fs.readFileSync(res.downloadedFiles![0]), fakeWebp);
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});

test('GeminiWorker.exportCurrent：第一時間抓不到圖但偵測到圖片 ... 按鈕（hasImageOverflowMenu）時自動走選單下載保底並清理暫存', async () => {
  const policy = loadPolicy();
  const env = setupIsolatedProfile(policy.cdpPort);
  const fakeJpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
  let stagingDownloadDir = '';

  const session = new MockCdpSession([
    // 1. inspectPageAuth
    () => ({ url: 'https://gemini.google.com/app/img-fb', hasAuthIndicator: false, hasCaptcha: false }),
    // 2. extractResponsePayload: 0 images captured directly, but hasImageOverflowMenu === true
    () => ({
      url: 'https://gemini.google.com/app/img-fb',
      markdown: '',
      images: [],
      unresolvedImageUrls: [],
      hasImageOverflowMenu: true,
    }),
    // 3. downloadImagesViaOverflowMenu: buttonCount -> 1
    () => 1,
    // 4. click "..." overflow button -> true
    () => true,
    // 5. click "download 下載" menuitem -> write simulated browser download into stagingDownloadDir
    () => {
      fs.writeFileSync(path.join(stagingDownloadDir, 'Gemini_Generated_Image.jpeg'), fakeJpeg);
      return true;
    },
  ]);
  session.send = async <T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> => {
    session.sentMethods.push(method);
    if (method === 'Page.setDownloadBehavior' && typeof params?.downloadPath === 'string') {
      stagingDownloadDir = params.downloadPath;
    }
    return {} as T;
  };

  try {
    const worker = new GeminiWorker({
      policy,
      cdpClient: new MockCdpClient([DEFAULT_TARGET], () => session),
      rateLimiter: new HourlyRateLimiter(env.stateDir),
      profileDir: env.profileDir,
    });
    const res = await worker.exportCurrent({
      scope: 'latest',
      outDir: env.outDir,
      workspacePath: env.root,
    });

    assert.equal(res.status, 'COMPLETED', JSON.stringify(res));
    assert.ok(res.warnings?.includes('IMAGE_FALLBACK_OVERFLOW_MENU'));
    assert.equal(res.downloadedFiles?.length, 1);
    assert.ok(res.downloadedFiles![0].endsWith('.jpg'));
    assert.deepEqual(fs.readFileSync(res.downloadedFiles![0]), fakeJpeg);
    // Temp staging directory must be cleaned up automatically
    assert.equal(fs.existsSync(stagingDownloadDir), false);
    const md = fs.readFileSync(res.mdPath!, 'utf8');
    assert.ok(md.includes('## Downloaded Images'));
  } finally {
    try {
      fs.rmSync(env.root, { recursive: true, force: true, maxRetries: 6, retryDelay: 80 });
    } catch {
      // ignore transient Windows AV handle on %TEMP% cleanup
    }
  }
});
