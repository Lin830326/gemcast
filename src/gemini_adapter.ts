import fs from 'node:fs';
import path from 'node:path';
import {
  create_worker_lifecycle,
  step_worker_lifecycle,
  type DispatchGuardInput,
  type WorkerLifecycleContext,
} from '../generated/worker_guard.ts';
import {
  CdpClient,
  type CdpClientLike,
  type CdpSessionLike,
  type CdpTarget,
} from './cdp.ts';
import {
  HourlyRateLimiter,
  PROJECT_ROOT,
  inspectAttachments,
  isAllowedImageUrl,
  isAllowedOrigin,
  isAuthChallengeUrl,
  isConfidentialPath,
  isLoopbackHost,
  loadPolicy,
  resolveDefaultProfileDir,
  resolveProjectRelativePath,
  verifySessionMarker,
  type WorkerPolicyConfig,
} from './policy.ts';
import {
  buildUntrustedPreview,
  sanitizeMarkdown,
  sha256Hex,
  writeValidatedArtifact,
  type ImagePayload,
} from './sanitizer.ts';

export type GeminiMode = 'chat' | 'deep_research' | 'image' | 'canvas';
export type GeminiSurface = 'chat' | 'task';
export type GeminiModelTier = 'default' | 'auto' | 'fast' | 'thinking' | 'pro';
export type GeminiThinkingLevel = 'default' | 'low' | 'medium' | 'high';

export interface SelectorsConfig {
  promptInput: string[];
  sendButton: string[];
  stopButton: string[];
  responseContainer: string[];
  responseMarkdown: string[];
  userMessage: string[];
  fileInput: string[];
  uploadTrigger: string[];
  newChatButton: string[];
  surfaceButton?: string[];
  modelPickerButton?: string[];
  toolsMenuButton?: string[];
  modeButtons: {
    deep_research: string[];
    image: string[];
    canvas?: string[];
  };
  researchPlanConfirmButton: string[];
  authIndicators: string[];
  captchaIndicators: string[];
}

export interface GeminiHealthResult {
  ok: boolean;
  status: 'READY' | 'CHROME_OFFLINE' | 'NOT_ISOLATED' | 'NO_GEMINI_TAB' | 'NEED_HUMAN_AUTH';
  url?: string;
  browserVersion?: string;
  profileDir: string;
  hourlyRemaining: number;
  details: string;
}

export interface GeminiProbeResult {
  ok: boolean;
  status: string;
  url?: string;
  matches?: Record<string, { matchedSelector: string | null; count: number }>;
  details?: string;
}

export interface GeminiAskRequest {
  prompt: string;
  sessionKey?: string;
  surface?: GeminiSurface;
  mode?: GeminiMode;
  model?: GeminiModelTier;
  thinkingLevel?: GeminiThinkingLevel;
  attachPaths?: string[];
  outDir?: string;
  workspacePath?: string;
  newChat?: boolean;
  autoConfirmResearchPlan?: boolean;
  timeoutMs?: number;
}

export interface GeminiAskResult {
  status: 'COMPLETED' | 'BLOCKED' | 'NEED_HUMAN_AUTH' | 'AWAITING_PLAN_CONFIRMATION' | 'ERROR';
  lifecycle: string;
  tabId?: string;
  sessionKey?: string;
  mdPath?: string;
  downloadedFiles?: string[];
  charCount?: number;
  warnings?: string[];
  preview?: string;
  hourlyRemaining?: number;
  error?: string;
  ruleErrors?: string[];
  reason?: string;
  actionRequired?: string;
}

export interface GeminiBatchResult {
  status: 'COMPLETED' | 'PARTIAL' | 'FAILED';
  total: number;
  succeeded: number;
  failed: number;
  maxConcurrency: number;
  results: GeminiAskResult[];
}

export interface GeminiExportRequest {
  scope?: 'latest' | 'all';
  sessionKey?: string;
  outDir?: string;
  workspacePath?: string;
}

export interface GeminiExportResult {
  status: 'COMPLETED' | 'BLOCKED' | 'NEED_HUMAN_AUTH' | 'ERROR';
  tabId?: string;
  sessionKey?: string;
  mdPath?: string;
  downloadedFiles?: string[];
  charCount?: number;
  warnings?: string[];
  preview?: string;
  error?: string;
  ruleErrors?: string[];
  reason?: string;
  actionRequired?: string;
}

export interface GeminiWorkerOptions {
  policy?: WorkerPolicyConfig;
  selectors?: SelectorsConfig;
  cdpClient?: CdpClientLike;
  rateLimiter?: HourlyRateLimiter;
  profileDir?: string;
  pollIntervalMs?: number;
}

interface PageAuthCheck {
  url: string;
  hasAuthIndicator: boolean;
  hasCaptcha: boolean;
}

interface PagePollState {
  url: string;
  hasAuthIndicator: boolean;
  hasCaptcha: boolean;
  responseCount: number;
  isGenerating: boolean;
  hasResearchConfirm: boolean;
  latestTextLen: number;
  latestImageCount: number;
}

interface ExtractedImage {
  src: string;
  mime: string;
  base64: string;
}

interface ExtractedPayload {
  url: string;
  markdown: string;
  images: ExtractedImage[];
  hasExportArtifact?: boolean;
}

export const IN_PAGE_MARKDOWN_SERIALIZER_FN = `function serializeNodeToMarkdown(root) {
  function collapseSpaces(s) {
    return s.replace(/\\s+/g, ' ');
  }
  function escapeCell(s) {
    return s.replace(/\\|/g, '\\\\|').replace(/\\n/g, ' ').trim();
  }
  function detectCodeLang(preEl, codeEl) {
    const cls = (codeEl && codeEl.className ? String(codeEl.className) : '') + ' ' + (preEl.className ? String(preEl.className) : '');
    const m = cls.match(/language-([a-zA-Z0-9_+#.-]+)/i);
    if (m) return m[1].toLowerCase();
    const container = preEl.closest('code-block, .code-block');
    if (container) {
      const header = container.querySelector('.code-block-decoration span, .header span, [data-test-id="code-language"]');
      if (header && header.textContent) {
        return header.textContent.trim().toLowerCase().replace(/[^a-z0-9_+#.-]/g, '');
      }
    }
    return '';
  }
  function walk(node, depth) {
    if (!node) return '';
    if (node.nodeType === 3) {
      return node.nodeValue || '';
    }
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'svg' || tag === 'button') {
      return '';
    }
    if (tag === 'br') return '\\n';
    if (tag === 'hr') return '\\n---\\n\\n';
    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.slice(1));
      const text = collapseSpaces(children(node, depth)).trim();
      return text ? ('#'.repeat(level) + ' ' + text + '\\n\\n') : '';
    }
    if (tag === 'pre') {
      const codeEl = node.querySelector('code');
      const lang = detectCodeLang(node, codeEl);
      const raw = (codeEl ? codeEl.textContent : node.textContent) || '';
      const cleaned = raw.replace(/^\\n+|\\n+$/g, '');
      return '\\n\`\`\`' + lang + '\\n' + cleaned + '\\n\`\`\`\\n\\n';
    }
    if (tag === 'code') {
      const text = (node.textContent || '').replace(/\\n/g, ' ');
      return '\`' + text + '\`';
    }
    if (tag === 'strong' || tag === 'b') {
      const text = children(node, depth).trim();
      return text ? ('**' + text + '**') : '';
    }
    if (tag === 'em' || tag === 'i') {
      const text = children(node, depth).trim();
      return text ? ('*' + text + '*') : '';
    }
    if (tag === 'a') {
      const href = node.getAttribute('href') || '';
      const text = collapseSpaces(children(node, depth)).trim() || href;
      return href ? ('[' + text + '](' + href + ')') : text;
    }
    if (tag === 'blockquote') {
      const inner = children(node, depth).trim();
      if (!inner) return '';
      return inner.split('\\n').map(function(line) { return '> ' + line; }).join('\\n') + '\\n\\n';
    }
    if (tag === 'ul' || tag === 'ol') {
      const indent = '  '.repeat(depth);
      const items = Array.from(node.children).filter(function(c) { return c.tagName && c.tagName.toLowerCase() === 'li'; });
      const lines = items.map(function(li, idx) {
        const bullet = tag === 'ol' ? ((idx + 1) + '. ') : '- ';
        const body = children(li, depth + 1).trim().replace(/\\n{2,}/g, '\\n' + indent + '  ');
        return indent + bullet + body;
      });
      return lines.join('\\n') + (depth === 0 ? '\\n\\n' : '');
    }
    if (tag === 'table') {
      const rows = Array.from(node.querySelectorAll('tr'));
      if (rows.length === 0) return '';
      const matrix = rows.map(function(tr) {
        return Array.from(tr.querySelectorAll('th, td')).map(function(cell) {
          return escapeCell(children(cell, depth));
        });
      }).filter(function(r) { return r.length > 0; });
      if (matrix.length === 0) return '';
      const cols = Math.max.apply(null, matrix.map(function(r) { return r.length; }));
      const padRow = function(r) {
        const copy = r.slice();
        while (copy.length < cols) copy.push('');
        return '| ' + copy.join(' | ') + ' |';
      };
      const out = [padRow(matrix[0]), '| ' + new Array(cols).fill('---').join(' | ') + ' |'];
      for (let i = 1; i < matrix.length; i++) out.push(padRow(matrix[i]));
      return out.join('\\n') + '\\n\\n';
    }
    if (tag === 'p' || tag === 'div' || tag === 'section' || tag === 'article') {
      const inner = children(node, depth).trim();
      return inner ? (inner + '\\n\\n') : '';
    }
    return children(node, depth);
  }
  function children(el, depth) {
    let acc = '';
    for (let i = 0; i < el.childNodes.length; i++) {
      acc += walk(el.childNodes[i], depth);
    }
    return acc;
  }
  const md = walk(root, 0).replace(/\\n{3,}/g, '\\n\\n').trim();
  return md || (root.innerText || root.textContent || '').trim();
}`;

export function loadSelectors(selectorsPath?: string): SelectorsConfig {
  const resolved = selectorsPath
    ? path.resolve(selectorsPath)
    : path.join(PROJECT_ROOT, 'config', 'selectors.json');
  return JSON.parse(fs.readFileSync(resolved, 'utf8')) as SelectorsConfig;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mimeToExt(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  return 'png';
}

export class GeminiWorker {
  private readonly policy: WorkerPolicyConfig;
  private readonly selectors: SelectorsConfig;
  private readonly cdpClient: CdpClientLike;
  private readonly rateLimiter: HourlyRateLimiter;
  private readonly profileDir: string;
  private readonly pollIntervalMs: number;
  private readonly busyTargetIds = new Set<string>();
  private readonly sessionSlots = new Map<string, string>();
  private submitChain: Promise<void> = Promise.resolve();

  private async withSubmitLock<T>(fn: () => Promise<T>): Promise<T> {
    let release: () => void = () => {};
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const prev = this.submitChain;
    this.submitChain = prev.then(() => next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  constructor(options: GeminiWorkerOptions = {}) {
    this.policy = options.policy ?? loadPolicy();
    this.selectors = options.selectors ?? loadSelectors();
    this.cdpClient =
      options.cdpClient ??
      new CdpClient(this.policy.cdpHost, this.policy.cdpPort, this.policy.timeoutsMs.cdp);
    this.rateLimiter =
      options.rateLimiter ??
      new HourlyRateLimiter(resolveProjectRelativePath(this.policy.stateDir));
    this.profileDir = options.profileDir ?? resolveDefaultProfileDir(this.policy);
    this.pollIntervalMs = options.pollIntervalMs ?? 1500;
  }

  getPolicy(): WorkerPolicyConfig {
    return this.policy;
  }

  private findGeminiTarget(targets: CdpTarget[], sessionKey?: string): CdpTarget | undefined {
    const geminiTabs = targets.filter(
      (t) =>
        t.type === 'page' &&
        isAllowedOrigin(t.url, this.policy.allowedOrigins) &&
        Boolean(t.webSocketDebuggerUrl),
    );
    if (sessionKey && this.sessionSlots.has(sessionKey)) {
      const boundId = this.sessionSlots.get(sessionKey);
      const bound = geminiTabs.find((t) => t.id === boundId);
      if (bound) return bound;
    }
    const reservedByOther = new Set<string>();
    for (const [key, tid] of this.sessionSlots.entries()) {
      if (key !== sessionKey) reservedByOther.add(tid);
    }
    return (
      geminiTabs.find((t) => !this.busyTargetIds.has(t.id) && !reservedByOther.has(t.id)) ??
      geminiTabs.find((t) => !this.busyTargetIds.has(t.id))
    );
  }

  private async waitForFreshGeminiReady(session: CdpSessionLike, timeoutMs = 10_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await sleep(400);
      const ready = await session.evaluate<boolean>(
        `(() => {
          const onFreshHome = location.pathname === '/app' || location.pathname === '/app/';
          const pSels = ${JSON.stringify(this.selectors.promptInput)};
          const mSels = ${JSON.stringify(this.selectors.modelPickerButton ?? ["button[data-test-id='bard-mode-menu-button']"])};
          const rSels = ${JSON.stringify(this.selectors.responseContainer)};
          const hasPrompt = pSels.some((s) => Boolean(document.querySelector(s)));
          const hasModel = mSels.some((s) => Boolean(document.querySelector(s)));
          const hasOldResponses = rSels.some((s) => document.querySelectorAll(s).length > 0);
          return onFreshHome && hasPrompt && hasModel && !hasOldResponses;
        })()`,
      );
      if (ready) break;
    }
  }

  private findAuthTarget(targets: CdpTarget[]): CdpTarget | undefined {
    return targets.find(
      (t) => t.type === 'page' && isAuthChallengeUrl(t.url, this.policy.authChallengeHosts),
    );
  }

  private async inspectPageAuth(session: CdpSessionLike): Promise<PageAuthCheck> {
    const authSels = JSON.stringify(this.selectors.authIndicators);
    const captchaSels = JSON.stringify(this.selectors.captchaIndicators);
    return session.evaluate<PageAuthCheck>(
      `(() => {
        const authSels = ${authSels};
        const captchaSels = ${captchaSels};
        const hasAuthIndicator = authSels.some((s) => Boolean(document.querySelector(s)));
        const hasCaptcha = captchaSels.some((s) => Boolean(document.querySelector(s)));
        return { url: location.href, hasAuthIndicator, hasCaptcha };
      })()`,
    );
  }

  async checkHealth(): Promise<GeminiHealthResult> {
    const hourlyRemaining = this.rateLimiter.remaining(this.policy.limits.max_hourly_dispatches);

    if (!isLoopbackHost(this.policy.cdpHost)) {
      return {
        ok: false,
        status: 'NOT_ISOLATED',
        profileDir: this.profileDir,
        hourlyRemaining,
        details: 'E_NON_LOOPBACK_CDP: CDP host must be loopback',
      };
    }

    const markerCheck = verifySessionMarker(this.profileDir, this.policy);
    if (!markerCheck.ok) {
      return {
        ok: false,
        status: 'NOT_ISOLATED',
        profileDir: this.profileDir,
        hourlyRemaining,
        details: markerCheck.reason ?? 'E_SHARED_CHROME_PROFILE',
      };
    }

    let browserVersion: string;
    let targets: CdpTarget[];
    try {
      const ver = await this.cdpClient.getVersion(5000);
      browserVersion = ver.Browser;
      targets = await this.cdpClient.listTargets(5000);
    } catch (err) {
      return {
        ok: false,
        status: 'CHROME_OFFLINE',
        profileDir: this.profileDir,
        hourlyRemaining,
        details: `無法連線至 127.0.0.1:${this.policy.cdpPort} (${String(err)})。請先執行 scripts/start-worker-chrome.ps1。`,
      };
    }

    const authTab = this.findAuthTarget(targets);
    const geminiTab = this.findGeminiTarget(targets);

    if (!geminiTab && authTab) {
      return {
        ok: false,
        status: 'NEED_HUMAN_AUTH',
        url: authTab.url,
        browserVersion,
        profileDir: this.profileDir,
        hourlyRemaining,
        details: '偵測到 Google 登入或同意畫面，請在隔離 Chrome 視窗手動完成登入。',
      };
    }

    if (!geminiTab || !geminiTab.webSocketDebuggerUrl) {
      return {
        ok: false,
        status: 'NO_GEMINI_TAB',
        browserVersion,
        profileDir: this.profileDir,
        hourlyRemaining,
        details: '隔離 Chrome 已連線，但尚未開啟 https://gemini.google.com/app 分頁。',
      };
    }

    const session = await this.cdpClient.connectTarget(
      geminiTab.webSocketDebuggerUrl,
      this.policy.allowedOrigins,
      this.policy.timeoutsMs.cdp,
    );
    try {
      const auth = await this.inspectPageAuth(session);
      if (
        isAuthChallengeUrl(auth.url, this.policy.authChallengeHosts) ||
        auth.hasAuthIndicator ||
        auth.hasCaptcha
      ) {
        return {
          ok: false,
          status: 'NEED_HUMAN_AUTH',
          url: auth.url,
          browserVersion,
          profileDir: this.profileDir,
          hourlyRemaining,
          details: auth.hasCaptcha
            ? '偵測到驗證碼或人機驗證，請在隔離 Chrome 視窗手動完成。'
            : '偵測到尚未登入 Gemini，請在隔離 Chrome 視窗手動完成 Google 登入。',
        };
      }
      return {
        ok: true,
        status: 'READY',
        url: auth.url,
        browserVersion,
        profileDir: this.profileDir,
        hourlyRemaining,
        details: '隔離 Chrome 與 Gemini 網頁分頁已就緒。',
      };
    } finally {
      await session.close();
    }
  }

  async probeSelectors(): Promise<GeminiProbeResult> {
    const markerCheck = verifySessionMarker(this.profileDir, this.policy);
    if (!markerCheck.ok) {
      return { ok: false, status: 'NOT_ISOLATED', details: markerCheck.reason };
    }

    let targets: CdpTarget[];
    try {
      targets = await this.cdpClient.listTargets(5000);
    } catch (err) {
      return { ok: false, status: 'CHROME_OFFLINE', details: String(err) };
    }

    const geminiTab = this.findGeminiTarget(targets);
    if (!geminiTab || !geminiTab.webSocketDebuggerUrl) {
      return { ok: false, status: 'NO_GEMINI_TAB', details: '找不到 gemini.google.com 分頁。' };
    }

    const session = await this.cdpClient.connectTarget(
      geminiTab.webSocketDebuggerUrl,
      this.policy.allowedOrigins,
      this.policy.timeoutsMs.cdp,
    );
    try {
      const flatMap: Record<string, string[]> = {
        promptInput: this.selectors.promptInput,
        sendButton: this.selectors.sendButton,
        stopButton: this.selectors.stopButton,
        responseContainer: this.selectors.responseContainer,
        responseMarkdown: this.selectors.responseMarkdown,
        userMessage: this.selectors.userMessage,
        fileInput: this.selectors.fileInput,
        uploadTrigger: this.selectors.uploadTrigger,
        newChatButton: this.selectors.newChatButton,
        surfaceButton: this.selectors.surfaceButton ?? ['button.gem-segmented-button-action'],
        modelPickerButton: this.selectors.modelPickerButton ?? ["button[data-test-id='bard-mode-menu-button']"],
        toolsMenuButton: this.selectors.toolsMenuButton ?? ["button[aria-label*='上傳與工具']"],
        mode_deep_research: this.selectors.modeButtons.deep_research,
        mode_image: this.selectors.modeButtons.image,
        mode_canvas: this.selectors.modeButtons.canvas ?? ["button[aria-label*='Canvas' i]"],
        researchPlanConfirmButton: this.selectors.researchPlanConfirmButton,
        authIndicators: this.selectors.authIndicators,
        captchaIndicators: this.selectors.captchaIndicators,
      };
      const result = await session.evaluate<{
        url: string;
        matches: Record<string, { matchedSelector: string | null; count: number }>;
      }>(
        `(() => {
          const map = ${JSON.stringify(flatMap)};
          const matches = {};
          for (const [key, list] of Object.entries(map)) {
            let matchedSelector = null;
            let count = 0;
            for (const sel of list) {
              try {
                const nodes = document.querySelectorAll(sel);
                if (nodes.length > 0) {
                  matchedSelector = sel;
                  count = nodes.length;
                  break;
                }
              } catch {}
            }
            matches[key] = { matchedSelector, count };
          }
          return { url: location.href, matches };
        })()`,
      );
      return {
        ok: true,
        status: 'PROBED',
        url: result.url,
        matches: result.matches,
      };
    } finally {
      await session.close();
    }
  }

  private async extractResponsePayload(
    session: CdpSessionLike,
    scope: 'latest' | 'all',
  ): Promise<ExtractedPayload> {
    const respSels = JSON.stringify(this.selectors.responseContainer);
    const mdSels = JSON.stringify(this.selectors.responseMarkdown);
    const userSels = JSON.stringify(this.selectors.userMessage);
    const maxBytes = this.policy.limits.max_output_bytes;

    const raw = await session.evaluate<ExtractedPayload>(
      `(async () => {
        ${IN_PAGE_MARKDOWN_SERIALIZER_FN}
        const respSels = ${respSels};
        const mdSels = ${mdSels};
        const userSels = ${userSels};
        const scope = ${JSON.stringify(scope)};
        const maxImageBytes = ${JSON.stringify(maxBytes)};

        function queryAllFirst(sels) {
          for (const s of sels) {
            const list = Array.from(document.querySelectorAll(s));
            if (list.length > 0) return list;
          }
          return [];
        }

        const responses = queryAllFirst(respSels);
        if (responses.length === 0) {
          return { url: location.href, markdown: '', images: [] };
        }

        const targetResponses = scope === 'all' ? responses : [responses[responses.length - 1]];
        const parts = [];

        if (scope === 'all') {
          const queries = queryAllFirst(userSels);
          for (let i = 0; i < targetResponses.length; i++) {
            if (queries[i]) {
              const qText = (queries[i].innerText || queries[i].textContent || '').trim();
              if (qText) parts.push('## Prompt ' + (i + 1) + '\\n\\n' + qText);
            }
            const container = targetResponses[i];
            let mdNode = container;
            for (const ms of mdSels) {
              const found = container.querySelector(ms);
              if (found) { mdNode = found; break; }
            }
            const md = serializeNodeToMarkdown(mdNode);
            if (md) parts.push('## Response ' + (i + 1) + '\\n\\n' + md);
          }
        } else {
          const container = targetResponses[0];
          let mdNode = container;
          for (const ms of mdSels) {
            const found = container.querySelector(ms);
            if (found) { mdNode = found; break; }
          }
          parts.push(serializeNodeToMarkdown(mdNode));
        }

        const images = [];
        let totalImgBytes = 0;
        const seenSrc = new Set();

        for (const container of targetResponses) {
          const imgEls = Array.from(container.querySelectorAll('img'));
          for (const img of imgEls) {
            const src = img.currentSrc || img.src || '';
            if (!src || seenSrc.has(src)) continue;
            const w = img.naturalWidth || img.width || 0;
            const h = img.naturalHeight || img.height || 0;
            if (w > 0 && h > 0 && (w < 48 || h < 48)) continue;
            seenSrc.add(src);

            try {
              let extracted = null;
              if (src.startsWith('data:image/')) {
                const m = src.match(/^data:(image\\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
                if (m) {
                  extracted = { src, mime: m[1], base64: m[2] };
                }
              } else {
                try {
                  const resp = await fetch(src);
                  if (resp.ok) {
                    const blob = await resp.blob();
                    if (blob.type.startsWith('image/') && totalImgBytes + blob.size <= maxImageBytes) {
                      const dataUrl = await new Promise((resolve, reject) => {
                        const reader = new FileReader();
                        reader.onload = () => resolve(String(reader.result || ''));
                        reader.onerror = () => reject(new Error('FileReader failed'));
                        reader.readAsDataURL(blob);
                      });
                      const comma = dataUrl.indexOf(',');
                      if (comma > 0) {
                        extracted = { src, mime: blob.type, base64: dataUrl.slice(comma + 1) };
                      }
                    }
                  }
                } catch {}

                // Fallback for revoked blob: URLs (e.g. Gemini Web revokes blob URLs after <img> loads)
                if (!extracted && img.complete && w > 0 && h > 0) {
                  try {
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx2d = canvas.getContext('2d');
                    if (ctx2d) {
                      ctx2d.drawImage(img, 0, 0, w, h);
                      let dataUrl = canvas.toDataURL('image/png');
                      let mime = 'image/png';
                      let comma = dataUrl.indexOf(',');
                      let b64 = comma > 0 ? dataUrl.slice(comma + 1) : '';
                      let est = Math.floor(b64.length * 0.75);
                      if (totalImgBytes + est > maxImageBytes) {
                        dataUrl = canvas.toDataURL('image/jpeg', 0.92);
                        mime = 'image/jpeg';
                        comma = dataUrl.indexOf(',');
                        b64 = comma > 0 ? dataUrl.slice(comma + 1) : '';
                      }
                      if (b64) {
                        extracted = { src, mime, base64: b64 };
                      }
                    }
                  } catch {}
                }
              }

              if (extracted) {
                const estBytes = Math.floor(extracted.base64.length * 0.75);
                if (totalImgBytes + estBytes <= maxImageBytes) {
                  totalImgBytes += estBytes;
                  images.push(extracted);
                }
              }
            } catch {}
          }
        }

        const latestResp = targetResponses[targetResponses.length - 1];
        const hasExportArtifact = Boolean(
          latestResp &&
          Array.from(latestResp.querySelectorAll('button')).some((b) => {
            const t = (b.innerText || '').trim().toLowerCase();
            return t === '匯出' || t === 'export';
          }),
        );

        return {
          url: location.href,
          markdown: parts.join('\\n\\n').trim(),
          images,
          hasExportArtifact,
        };
      })()`,
      { awaitPromise: true, timeoutMs: 30_000 },
    );

    return raw;
  }

  private async downloadExportedArtifacts(
    session: CdpSessionLike,
    outDir: string,
    warnings: string[],
  ): Promise<string[]> {
    const resolvedOutDir = path.resolve(outDir);
    fs.mkdirSync(resolvedOutDir, { recursive: true });
    const beforeFiles = new Set(fs.readdirSync(resolvedOutDir));

    try {
      await session.send('Page.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: resolvedOutDir,
      });

      const expanded = await session.evaluate<boolean>(
        `(() => {
          const resp = Array.from(document.querySelectorAll('model-response')).pop();
          if (!resp) return false;
          const btn = Array.from(resp.querySelectorAll('button')).find((b) => {
            const t = (b.innerText || '').trim().toLowerCase();
            return t === '匯出' || t === 'export';
          });
          if (!btn) return false;
          btn.click();
          return true;
        })()`,
      );
      if (!expanded) return [];

      await sleep(450);
      const clickedDownload = await session.evaluate<boolean>(
        `(() => {
          const scopes = [
            Array.from(document.querySelectorAll('model-response')).pop(),
            document.querySelector('.cdk-overlay-container'),
          ].filter(Boolean);
          for (const scope of scopes) {
            const items = Array.from(scope.querySelectorAll('gem-menu-item, [role="menuitem"], button, a'));
            const dl = items.find((el) => {
              const t = (el.innerText || '').trim().toLowerCase();
              return (t === '下載' || t === 'download') && el.children.length <= 2;
            });
            if (dl) {
              dl.click();
              return true;
            }
          }
          return false;
        })()`,
      );
      if (!clickedDownload) {
        await this.pressEscape(session);
        return [];
      }

      const deadline = Date.now() + 12_000;
      const downloaded: string[] = [];
      while (Date.now() < deadline) {
        await sleep(500);
        const candidates = fs
          .readdirSync(resolvedOutDir)
          .filter(
            (f) =>
              !beforeFiles.has(f) &&
              !f.endsWith('.crdownload') &&
              !f.endsWith('.tmp') &&
              !f.endsWith('.part'),
          );
        if (candidates.length > 0) {
          for (const fileName of candidates) {
            const fullPath = path.join(resolvedOutDir, fileName);
            const size = fs.statSync(fullPath).size;
            if (size > this.policy.limits.max_output_bytes) {
              fs.unlinkSync(fullPath);
              warnings.push(`SKIPPED_OVERSIZED_DOWNLOAD:${fileName}`);
            } else {
              downloaded.push(fullPath);
            }
          }
          break;
        }
      }
      return downloaded;
    } catch (err) {
      warnings.push(`EXPORT_DOWNLOAD_FAILED:${String(err).slice(0, 80)}`);
      return [];
    }
  }

  private decodeAllowedImages(rawImages: ExtractedImage[]): {
    payloads: ImagePayload[];
    warnings: string[];
  } {
    const payloads: ImagePayload[] = [];
    const warnings: string[] = [];

    for (const img of rawImages) {
      if (!isAllowedImageUrl(img.src, this.policy.allowedImageHostSuffixes)) {
        warnings.push(`SKIPPED_DISALLOWED_IMAGE_HOST:${img.src.slice(0, 80)}`);
        continue;
      }
      const bytes = Buffer.from(img.base64, 'base64');
      if (bytes.byteLength === 0) continue;
      payloads.push({
        ext: mimeToExt(img.mime),
        bytes,
      });
    }

    return { payloads, warnings };
  }

  private async pressEscape(session: CdpSessionLike): Promise<void> {
    await session.send('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    await session.send('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
  }

  private async selectSurface(
    session: CdpSessionLike,
    surface: GeminiSurface,
    warnings: string[],
  ): Promise<void> {
    const surfaceSels = this.selectors.surfaceButton ?? ['button.gem-segmented-button-action'];
    const hints = surface === 'task' ? ['任務', 'tasks', 'task', 'agent'] : ['對話', 'chat'];
    const clicked = await session.evaluate<boolean>(
      `(() => {
        const sels = ${JSON.stringify(surfaceSels)};
        const hints = ${JSON.stringify(hints)};
        const candidates = [];
        for (const s of sels) {
          candidates.push(...Array.from(document.querySelectorAll(s)));
        }
        for (const btn of candidates) {
          const txt = (btn.innerText || btn.getAttribute('aria-label') || '').trim().toLowerCase();
          if (hints.some((h) => txt === h || txt.includes(h))) {
            btn.click();
            return true;
          }
        }
        return false;
      })()`,
    );
    if (!clicked) {
      warnings.push(`SURFACE_NOT_FOUND:${surface}`);
    } else {
      await sleep(300);
    }
  }

  private async selectModelTier(
    session: CdpSessionLike,
    model: GeminiModelTier,
    warnings: string[],
  ): Promise<void> {
    if (model === 'default') return;
    const pickerSels = this.selectors.modelPickerButton ?? [
      "button[data-test-id='bard-mode-menu-button']",
      'button.input-area-switch',
    ];
    const opened = await session.evaluate<boolean>(
      `(() => {
        const sels = ${JSON.stringify(pickerSels)};
        for (const s of sels) {
          const el = document.querySelector(s);
          if (el) { el.click(); return true; }
        }
        return false;
      })()`,
    );
    if (!opened) {
      warnings.push(`MODEL_PICKER_NOT_FOUND:${model}`);
      return;
    }
    await sleep(350);

    const tierHints: Record<Exclude<GeminiModelTier, 'default'>, string[]> = {
      auto: ['自動', 'auto'],
      fast: ['hydrogen', 'fast', 'flash', '快速', '全天候'],
      thinking: ['neon', 'thinking', '深入分析', '思考'],
      pro: ['carbon', 'pro', 'ultra', '複雜任務', '程式編寫'],
    };
    const hints = tierHints[model];

    const outcome = await session.evaluate<'SELECTED' | 'UPSELL_OR_DISABLED' | 'NOT_FOUND'>(
      `(() => {
        const hints = ${JSON.stringify(hints)};
        const items = Array.from(document.querySelectorAll('[role="menuitemradio"], [role="option"]'));
        for (const item of items) {
          const txt = (item.innerText || item.getAttribute('aria-label') || '').toLowerCase();
          if (!hints.some((h) => txt.includes(h))) continue;
          const testId = (item.getAttribute('data-test-id') || '').toLowerCase();
          const disabled = item.getAttribute('aria-disabled') === 'true' || Boolean(item.disabled);
          if (disabled || testId.includes('upsell')) {
            return 'UPSELL_OR_DISABLED';
          }
          item.click();
          return 'SELECTED';
        }
        return 'NOT_FOUND';
      })()`,
    );

    if (outcome === 'SELECTED') {
      await sleep(300);
      return;
    }
    await this.pressEscape(session);
    await sleep(150);
    if (outcome === 'UPSELL_OR_DISABLED') {
      warnings.push(`MODEL_UPSELL_OR_DISABLED:${model}`);
    } else {
      warnings.push(`MODEL_OPTION_NOT_FOUND:${model}`);
    }
  }

  private async selectThinkingLevel(
    session: CdpSessionLike,
    level: GeminiThinkingLevel,
    warnings: string[],
  ): Promise<void> {
    if (level === 'default') return;
    const pickerSels = this.selectors.modelPickerButton ?? [
      "button[data-test-id='bard-mode-menu-button']",
      'button.input-area-switch',
    ];
    const opened = await session.evaluate<boolean>(
      `(() => {
        const sels = ${JSON.stringify(pickerSels)};
        for (const s of sels) {
          const el = document.querySelector(s);
          if (el) { el.click(); return true; }
        }
        return false;
      })()`,
    );
    if (!opened) {
      warnings.push(`THINKING_PICKER_NOT_FOUND:${level}`);
      return;
    }
    await sleep(350);

    const triggerRect = await session.evaluate<{ x: number; y: number } | null>(
      `(() => {
        const el = Array.from(document.querySelectorAll('[role="menuitem"]')).find((e) => {
          const t = (e.innerText || '').toLowerCase();
          return t.includes('思考程度') || t.includes('thinking');
        });
        if (!el || el.getAttribute('aria-disabled') === 'true') return null;
        const r = el.getBoundingClientRect();
        el.click();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`,
    );

    if (!triggerRect) {
      await this.pressEscape(session);
      warnings.push(`THINKING_SUBMENU_NOT_FOUND:${level}`);
      return;
    }

    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: triggerRect.x,
      y: triggerRect.y,
    });
    await sleep(350);

    const levelHints: Record<Exclude<GeminiThinkingLevel, 'default'>, string[]> = {
      low: ['低', 'low', 'fast', '快速', '精簡'],
      medium: ['中', 'medium', 'standard', '標準', '平衡'],
      high: ['高', 'high', 'deep', '深入', '最大'],
    };
    const clicked = await session.evaluate<boolean>(
      `(() => {
        const hints = ${JSON.stringify(levelHints[level])};
        const items = Array.from(document.querySelectorAll('[role="menuitemradio"], [role="option"], [role="menuitem"]'));
        for (const item of items) {
          const t = (item.innerText || '').trim().toLowerCase();
          if (!t || t.includes('思考程度') || t.includes('thinking level')) continue;
          if (hints.some((h) => t === h || t.includes(h))) {
            item.click();
            return true;
          }
        }
        return false;
      })()`,
    );

    if (!clicked) {
      await this.pressEscape(session);
      await sleep(150);
      await this.pressEscape(session);
      warnings.push(`THINKING_LEVEL_NOT_FOUND:${level}`);
    } else {
      await sleep(250);
    }
  }

  private async selectToolMode(
    session: CdpSessionLike,
    mode: Exclude<GeminiMode, 'chat'>,
    warnings: string[],
  ): Promise<void> {
    const modeSels = this.selectors.modeButtons[mode] ?? [];
    const textHints =
      mode === 'deep_research'
        ? ['deep research', '深度研究']
        : mode === 'canvas'
          ? ['canvas']
          : ['create image', 'image', '建立圖片', '圖片'];

    const directHit = await session.evaluate<boolean>(
      `(() => {
        const sels = ${JSON.stringify(modeSels)};
        for (const s of sels) {
          const el = document.querySelector(s);
          if (el) { el.click(); return true; }
        }
        const hints = ${JSON.stringify(textHints)};
        const buttons = Array.from(document.querySelectorAll('button, [role="menuitem"], [role="option"]'));
        for (const btn of buttons) {
          const txt = (btn.innerText || btn.getAttribute('aria-label') || '').toLowerCase();
          if (hints.some((h) => txt.includes(h))) {
            btn.click();
            return true;
          }
        }
        return false;
      })()`,
    );
    if (directHit) {
      await sleep(350);
      return;
    }

    // Fallback: open tools menu ("上傳與工具" / "Tools") and search inside
    const toolsSels = this.selectors.toolsMenuButton ?? [
      "button[aria-label*='上傳與工具']",
      "button[aria-label*='工具']",
      "button[aria-label*='Tools' i]",
    ];
    const openedTools = await session.evaluate<boolean>(
      `(() => {
        const sels = ${JSON.stringify(toolsSels)};
        for (const s of sels) {
          const el = document.querySelector(s);
          if (el) { el.click(); return true; }
        }
        return false;
      })()`,
    );
    if (!openedTools) {
      warnings.push(`MODE_TOGGLE_NOT_FOUND:${mode}`);
      return;
    }
    await sleep(350);

    const menuHit = await session.evaluate<boolean>(
      `(() => {
        const hints = ${JSON.stringify(textHints)};
        const items = Array.from(document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"]'));
        for (const item of items) {
          const txt = (item.innerText || item.getAttribute('aria-label') || '').toLowerCase();
          if (hints.some((h) => txt.includes(h))) {
            item.click();
            return true;
          }
        }
        return false;
      })()`,
    );
    if (menuHit) {
      await sleep(350);
      return;
    }

    await this.pressEscape(session);
    warnings.push(`MODE_TOGGLE_NOT_FOUND:${mode}`);
  }

  async ask(req: GeminiAskRequest): Promise<GeminiAskResult> {
    const mode: GeminiMode = req.mode ?? 'chat';
    const prompt = typeof req.prompt === 'string' ? req.prompt : '';
    const workspacePath = req.workspacePath ?? process.cwd();
    const outDir = req.outDir
      ? path.resolve(req.outDir)
      : resolveProjectRelativePath(this.policy.defaultOutDir);
    const attachPaths = Array.isArray(req.attachPaths) ? req.attachPaths : [];

    let ctx: WorkerLifecycleContext = create_worker_lifecycle();

    const attachInfo = inspectAttachments(attachPaths, this.policy);
    if (!attachInfo.ok && !attachInfo.hasConfidential) {
      return {
        status: 'BLOCKED',
        lifecycle: ctx.state,
        error: attachInfo.error ?? 'E_ATTACHMENT_INVALID',
      };
    }

    const markerCheck = verifySessionMarker(this.profileDir, this.policy);
    const confidentialWorkspace =
      isConfidentialPath(workspacePath, this.policy) ||
      isConfidentialPath(outDir, this.policy) ||
      attachInfo.hasConfidential;

    const targetUrl = 'https://gemini.google.com/app';
    const hourlyCount = this.rateLimiter.countRecent();

    const guardInput: DispatchGuardInput = {
      is_loopback: isLoopbackHost(this.policy.cdpHost),
      is_isolated_profile: markerCheck.ok,
      is_allowed_origin: isAllowedOrigin(targetUrl, this.policy.allowedOrigins),
      is_confidential_path: confidentialWorkspace,
      prompt_len: Array.from(prompt).length,
      attach_count: attachInfo.attachCount,
      max_attach_mb: attachInfo.maxAttachMb,
      hourly_count: hourlyCount,
    };

    const precheckStep = step_worker_lifecycle(ctx, 'precheck', {
      dispatch_guard: guardInput,
    });
    if (!precheckStep.ok) {
      return {
        status: 'BLOCKED',
        lifecycle: ctx.state,
        error: precheckStep.error,
        ruleErrors: precheckStep.ruleErrors,
        reason: markerCheck.ok ? undefined : markerCheck.reason,
      };
    }
    ctx = precheckStep.ctx;

    // Connect to isolated Chrome
    let targets: CdpTarget[];
    try {
      targets = await this.cdpClient.listTargets(5000);
    } catch (err) {
      return {
        status: 'ERROR',
        lifecycle: ctx.state,
        error: `CHROME_OFFLINE: 無法連線至 127.0.0.1:${this.policy.cdpPort} (${String(err)})`,
      };
    }

    let geminiTab = this.findGeminiTarget(targets, req.sessionKey);
    let openedNewTab = false;
    if (!geminiTab) {
      const authTab = this.findAuthTarget(targets);
      if (authTab && this.busyTargetIds.size === 0) {
        const paused = step_worker_lifecycle(ctx, 'pause_for_human_auth');
        if (paused.ok) ctx = paused.ctx;
        return {
          status: 'NEED_HUMAN_AUTH',
          lifecycle: ctx.state,
          reason: `偵測到 Google 登入頁 (${authTab.url})`,
          actionRequired: '請在隔離 Chrome 視窗手動完成登入後，再重新呼叫 gemini_ask。',
        };
      }
      geminiTab = await this.cdpClient.newTab(targetUrl, this.policy.allowedOrigins, 8000);
      openedNewTab = true;
      await sleep(1500);
    }

    if (!geminiTab.webSocketDebuggerUrl) {
      return {
        status: 'ERROR',
        lifecycle: ctx.state,
        error: 'E_NO_CDP_WEBSOCKET_URL',
      };
    }

    this.busyTargetIds.add(geminiTab.id);
    if (req.sessionKey) {
      this.sessionSlots.set(req.sessionKey, geminiTab.id);
    }

    const session = await this.cdpClient.connectTarget(
      geminiTab.webSocketDebuggerUrl,
      this.policy.allowedOrigins,
      this.policy.timeoutsMs.cdp,
    );

    const warnings: string[] = [];
    try {
      if (openedNewTab) {
        await this.waitForFreshGeminiReady(session, 10_000);
      }

      const auth = await this.inspectPageAuth(session);
      if (
        isAuthChallengeUrl(auth.url, this.policy.authChallengeHosts) ||
        auth.hasAuthIndicator ||
        auth.hasCaptcha
      ) {
        const paused = step_worker_lifecycle(ctx, 'pause_for_human_auth');
        if (paused.ok) ctx = paused.ctx;
        return {
          status: 'NEED_HUMAN_AUTH',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
          reason: auth.hasCaptcha
            ? '偵測到驗證碼或人機驗證'
            : `偵測到未登入或登入重導向 (${auth.url})`,
          actionRequired: '請在隔離 Chrome 視窗手動完成登入或驗證，再重新呼叫 gemini_ask。',
        };
      }

      const dispatchStep = step_worker_lifecycle(ctx, 'dispatch', {
        dispatch_guard: guardInput,
      });
      if (!dispatchStep.ok) {
        return {
          status: 'BLOCKED',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
          error: dispatchStep.error,
          ruleErrors: dispatchStep.ruleErrors,
        };
      }
      ctx = dispatchStep.ctx;
      this.rateLimiter.recordDispatch();

      let beforeCount = 0;
      const submitResult = await this.withSubmitLock(async () => {
        if (this.busyTargetIds.size > 1) {
          try {
            await session.send('Page.bringToFront');
            await sleep(250);
          } catch {
            // ignore in mock or restricted environments
          }
        }

        if (req.newChat && !openedNewTab) {
          await session.navigate(targetUrl, this.policy.timeoutsMs.cdp);
          await this.waitForFreshGeminiReady(session, 10_000);
        }

        // Optional surface switch ("對話" vs "任務")
        if (req.surface) {
          await this.selectSurface(session, req.surface, warnings);
        }

        // Optional model tier & thinking level switch
        if (req.model && req.model !== 'default') {
          await this.selectModelTier(session, req.model, warnings);
        }
        if (req.thinkingLevel && req.thinkingLevel !== 'default') {
          await this.selectThinkingLevel(session, req.thinkingLevel, warnings);
        }

        // Optional tool mode toggle (deep_research / image / canvas)
        if (mode === 'deep_research' || mode === 'image' || mode === 'canvas') {
          await this.selectToolMode(session, mode, warnings);
        }

        // Optional attachments
        if (attachInfo.canonicalPaths.length > 0) {
          let inputSel = await session.evaluate<string | null>(
            `(() => {
              const sels = ${JSON.stringify(this.selectors.fileInput)};
              for (const s of sels) {
                if (document.querySelector(s)) return s;
              }
              return null;
            })()`,
          );
          if (!inputSel) {
            await session.evaluate(
              `(() => {
                const triggers = ${JSON.stringify(this.selectors.uploadTrigger)};
                for (const s of triggers) {
                  const el = document.querySelector(s);
                  if (el) { el.click(); return true; }
                }
                return false;
              })()`,
            );
            await sleep(500);
            inputSel = this.selectors.fileInput[0] ?? "input[type='file']";
          }
          await session.setFileInputFiles(inputSel, attachInfo.canonicalPaths);
          await sleep(800);
        }

        // Count responses before sending
        beforeCount = await session.evaluate<number>(
          `(() => {
            const sels = ${JSON.stringify(this.selectors.responseContainer)};
            for (const s of sels) {
              const n = document.querySelectorAll(s).length;
              if (n > 0) return n;
            }
            return 0;
          })()`,
        );

        // Focus prompt box
        const focused = await session.evaluate<boolean>(
          `(() => {
            const sels = ${JSON.stringify(this.selectors.promptInput)};
            for (const s of sels) {
              const el = document.querySelector(s);
              if (el) {
                el.focus();
                return true;
              }
            }
            return false;
          })()`,
        );
        if (!focused) {
          return {
            ok: false as const,
            error:
              'E_PROMPT_INPUT_NOT_FOUND: 找不到 Gemini 輸入框，請執行 node src/cli.ts probe 校正 selectors.json。',
          };
        }

        await session.insertText(prompt);

        // Wait up to 3s for send button to become enabled, then click ONCE
        const enableDeadline = Date.now() + 3000;
        let clickedOnce = false;
        while (Date.now() < enableDeadline) {
          await sleep(200);
          clickedOnce = await session.evaluate<boolean>(
            `(() => {
              const sels = ${JSON.stringify(this.selectors.sendButton)};
              for (const s of sels) {
                const el = document.querySelector(s);
                if (el && !el.disabled && el.getAttribute('aria-disabled') !== 'true') {
                  el.click();
                  return true;
                }
              }
              return false;
            })()`,
          );
          if (clickedOnce) break;
        }

        // Confirm submission via ANY of: empty input, stop button visible, or responseCount increased.
        // Never click sendButton again in a loop (prevents duplicate image/chat dispatches).
        let submitted = false;
        if (clickedOnce) {
          const confirmDeadline = Date.now() + 2500;
          while (Date.now() < confirmDeadline) {
            await sleep(300);
            submitted = await session.evaluate<boolean>(
              `(() => {
                const pSels = ${JSON.stringify(this.selectors.promptInput)};
                const stopSels = ${JSON.stringify(this.selectors.stopButton)};
                const respSels = ${JSON.stringify(this.selectors.responseContainer)};
                const before = ${JSON.stringify(beforeCount)};
                const isGenerating = stopSels.some((s) => Boolean(document.querySelector(s)));
                let respCount = 0;
                for (const s of respSels) {
                  const n = document.querySelectorAll(s).length;
                  if (n > 0) { respCount = n; break; }
                }
                let hasText = false;
                for (const s of pSels) {
                  const el = document.querySelector(s);
                  if (el) { hasText = (el.innerText || '').trim().length > 0; break; }
                }
                return !hasText || isGenerating || respCount > before;
              })()`,
            );
            if (submitted) break;
          }
        }

        if (!submitted) {
          await session.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
          });
          await session.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
          });
        }
        return { ok: true as const };
      });

      if (!submitResult.ok) {
        return {
          status: 'ERROR',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
          error: submitResult.error,
        };
      }

      // Deterministic polling loop (0 LLM tokens)
      const timeoutMs =
        req.timeoutMs ??
        (mode === 'canvas' ? this.policy.timeoutsMs.chat : this.policy.timeoutsMs[mode]);
      const deadline = Date.now() + timeoutMs;
      let stablePolls = 0;
      let lastLen = -1;
      let lastImgCount = -1;

      while (Date.now() < deadline) {
        await sleep(this.pollIntervalMs);
        const poll = await session.evaluate<PagePollState>(
          `(() => {
            const authSels = ${JSON.stringify(this.selectors.authIndicators)};
            const captchaSels = ${JSON.stringify(this.selectors.captchaIndicators)};
            const stopSels = ${JSON.stringify(this.selectors.stopButton)};
            const respSels = ${JSON.stringify(this.selectors.responseContainer)};
            const confirmSels = ${JSON.stringify(this.selectors.researchPlanConfirmButton)};

            const hasAuthIndicator = authSels.some((s) => Boolean(document.querySelector(s)));
            const hasCaptcha = captchaSels.some((s) => Boolean(document.querySelector(s)));
            const isGenerating = stopSels.some((s) => Boolean(document.querySelector(s)));
            const hasResearchConfirm = confirmSels.some((s) => Boolean(document.querySelector(s)));

            let nodes = [];
            for (const s of respSels) {
              const found = Array.from(document.querySelectorAll(s));
              if (found.length > 0) { nodes = found; break; }
            }
            const latest = nodes.length > 0 ? nodes[nodes.length - 1] : null;
            const latestTextLen = latest ? (latest.innerText || latest.textContent || '').trim().length : 0;
            const latestImageCount = latest ? latest.querySelectorAll('img').length : 0;
            return {
              url: location.href,
              hasAuthIndicator,
              hasCaptcha,
              responseCount: nodes.length,
              isGenerating,
              hasResearchConfirm,
              latestTextLen,
              latestImageCount,
            };
          })()`,
        );

        if (
          isAuthChallengeUrl(poll.url, this.policy.authChallengeHosts) ||
          poll.hasAuthIndicator ||
          poll.hasCaptcha
        ) {
          const paused = step_worker_lifecycle(ctx, 'pause_on_challenge');
          if (paused.ok) ctx = paused.ctx;
          return {
            status: 'NEED_HUMAN_AUTH',
            lifecycle: ctx.state,
            reason: poll.hasCaptcha
              ? '派工過程中偵測到驗證碼或人機驗證'
              : `派工過程中重導向至登入頁 (${poll.url})`,
            actionRequired: '請在隔離 Chrome 視窗手動完成驗證或登入。',
          };
        }

        if (mode === 'deep_research' && poll.hasResearchConfirm) {
          if (req.autoConfirmResearchPlan) {
            await session.evaluate(
              `(() => {
                const sels = ${JSON.stringify(this.selectors.researchPlanConfirmButton)};
                for (const s of sels) {
                  const el = document.querySelector(s);
                  if (el) { el.click(); return true; }
                }
                return false;
              })()`,
            );
            stablePolls = 0;
            continue;
          }
          return {
            status: 'AWAITING_PLAN_CONFIRMATION',
            lifecycle: ctx.state,
            reason: 'Deep Research 已產生研究計畫，等待確認開始研究。',
            actionRequired: '請在隔離 Chrome 視窗點擊開始研究，完成後呼叫 gemini_export_current 收割結果；或傳入 autoConfirmResearchPlan: true。',
          };
        }

        const hasNewResponse =
          poll.responseCount > beforeCount ||
          (beforeCount === 0 && (poll.latestTextLen > 0 || poll.latestImageCount > 0));

        if (hasNewResponse && !poll.isGenerating && (poll.latestTextLen > 0 || poll.latestImageCount > 0)) {
          if (poll.latestTextLen === lastLen && poll.latestImageCount === lastImgCount) {
            stablePolls += 1;
            if (stablePolls >= 2) {
              break;
            }
          } else {
            stablePolls = 0;
            lastLen = poll.latestTextLen;
            lastImgCount = poll.latestImageCount;
          }
        } else {
          stablePolls = 0;
        }
      }

      const extracted = await this.extractResponsePayload(session, 'latest');
      const sanitized = sanitizeMarkdown(extracted.markdown);
      const { payloads: imagePayloads, warnings: imgWarnings } = this.decodeAllowedImages(
        extracted.images,
      );
      const allWarnings = [...warnings, ...sanitized.warnings, ...imgWarnings];
      const exportedFiles =
        extracted.hasExportArtifact
          ? await this.downloadExportedArtifacts(session, outDir, allWarnings)
          : [];

      const sanitizeStep = step_worker_lifecycle(ctx, 'sanitize');
      if (!sanitizeStep.ok) {
        return {
          status: 'ERROR',
          lifecycle: ctx.state,
          error: sanitizeStep.error,
        };
      }
      ctx = sanitizeStep.ctx;

      const written = writeValidatedArtifact({
        lifecycleCtx: ctx,
        policy: this.policy,
        outDir,
        slugBase: prompt.slice(0, 60),
        mode,
        pageUrl: extracted.url,
        promptSha256: sha256Hex(prompt),
        cleanMarkdown: sanitized.cleanText,
        warnings: allWarnings,
        images: imagePayloads,
      });

      if (!written.ok) {
        return {
          status: 'BLOCKED',
          lifecycle: ctx.state,
          error: written.error,
          ruleErrors: written.ruleErrors,
        };
      }

      return {
        status: 'COMPLETED',
        lifecycle: written.lifecycle.state,
        tabId: geminiTab.id,
        sessionKey: req.sessionKey,
        mdPath: written.mdPath,
        downloadedFiles: [...written.downloadedFiles, ...exportedFiles],
        charCount: sanitized.cleanText.length,
        warnings: allWarnings,
        preview: buildUntrustedPreview(sanitized.cleanText),
        hourlyRemaining: this.rateLimiter.remaining(this.policy.limits.max_hourly_dispatches),
      };
    } finally {
      this.busyTargetIds.delete(geminiTab.id);
      await session.close();
    }
  }

  async askBatch(
    tasks: GeminiAskRequest[],
    maxConcurrency = 3,
  ): Promise<GeminiBatchResult> {
    const safeConcurrency = Math.max(1, Math.min(3, Math.floor(maxConcurrency || 1)));
    const results: GeminiAskResult[] = new Array(tasks.length);
    let cursor = 0;

    const runWorker = async (): Promise<void> => {
      while (true) {
        const idx = cursor++;
        if (idx >= tasks.length) return;
        const task = tasks[idx];
        const sessionKey = task.sessionKey ?? `batch_${idx + 1}`;
        results[idx] = await this.ask({
          ...task,
          sessionKey,
        });
      }
    };

    const workerCount = Math.min(safeConcurrency, tasks.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    const succeeded = results.filter((r) => r.status === 'COMPLETED').length;
    const failed = results.length - succeeded;
    const status: GeminiBatchResult['status'] =
      failed === 0 ? 'COMPLETED' : succeeded > 0 ? 'PARTIAL' : 'FAILED';

    return {
      status,
      total: results.length,
      succeeded,
      failed,
      maxConcurrency: safeConcurrency,
      results,
    };
  }

  async exportCurrent(req: GeminiExportRequest = {}): Promise<GeminiExportResult> {
    const scope = req.scope ?? 'latest';
    const workspacePath = req.workspacePath ?? process.cwd();
    const outDir = req.outDir
      ? path.resolve(req.outDir)
      : resolveProjectRelativePath(this.policy.defaultOutDir);

    if (
      isConfidentialPath(workspacePath, this.policy) ||
      isConfidentialPath(outDir, this.policy)
    ) {
      return {
        status: 'BLOCKED',
        error: 'rule_failed:dispatch_guard',
        ruleErrors: ['E_CONFIDENTIAL_WORKSPACE'],
      };
    }

    const markerCheck = verifySessionMarker(this.profileDir, this.policy);
    if (!markerCheck.ok) {
      return {
        status: 'BLOCKED',
        error: 'E_SHARED_CHROME_PROFILE',
        reason: markerCheck.reason,
      };
    }

    let targets: CdpTarget[];
    try {
      targets = await this.cdpClient.listTargets(5000);
    } catch (err) {
      return {
        status: 'ERROR',
        error: `CHROME_OFFLINE: ${String(err)}`,
      };
    }

    const geminiTab = this.findGeminiTarget(targets, req.sessionKey);
    if (!geminiTab || !geminiTab.webSocketDebuggerUrl) {
      return {
        status: 'ERROR',
        error: 'NO_GEMINI_TAB: 找不到已開啟的 gemini.google.com 分頁。',
      };
    }

    this.busyTargetIds.add(geminiTab.id);
    const session = await this.cdpClient.connectTarget(
      geminiTab.webSocketDebuggerUrl,
      this.policy.allowedOrigins,
      this.policy.timeoutsMs.cdp,
    );
    try {
      const auth = await this.inspectPageAuth(session);
      if (
        isAuthChallengeUrl(auth.url, this.policy.authChallengeHosts) ||
        auth.hasAuthIndicator ||
        auth.hasCaptcha
      ) {
        return {
          status: 'NEED_HUMAN_AUTH',
          reason: '偵測到登入或人機驗證畫面',
          actionRequired: '請先在隔離 Chrome 視窗完成登入或驗證。',
        };
      }

      const extracted = await this.extractResponsePayload(session, scope);
      const sanitized = sanitizeMarkdown(extracted.markdown);
      const { payloads: imagePayloads, warnings: imgWarnings } = this.decodeAllowedImages(
        extracted.images,
      );
      const allWarnings = [...sanitized.warnings, ...imgWarnings];
      const exportedFiles =
        extracted.hasExportArtifact
          ? await this.downloadExportedArtifacts(session, outDir, allWarnings)
          : [];

      const written = writeValidatedArtifact({
        policy: this.policy,
        outDir,
        slugBase: `export-${scope}`,
        mode: `export_${scope}`,
        pageUrl: extracted.url,
        promptSha256: sha256Hex(`export:${scope}:${extracted.url}`),
        cleanMarkdown: sanitized.cleanText,
        warnings: allWarnings,
        images: imagePayloads,
      });

      if (!written.ok) {
        return {
          status: 'BLOCKED',
          error: written.error,
          ruleErrors: written.ruleErrors,
        };
      }

      return {
        status: 'COMPLETED',
        tabId: geminiTab.id,
        sessionKey: req.sessionKey,
        mdPath: written.mdPath,
        downloadedFiles: [...written.downloadedFiles, ...exportedFiles],
        charCount: sanitized.cleanText.length,
        warnings: allWarnings,
        preview: buildUntrustedPreview(sanitized.cleanText),
      };
    } finally {
      this.busyTargetIds.delete(geminiTab.id);
      await session.close();
    }
  }
}
