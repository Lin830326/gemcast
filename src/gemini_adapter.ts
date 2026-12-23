import fs from 'node:fs';
import path from 'node:path';
import {
  check_dispatch_guard,
  check_worker_policy,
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
  FileLease,
  SessionStore,
  isLeaseActive,
  safeLockName,
  sleep,
} from './coordination.ts';
import {
  resolveEndpoint,
  type EndpointFailure,
  type EndpointResolution,
  type ResolvedEndpoint,
} from './endpoint.ts';
import {
  coordinationDirFor,
  inspectDesktopGemini,
  launchIsolatedChrome,
  resolveChromePath,
  type DesktopGeminiInfo,
  type LaunchOptions,
  type LaunchResult,
} from './launcher.ts';
import {
  HourlyRateLimiter,
  PROJECT_ROOT,
  inspectAttachments,
  isAllowedImageUrl,
  isAllowedOrigin,
  isAuthChallengeUrl,
  isConfidentialPath,
  isIsolatedProfilePath,
  isLoopbackHost,
  loadPolicy,
  resolveDefaultProfileDir,
  resolveDefaultStateDir,
  resolveImplicitWorkspacePath,
  resolveSafeDefaultOutDir,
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
  imageOverflowButton?: string[];
  authIndicators: string[];
  captchaIndicators: string[];
}

export interface GeminiHealthResult {
  ok: boolean;
  status: 'READY' | 'CHROME_OFFLINE' | 'NOT_ISOLATED' | 'IDENTITY_MISMATCH' | 'NO_GEMINI_TAB' | 'NEED_HUMAN_AUTH';
  url?: string;
  browserVersion?: string;
  profileDir: string;
  cdpPort?: number;
  endpointVerified?: boolean;
  endpointSource?: 'DevToolsActivePort' | 'marker' | 'injected';
  openGeminiTabs?: number;
  activeLeases?: number;
  desktopGemini?: {
    installed: boolean;
    running: boolean | null;
    isolatedFromWorker: boolean;
  };
  hourlyRemaining: number;
  details: string;
}

export interface GeminiDoctorResult {
  ok: boolean;
  policyOk: boolean;
  profileIsolated: boolean;
  profileDir: string;
  chromePath: string | null;
  endpoint: EndpointResolution | { ok: true; source: 'injected'; port: number };
  desktopGemini: DesktopGeminiInfo;
  coordination: {
    dir: string;
    activeLeases: number;
    sessionBindings: number;
  };
  rateLimit: {
    usedLastHour: number;
    remaining: number;
    maxHourly: number;
  };
  health: GeminiHealthResult;
}

export interface GeminiProgressInfo {
  progress: number;
  total?: number;
  message: string;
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
  signal?: AbortSignal;
  onProgress?: (info: GeminiProgressInfo) => void;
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
  coordinationDir?: string;
  pollIntervalMs?: number;
  longPollMaxWaitMs?: number;
  quietPeriodMs?: number;
  endpointResolver?: (profileDir: string, policy: WorkerPolicyConfig) => Promise<EndpointResolution>;
  launcher?: (opts: LaunchOptions) => Promise<LaunchResult>;
  desktopInspector?: (profileDir: string) => DesktopGeminiInfo;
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
  imagesPending?: number;
  hasImageOverflowButton?: boolean;
  settled?: boolean;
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
  unresolvedImageUrls?: string[];
  hasImageOverflowMenu?: boolean;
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
    if (
      tag === 'script' ||
      tag === 'style' ||
      tag === 'noscript' ||
      tag === 'svg' ||
      tag === 'button' ||
      (node.hasAttribute && node.hasAttribute('data-hide-from-message-actions')) ||
      (node.getAttribute &&
        (node.getAttribute('role') === 'toolbar' ||
          node.getAttribute('data-testid') === 'chat-thought-card' ||
          String(node.getAttribute('data-stream-block') || '').includes('FollowUp')))
    ) {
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
      const raw = children(node, depth);
      const trimmed = raw.trim();
      if (!trimmed) return '';
      const lead = /^\\s/.test(raw) ? ' ' : '';
      const trail = /\\s$/.test(raw) ? ' ' : '';
      return lead + '**' + trimmed + '**' + trail;
    }
    if (tag === 'em' || tag === 'i') {
      const raw = children(node, depth);
      const trimmed = raw.trim();
      if (!trimmed) return '';
      const lead = /^\\s/.test(raw) ? ' ' : '';
      const trail = /\\s$/.test(raw) ? ' ' : '';
      return lead + '*' + trimmed + '*' + trail;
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
      const startNum = tag === 'ol' ? (parseInt(node.getAttribute('start') || '1', 10) || 1) : 1;
      const items = Array.from(node.children).filter(function(c) { return c.tagName && c.tagName.toLowerCase() === 'li'; });
      const lines = items.map(function(li, idx) {
        const bullet = tag === 'ol' ? ((startNum + idx) + '. ') : '- ';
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
  if (md) return md;
  if (root.querySelector && root.querySelector('img')) return '';
  return (root.innerText || root.textContent || '').trim();
}`;

export function loadSelectors(selectorsPath?: string): SelectorsConfig {
  const resolved = selectorsPath
    ? path.resolve(selectorsPath)
    : path.join(PROJECT_ROOT, 'config', 'selectors.json');
  return JSON.parse(fs.readFileSync(resolved, 'utf8')) as SelectorsConfig;
}

function mimeToExt(mime: string): string {
  const lower = mime.toLowerCase();
  if (lower.includes('jpeg') || lower.includes('jpg')) return 'jpg';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  return 'png';
}

interface ResolvedClientResult {
  ok: true;
  client: CdpClientLike;
  port: number;
  browserVersion?: string;
  source: 'DevToolsActivePort' | 'marker' | 'injected';
  endpoint?: ResolvedEndpoint;
  autoLaunched?: boolean;
}

interface FailedClientResult {
  ok: false;
  failure: EndpointFailure;
}

type EnsureEndpointResult = ResolvedClientResult | FailedClientResult;

interface AcquiredSlot {
  target: CdpTarget;
  lease: FileLease;
  openedNewTab: boolean;
  reusedSession: boolean;
  forceNewChat: boolean;
}

type AcquireSlotResult =
  | { ok: true; slot: AcquiredSlot }
  | { ok: false; kind: 'NEED_HUMAN_AUTH'; authTab: CdpTarget }
  | { ok: false; kind: 'ABORTED' }
  | { ok: false; kind: 'ERROR'; error: string };

export class GeminiWorker {
  private readonly policy: WorkerPolicyConfig;
  private readonly selectors: SelectorsConfig;
  private readonly injectedCdpClient?: CdpClientLike;
  private cachedCdpClient?: { port: number; client: CdpClient };
  private readonly rateLimiter: HourlyRateLimiter;
  private readonly profileDir: string;
  private readonly coordDir: string;
  private readonly sessionStore: SessionStore;
  private readonly pollIntervalMs: number;
  private readonly longPollMaxWaitMs: number;
  private readonly quietPeriodMs: number;
  private readonly endpointResolver: (profileDir: string, policy: WorkerPolicyConfig) => Promise<EndpointResolution>;
  private readonly launcher: (opts: LaunchOptions) => Promise<LaunchResult>;
  private readonly desktopInspector: (profileDir: string) => DesktopGeminiInfo;
  private readonly busyTargetIds = new Set<string>();

  constructor(options: GeminiWorkerOptions = {}) {
    this.policy = options.policy ?? loadPolicy();
    this.selectors = options.selectors ?? loadSelectors();
    this.injectedCdpClient = options.cdpClient;
    this.profileDir = options.profileDir ?? resolveDefaultProfileDir(this.policy);
    this.coordDir = options.coordinationDir ?? coordinationDirFor(this.profileDir);
    this.rateLimiter =
      options.rateLimiter ??
      new HourlyRateLimiter(resolveDefaultStateDir(this.policy, this.coordDir));
    this.sessionStore = new SessionStore(this.coordDir);
    this.pollIntervalMs = options.pollIntervalMs ?? 1500;
    this.longPollMaxWaitMs = options.longPollMaxWaitMs ?? 8000;
    this.quietPeriodMs = options.quietPeriodMs ?? 1200;
    this.endpointResolver = options.endpointResolver ?? resolveEndpoint;
    this.launcher = options.launcher ?? launchIsolatedChrome;
    this.desktopInspector = options.desktopInspector ?? inspectDesktopGemini;
  }

  getPolicy(): WorkerPolicyConfig {
    return this.policy;
  }

  private lockPathFor(name: string): string {
    return path.join(this.coordDir, 'locks', `${safeLockName(name)}.lock`);
  }

  private tabLockPath(targetId: string): string {
    return this.lockPathFor(`tab-${targetId}`);
  }

  private countActiveLeases(): number {
    const dir = path.join(this.coordDir, 'locks');
    if (!fs.existsSync(dir)) return 0;
    let count = 0;
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.startsWith('tab-') || !entry.endsWith('.lock')) continue;
      if (isLeaseActive(path.join(dir, entry))) count += 1;
    }
    return count;
  }

  private getClientForPort(port: number): CdpClient {
    if (this.cachedCdpClient && this.cachedCdpClient.port === port) {
      return this.cachedCdpClient.client;
    }
    const client = new CdpClient(this.policy.cdpHost, port, this.policy.timeoutsMs.cdp);
    this.cachedCdpClient = { port, client };
    return client;
  }

  private async ensureEndpoint(allowAutoLaunch: boolean): Promise<EnsureEndpointResult> {
    if (this.injectedCdpClient) {
      return {
        ok: true,
        client: this.injectedCdpClient,
        port: this.policy.cdpPort || 9222,
        source: 'injected',
      };
    }

    const resolved = await this.endpointResolver(this.profileDir, this.policy);
    if (resolved.ok) {
      return {
        ok: true,
        client: this.getClientForPort(resolved.port),
        port: resolved.port,
        browserVersion: resolved.browserVersion,
        source: resolved.source,
        endpoint: resolved,
      };
    }

    if (resolved.status === 'OFFLINE' && allowAutoLaunch && this.policy.autoLaunch !== false) {
      const launched = await this.launcher({
        policy: this.policy,
        profileDir: this.profileDir,
      });
      if (launched.ok && launched.endpoint) {
        return {
          ok: true,
          client: this.getClientForPort(launched.endpoint.port),
          port: launched.endpoint.port,
          browserVersion: launched.endpoint.browserVersion,
          source: launched.endpoint.source,
          endpoint: launched.endpoint,
          autoLaunched: true,
        };
      }
      return {
        ok: false,
        failure: {
          ok: false,
          status: launched.status === 'BLOCKED' ? 'IDENTITY_MISMATCH' : 'OFFLINE',
          code: launched.code ?? 'CHROME_OFFLINE',
          details: launched.details,
        },
      };
    }

    return { ok: false, failure: resolved };
  }

  private async withSubmitLock<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const lease = await FileLease.acquire(this.lockPathFor('submit'), {
      ttlMs: 30_000,
      waitMs: 60_000,
      pollMs: 100,
      owner: `submit:${process.pid}`,
      signal,
    });
    if (!lease) {
      throw new Error(
        signal?.aborted
          ? 'E_ABORTED: submit cancelled while waiting for submit lock'
          : 'E_SUBMIT_LOCK_TIMEOUT: 等待送出鎖逾時',
      );
    }
    try {
      return await fn();
    } finally {
      lease.release();
    }
  }

  /**
   * Emulate focus and active lifecycle inside the target WITHOUT calling Page.bringToFront,
   * so the OS foreground window and Desktop Gemini's blur-autohide overlay are never disturbed.
   */
  private async prepareSession(session: CdpSessionLike): Promise<void> {
    try {
      await session.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    } catch {
      // ignore in mock or restricted environments
    }
    try {
      await session.send('Page.setWebLifecycleState', { state: 'active' });
    } catch {
      // ignore in mock or restricted environments
    }
  }

  private filterGeminiTabs(targets: CdpTarget[]): CdpTarget[] {
    return targets.filter(
      (t) =>
        t.type === 'page' &&
        isAllowedOrigin(t.url, this.policy.allowedOrigins) &&
        Boolean(t.webSocketDebuggerUrl),
    );
  }

  private findReadOnlyGeminiTarget(targets: CdpTarget[], sessionKey?: string): CdpTarget | undefined {
    const geminiTabs = this.filterGeminiTabs(targets);
    if (sessionKey) {
      const boundId = this.sessionStore.get(sessionKey);
      if (boundId) {
        const bound = geminiTabs.find((t) => t.id === boundId);
        if (bound) return bound;
      }
    }
    return geminiTabs.find((t) => !this.busyTargetIds.has(t.id)) ?? geminiTabs[0];
  }

  private async acquireTabSlot(
    client: CdpClientLike,
    opts: {
      sessionKey?: string;
      allowCreate: boolean;
      targetUrl: string;
      signal?: AbortSignal;
      onProgress?: (info: GeminiProgressInfo) => void;
    },
  ): Promise<AcquireSlotResult> {
    const maxTabs = this.policy.maxTabs ?? 4;
    const waitMs = this.policy.slotWaitMs ?? 180_000;
    const deadline = Date.now() + waitMs;
    const owner = `ask:${process.pid}:${opts.sessionKey ?? 'anon'}`;
    let waitTicks = 0;

    while (true) {
      if (opts.signal?.aborted) {
        return { ok: false, kind: 'ABORTED' };
      }

      const allocLease = await FileLease.acquire(this.lockPathFor('alloc'), {
        ttlMs: 15_000,
        waitMs: Math.min(30_000, Math.max(500, deadline - Date.now())),
        pollMs: 80,
        owner,
        signal: opts.signal,
      });

      if (!allocLease) {
        if (opts.signal?.aborted) return { ok: false, kind: 'ABORTED' };
        return { ok: false, kind: 'ERROR', error: 'E_ALLOC_LOCK_TIMEOUT: 無法取得分頁配置鎖。' };
      }

      let boundBusyId: string | null = null;
      try {
        let targets: CdpTarget[];
        try {
          targets = await client.listTargets(5000);
        } catch (err) {
          return {
            ok: false,
            kind: 'ERROR',
            error: `CHROME_OFFLINE: 無法列出隔離 Chrome 分頁 (${String(err)})`,
          };
        }

        const geminiTabs = this.filterGeminiTabs(targets);
        const liveIds = new Set(geminiTabs.map((t) => t.id));
        this.sessionStore.prune(liveIds);

        // Case A: explicit sessionKey already bound to a live tab -> strictly serialize on it
        if (opts.sessionKey) {
          const boundId = this.sessionStore.get(opts.sessionKey);
          if (boundId) {
            const boundTab = geminiTabs.find((t) => t.id === boundId);
            if (boundTab) {
              if (!this.busyTargetIds.has(boundTab.id)) {
                const lease = FileLease.tryAcquire(this.tabLockPath(boundTab.id), {
                  ttlMs: 60_000,
                  owner,
                });
                if (lease) {
                  this.busyTargetIds.add(boundTab.id);
                  this.sessionStore.touch(opts.sessionKey);
                  return {
                    ok: true,
                    slot: {
                      target: boundTab,
                      lease,
                      openedNewTab: false,
                      reusedSession: true,
                      forceNewChat: false,
                    },
                  };
                }
              }
              boundBusyId = boundTab.id;
            }
          }
        }

        // Case B: not bound to a busy tab -> pick unbound free tab, open background tab, or LRU-evict
        if (!boundBusyId) {
          const bindings = this.sessionStore.snapshot();
          const reservedIds = new Set(Object.values(bindings).map((b) => b.targetId));

          // Priority 1: idle unbound tab
          for (const tab of geminiTabs) {
            if (reservedIds.has(tab.id) || this.busyTargetIds.has(tab.id)) continue;
            const lease = FileLease.tryAcquire(this.tabLockPath(tab.id), { ttlMs: 60_000, owner });
            if (lease) {
              this.busyTargetIds.add(tab.id);
              if (opts.sessionKey) this.sessionStore.bind(opts.sessionKey, tab.id);
              return {
                ok: true,
                slot: {
                  target: tab,
                  lease,
                  openedNewTab: false,
                  reusedSession: false,
                  forceNewChat: false,
                },
              };
            }
          }

          // Priority 2: open a new background tab (if under maxTabs cap)
          if (opts.allowCreate && geminiTabs.length < maxTabs) {
            const authTab = this.findAuthTarget(targets);
            if (geminiTabs.length === 0 && authTab && this.busyTargetIds.size === 0) {
              return { ok: false, kind: 'NEED_HUMAN_AUTH', authTab };
            }
            const created = await client.newTab(opts.targetUrl, this.policy.allowedOrigins, 8000, {
              newWindow: this.policy.openTabsInNewWindow === true,
            });
            if (!created.webSocketDebuggerUrl) {
              return { ok: false, kind: 'ERROR', error: 'E_NO_CDP_WEBSOCKET_URL' };
            }
            const lease = FileLease.tryAcquire(this.tabLockPath(created.id), {
              ttlMs: 60_000,
              owner,
            });
            if (lease) {
              this.busyTargetIds.add(created.id);
              if (opts.sessionKey) this.sessionStore.bind(opts.sessionKey, created.id);
              return {
                ok: true,
                slot: {
                  target: created,
                  lease,
                  openedNewTab: true,
                  reusedSession: false,
                  forceNewChat: false,
                },
              };
            }
          }

          // Priority 3: LRU eviction of an idle bound tab (forces fresh /app so sessions never bleed)
          const lruEntries = Object.entries(bindings).sort((a, b) => a[1].updatedAt - b[1].updatedAt);
          for (const [, binding] of lruEntries) {
            const tab = geminiTabs.find((t) => t.id === binding.targetId);
            if (!tab || this.busyTargetIds.has(tab.id)) continue;
            const lease = FileLease.tryAcquire(this.tabLockPath(tab.id), { ttlMs: 60_000, owner });
            if (lease) {
              this.busyTargetIds.add(tab.id);
              this.sessionStore.unbindTarget(tab.id);
              if (opts.sessionKey) this.sessionStore.bind(opts.sessionKey, tab.id);
              return {
                ok: true,
                slot: {
                  target: tab,
                  lease,
                  openedNewTab: false,
                  reusedSession: false,
                  forceNewChat: true,
                },
              };
            }
          }

          // If not allowed to create and no tabs exist at all
          if (!opts.allowCreate && geminiTabs.length === 0) {
            return {
              ok: false,
              kind: 'ERROR',
              error: 'NO_GEMINI_TAB: 找不到已開啟的 gemini.google.com 分頁。',
            };
          }
        }
      } finally {
        allocLease.release();
      }

      if (Date.now() >= deadline) {
        return {
          ok: false,
          kind: 'ERROR',
          error: boundBusyId
            ? `E_SLOT_TIMEOUT: sessionKey "${opts.sessionKey}" 綁定分頁忙碌中，等待逾時。`
            : 'E_SLOT_TIMEOUT: 所有 Gemini 分頁槽位忙碌中，等待逾時。',
        };
      }

      waitTicks += 1;
      opts.onProgress?.({
        progress: waitTicks,
        message: boundBusyId
          ? `等待分頁槽位釋放（sessionKey=${opts.sessionKey}）...`
          : '等待空閒 Gemini 分頁槽位...',
      });
      await sleep(300, opts.signal);
    }
  }

  private async waitForFreshGeminiReady(
    session: CdpSessionLike,
    timeoutMs = 10_000,
    signal?: AbortSignal,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (signal?.aborted) return;
      await sleep(400, signal);
      if (signal?.aborted) return;
      const ready = await session.evaluate<boolean>(
        `(() => {
          const onFreshHome = /^(?:\\/u\\/\\d+)?\\/app\\/?$/.test(location.pathname);
          const pSels = ${JSON.stringify(this.selectors.promptInput)};
          const rSels = ${JSON.stringify(this.selectors.responseContainer)};
          const hasPrompt = pSels.some((s) => Boolean(document.querySelector(s)));
          const hasOldResponses = rSels.some((s) => document.querySelectorAll(s).length > 0);
          return onFreshHome && hasPrompt && !hasOldResponses;
        })()`,
        { signal },
      );
      if (ready) break;
    }
  }

  private findAuthTarget(targets: CdpTarget[]): CdpTarget | undefined {
    return targets.find(
      (t) => t.type === 'page' && isAuthChallengeUrl(t.url, this.policy.authChallengeHosts),
    );
  }

  private async inspectPageAuth(session: CdpSessionLike, signal?: AbortSignal): Promise<PageAuthCheck> {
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
      { signal },
    );
  }

  private async waitForPageAuthReady(
    session: CdpSessionLike,
    maxWaitMs: number,
    signal?: AbortSignal,
  ): Promise<PageAuthCheck> {
    let auth = await this.inspectPageAuth(session, signal);
    if (
      this.injectedCdpClient ||
      isAllowedOrigin(auth.url, this.policy.allowedOrigins) ||
      isAuthChallengeUrl(auth.url, this.policy.authChallengeHosts) ||
      auth.hasAuthIndicator ||
      auth.hasCaptcha
    ) {
      return auth;
    }
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline && !signal?.aborted) {
      await sleep(350, signal);
      if (signal?.aborted) break;
      auth = await this.inspectPageAuth(session, signal);
      if (
        isAllowedOrigin(auth.url, this.policy.allowedOrigins) ||
        isAuthChallengeUrl(auth.url, this.policy.authChallengeHosts) ||
        auth.hasAuthIndicator ||
        auth.hasCaptcha
      ) {
        break;
      }
    }
    return auth;
  }

  async checkHealth(opts: { autoLaunch?: boolean } = {}): Promise<GeminiHealthResult> {
    const hourlyRemaining = this.rateLimiter.remaining(this.policy.limits.max_hourly_dispatches);
    const desktop = this.desktopInspector(this.profileDir);
    const desktopSummary = {
      installed: desktop.installed,
      running: desktop.running,
      isolatedFromWorker: !desktop.sharesProfileWithWorker,
    };

    if (!isLoopbackHost(this.policy.cdpHost)) {
      return {
        ok: false,
        status: 'NOT_ISOLATED',
        profileDir: this.profileDir,
        endpointVerified: false,
        desktopGemini: desktopSummary,
        hourlyRemaining,
        details: 'E_NON_LOOPBACK_CDP: CDP host must be loopback',
      };
    }

    if (!isIsolatedProfilePath(this.profileDir, this.policy.isolatedProfileDirName)) {
      return {
        ok: false,
        status: 'NOT_ISOLATED',
        profileDir: this.profileDir,
        endpointVerified: false,
        desktopGemini: desktopSummary,
        hourlyRemaining,
        details: 'E_SHARED_CHROME_PROFILE: profile path is not an isolated worker profile',
      };
    }

    const ep = await this.ensureEndpoint(Boolean(opts.autoLaunch));
    if (!ep.ok) {
      const f = ep.failure;
      const status: GeminiHealthResult['status'] =
        f.status === 'OFFLINE' ? 'CHROME_OFFLINE' : 'IDENTITY_MISMATCH';
      return {
        ok: false,
        status,
        profileDir: this.profileDir,
        cdpPort: f.port,
        endpointVerified: false,
        desktopGemini: desktopSummary,
        hourlyRemaining,
        details:
          f.status === 'OFFLINE'
            ? `${f.details}。請執行 node src/cli.ts launch（或 scripts/start-worker-chrome.ps1）啟動隔離 Chrome。`
            : `${f.code}: ${f.details}`,
      };
    }

    const markerCheck = verifySessionMarker(this.profileDir, this.policy);
    if (!markerCheck.ok && ep.source !== 'DevToolsActivePort') {
      return {
        ok: false,
        status: 'NOT_ISOLATED',
        profileDir: this.profileDir,
        cdpPort: ep.port,
        endpointVerified: false,
        desktopGemini: desktopSummary,
        hourlyRemaining,
        details: markerCheck.reason ?? 'E_SHARED_CHROME_PROFILE',
      };
    }

    let browserVersion: string;
    let targets: CdpTarget[];
    try {
      const ver = await ep.client.getVersion(5000);
      browserVersion = ver.Browser;
      targets = await ep.client.listTargets(5000);
    } catch (err) {
      return {
        ok: false,
        status: 'CHROME_OFFLINE',
        profileDir: this.profileDir,
        cdpPort: ep.port,
        endpointVerified: false,
        desktopGemini: desktopSummary,
        hourlyRemaining,
        details: `無法連線至 127.0.0.1:${ep.port} (${String(err)})。請執行 node src/cli.ts launch。`,
      };
    }

    const geminiTabs = this.filterGeminiTabs(targets);
    const activeLeases = this.countActiveLeases();
    const authTab = this.findAuthTarget(targets);
    const geminiTab = this.findReadOnlyGeminiTarget(targets);

    if (!geminiTab && authTab) {
      return {
        ok: false,
        status: 'NEED_HUMAN_AUTH',
        url: authTab.url,
        browserVersion,
        profileDir: this.profileDir,
        cdpPort: ep.port,
        endpointVerified: true,
        endpointSource: ep.source,
        openGeminiTabs: geminiTabs.length,
        activeLeases,
        desktopGemini: desktopSummary,
        hourlyRemaining,
        details:
          '偵測到 Google 登入或同意畫面，請在隔離 Chrome 視窗手動完成登入。若在新設備／新網段遇到「這個瀏覽器或應用程式可能不安全」，請先關閉所有隔離 Chrome 視窗，改執行 node src/cli.ts login（純原生無除錯埠 Chrome）完成首次登入並關閉後，再執行 launch。',
      };
    }

    if (!geminiTab || !geminiTab.webSocketDebuggerUrl) {
      return {
        ok: false,
        status: 'NO_GEMINI_TAB',
        browserVersion,
        profileDir: this.profileDir,
        cdpPort: ep.port,
        endpointVerified: true,
        endpointSource: ep.source,
        openGeminiTabs: 0,
        activeLeases,
        desktopGemini: desktopSummary,
        hourlyRemaining,
        details: '隔離 Chrome 已連線並通過身分驗證，但尚未開啟 https://gemini.google.com/app 分頁。',
      };
    }

    const session = await ep.client.connectTarget(
      geminiTab.webSocketDebuggerUrl,
      this.policy.allowedOrigins,
      this.policy.timeoutsMs.cdp,
    );
    try {
      const auth = await this.waitForPageAuthReady(session, 8_000);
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
          cdpPort: ep.port,
          endpointVerified: true,
          endpointSource: ep.source,
          openGeminiTabs: geminiTabs.length,
          activeLeases,
          desktopGemini: desktopSummary,
          hourlyRemaining,
          details: auth.hasCaptcha
            ? '偵測到驗證碼或人機驗證，請在隔離 Chrome 視窗手動完成。'
            : '偵測到尚未登入 Gemini，請在隔離 Chrome 視窗手動完成 Google 登入。若遇到「這個瀏覽器或應用程式可能不安全」，請關閉隔離 Chrome 後改執行 node src/cli.ts login 完成首次登入並關閉，再重新 launch。',
        };
      }
      if (!isAllowedOrigin(auth.url, this.policy.allowedOrigins)) {
        return {
          ok: false,
          status: 'NO_GEMINI_TAB',
          url: auth.url,
          browserVersion,
          profileDir: this.profileDir,
          cdpPort: ep.port,
          endpointVerified: true,
          endpointSource: ep.source,
          openGeminiTabs: geminiTabs.length,
          activeLeases,
          desktopGemini: desktopSummary,
          hourlyRemaining,
          details: `隔離 Chrome 分頁尚未完成導向 Gemini（目前 URL：${auth.url}）。請稍候再重試 health。`,
        };
      }
      return {
        ok: true,
        status: 'READY',
        url: auth.url,
        browserVersion,
        profileDir: this.profileDir,
        cdpPort: ep.port,
        endpointVerified: true,
        endpointSource: ep.source,
        openGeminiTabs: geminiTabs.length,
        activeLeases,
        desktopGemini: desktopSummary,
        hourlyRemaining,
        details: '隔離 Chrome（端點 GUID 已驗證、與桌面版 Gemini 隔離）與 Gemini 網頁分頁已就緒。',
      };
    } finally {
      await session.close();
    }
  }

  async doctor(): Promise<GeminiDoctorResult> {
    const policyOk = check_worker_policy(this.policy.limits).ok;
    const profileIsolated = isIsolatedProfilePath(this.profileDir, this.policy.isolatedProfileDirName);
    const desktopGemini = this.desktopInspector(this.profileDir);
    const endpoint = this.injectedCdpClient
      ? ({ ok: true as const, source: 'injected' as const, port: this.policy.cdpPort || 9222 })
      : await this.endpointResolver(this.profileDir, this.policy);
    const health = await this.checkHealth({ autoLaunch: false });
    const usedLastHour = this.rateLimiter.countRecent();
    const maxHourly = this.policy.limits.max_hourly_dispatches;

    return {
      ok: policyOk && profileIsolated && !desktopGemini.sharesProfileWithWorker && health.ok,
      policyOk,
      profileIsolated,
      profileDir: this.profileDir,
      chromePath: resolveChromePath(this.policy.chromePath),
      endpoint,
      desktopGemini,
      coordination: {
        dir: this.coordDir,
        activeLeases: this.countActiveLeases(),
        sessionBindings: Object.keys(this.sessionStore.snapshot()).length,
      },
      rateLimit: {
        usedLastHour,
        remaining: Math.max(0, maxHourly - usedLastHour),
        maxHourly,
      },
      health,
    };
  }

  async probeSelectors(): Promise<GeminiProbeResult> {
    if (!isIsolatedProfilePath(this.profileDir, this.policy.isolatedProfileDirName)) {
      return { ok: false, status: 'NOT_ISOLATED', details: 'E_SHARED_CHROME_PROFILE' };
    }

    const ep = await this.ensureEndpoint(false);
    if (!ep.ok) {
      return {
        ok: false,
        status: ep.failure.status === 'OFFLINE' ? 'CHROME_OFFLINE' : 'IDENTITY_MISMATCH',
        details: `${ep.failure.code}: ${ep.failure.details}`,
      };
    }

    let targets: CdpTarget[];
    try {
      targets = await ep.client.listTargets(5000);
    } catch (err) {
      return { ok: false, status: 'CHROME_OFFLINE', details: String(err) };
    }

    const geminiTab = this.findReadOnlyGeminiTarget(targets);
    if (!geminiTab || !geminiTab.webSocketDebuggerUrl) {
      return { ok: false, status: 'NO_GEMINI_TAB', details: '找不到 gemini.google.com 分頁。' };
    }

    const session = await ep.client.connectTarget(
      geminiTab.webSocketDebuggerUrl,
      this.policy.allowedOrigins,
      this.policy.timeoutsMs.cdp,
    );
    try {
      if (!this.injectedCdpClient) {
        await this.waitForPageAuthReady(session, 8_000);
      }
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
        surfaceButton: this.selectors.surfaceButton ?? ["button[role='tab']", 'button.gem-segmented-button-action'],
        modelPickerButton: this.selectors.modelPickerButton ?? ["button[data-test-id='bard-mode-menu-button']"],
        toolsMenuButton: this.selectors.toolsMenuButton ?? [
          "button[aria-label*='開啟輸入選單']",
          "button[aria-label*='Open input menu' i]",
          "button[aria-label*='選取工具和上傳']",
          "button[aria-label*='上傳與工具']",
        ],
        mode_deep_research: this.selectors.modeButtons.deep_research,
        mode_image: this.selectors.modeButtons.image,
        mode_canvas: this.selectors.modeButtons.canvas ?? ["button[aria-label*='Canvas' i]"],
        researchPlanConfirmButton: this.selectors.researchPlanConfirmButton,
        imageOverflowButton: this.selectors.imageOverflowButton ?? [
          "button[data-test-id='image-overflow-menu-button']",
          "button[data-testid='image-overflow-menu-button']",
        ],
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
        // Keep single Runtime.evaluate CDP WebSocket payload safely below ~4 MiB frame limit
        const maxCdpImageBytes = Math.min(maxImageBytes, 2_200_000);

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
              const qText = serializeNodeToMarkdown(queries[i]);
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
        const unresolvedImageUrls = [];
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
                    if (blob.type.startsWith('image/') && totalImgBytes + blob.size <= maxCdpImageBytes) {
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

                // Fallback for revoked blob: URLs or oversized PNGs exceeding CDP WebSocket frame limits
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
                      if (totalImgBytes + est > maxCdpImageBytes) {
                        dataUrl = canvas.toDataURL('image/jpeg', 0.92);
                        mime = 'image/jpeg';
                        comma = dataUrl.indexOf(',');
                        b64 = comma > 0 ? dataUrl.slice(comma + 1) : '';
                        est = Math.floor(b64.length * 0.75);
                        if (totalImgBytes + est > maxCdpImageBytes) {
                          dataUrl = canvas.toDataURL('image/jpeg', 0.85);
                          comma = dataUrl.indexOf(',');
                          b64 = comma > 0 ? dataUrl.slice(comma + 1) : '';
                        }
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
                if (totalImgBytes + estBytes <= maxCdpImageBytes) {
                  totalImgBytes += estBytes;
                  images.push(extracted);
                }
              } else if (src.startsWith('https://')) {
                unresolvedImageUrls.push(src);
              }
            } catch {
              if (src.startsWith('https://')) {
                unresolvedImageUrls.push(src);
              }
            }
          }
        }

        const latestResp = targetResponses[targetResponses.length - 1];
        const imgOverflowSels = ${JSON.stringify(
          this.selectors.imageOverflowButton ?? [
            "button[data-test-id='image-overflow-menu-button']",
            "button[data-testid='image-overflow-menu-button']",
          ],
        )};
        const hasImageOverflowMenu = Boolean(
          targetResponses.some((c) => imgOverflowSels.some((s) => Boolean(c.querySelector(s)))),
        );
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
          unresolvedImageUrls,
          hasImageOverflowMenu,
          hasExportArtifact,
        };
      })()`,
      { awaitPromise: true, timeoutMs: 30_000 },
    );

    // Fallback for CORS-protected cross-origin images (e.g. https://lh3.google.com/gg/...)
    // where in-page fetch() and canvas.toDataURL() both fail: stream original bytes straight
    // from Chrome's own authenticated network stack via CDP Network.loadNetworkResource + IO.read
    // (zero cookie export, strict allowedImageHostSuffixes check, bounded by max_output_bytes).
    if (Array.isArray(raw.unresolvedImageUrls) && raw.unresolvedImageUrls.length > 0) {
      const cdpImages = await this.fetchImagesViaCdp(session, raw.unresolvedImageUrls, maxBytes);
      if (cdpImages.length > 0) {
        raw.images = [...raw.images, ...cdpImages];
      }
    }

    return raw;
  }

  private detectImageMime(bytes: Uint8Array, headerContentType?: string): string {
    const ct = (headerContentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (ct.startsWith('image/')) return ct;
    if (bytes.byteLength >= 4) {
      if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
        return 'image/png';
      }
      if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
        return 'image/jpeg';
      }
      if (
        bytes.byteLength >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      ) {
        return 'image/webp';
      }
      if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
        return 'image/gif';
      }
    }
    return 'image/png';
  }

  private async fetchImagesViaCdp(
    session: CdpSessionLike,
    urls: string[],
    maxTotalBytes: number,
  ): Promise<ExtractedImage[]> {
    const allowedUrls = urls.filter((u) =>
      isAllowedImageUrl(u, this.policy.allowedImageHostSuffixes),
    );
    if (allowedUrls.length === 0) return [];

    let frameId: string | undefined;
    try {
      await session.send('Page.enable', {}, 5_000);
      await session.send('Network.enable', {}, 5_000);
      const tree = await session.send<{ frameTree?: { frame?: { id?: string } } }>(
        'Page.getResourceTree',
        {},
        5_000,
      );
      frameId = tree.frameTree?.frame?.id;
    } catch {
      return [];
    }
    if (!frameId) return [];

    const fetched: ExtractedImage[] = [];
    let accumulated = 0;

    for (const url of allowedUrls) {
      if (accumulated >= maxTotalBytes) break;
      let handle: string | undefined;
      try {
        const res = await session.send<{
          resource?: {
            success?: boolean;
            httpStatusCode?: number;
            stream?: string;
            headers?: Record<string, string>;
          };
        }>(
          'Network.loadNetworkResource',
          {
            frameId,
            url,
            options: { disableCache: false, includeCredentials: true },
          },
          20_000,
        );
        const r = res.resource;
        if (!r?.success || !r.stream) continue;
        handle = r.stream;

        const chunks: Buffer[] = [];
        let bytesRead = 0;
        let oversized = false;
        while (true) {
          const part = await session.send<{
            data?: string;
            base64Encoded?: boolean;
            eof?: boolean;
          }>('IO.read', { handle, size: 262_144 }, 15_000);
          if (part.data) {
            const buf = part.base64Encoded
              ? Buffer.from(part.data, 'base64')
              : Buffer.from(part.data, 'utf8');
            bytesRead += buf.byteLength;
            if (accumulated + bytesRead > maxTotalBytes) {
              oversized = true;
              break;
            }
            chunks.push(buf);
          }
          if (part.eof) break;
        }
        if (oversized || bytesRead === 0) continue;

        const full = Buffer.concat(chunks);
        const headers = r.headers ?? {};
        const ctKey = Object.keys(headers).find((k) => k.toLowerCase() === 'content-type');
        const mime = this.detectImageMime(full, ctKey ? headers[ctKey] : undefined);
        accumulated += full.byteLength;
        fetched.push({
          src: url,
          mime,
          base64: full.toString('base64'),
        });
      } catch {
        // skip individual failed image without aborting the response
      } finally {
        if (handle) {
          try {
            await session.send('IO.close', { handle }, 5_000);
          } catch {
            // ignore close error
          }
        }
      }
    }

    return fetched;
  }

  /**
   * Tier-3 fallback when in-page fetch/canvas and CDP Network.loadNetworkResource
   * both returned 0 images, yet the generated image's "..." overflow button
   * (`image-overflow-menu-button`) proves an image exists on screen.
   * Downloads full-resolution image(s) via Chrome's native menu into a temporary
   * staging folder and converts them into ImagePayload[] so they still pass
   * A-Lang output_guard and standard artifact naming.
   */
  private async downloadImagesViaOverflowMenu(
    session: CdpSessionLike,
    outDir: string,
    warnings: string[],
  ): Promise<ImagePayload[]> {
    const resolvedOutDir = path.resolve(outDir);
    fs.mkdirSync(resolvedOutDir, { recursive: true });
    const stagingDir = fs.mkdtempSync(path.join(resolvedOutDir, '.gemcast-img-dl-'));
    const respSels = JSON.stringify(this.selectors.responseContainer);
    const overflowSels = JSON.stringify(
      this.selectors.imageOverflowButton ?? [
        "button[data-test-id='image-overflow-menu-button']",
        "button[data-testid='image-overflow-menu-button']",
      ],
    );
    const payloads: ImagePayload[] = [];
    let accumulated = 0;
    const maxBytes = this.policy.limits.max_output_bytes;

    try {
      await session.send('Page.setDownloadBehavior', {
        behavior: 'allow',
        downloadPath: stagingDir,
      });

      const buttonCount = await session.evaluate<number>(
        `(() => {
          const respSels = ${respSels};
          const overflowSels = ${overflowSels};
          let resp = null;
          for (const s of respSels) {
            const list = Array.from(document.querySelectorAll(s));
            if (list.length > 0) { resp = list[list.length - 1]; break; }
          }
          if (!resp) return 0;
          for (const s of overflowSels) {
            const btns = resp.querySelectorAll(s);
            if (btns.length > 0) return btns.length;
          }
          return 0;
        })()`,
      );

      for (let idx = 0; idx < Math.min(buttonCount, 4); idx += 1) {
        if (accumulated >= maxBytes) break;
        const beforeFiles = new Set(fs.readdirSync(stagingDir));

        const opened = await session.evaluate<boolean>(
          `(() => {
            const respSels = ${respSels};
            const overflowSels = ${overflowSels};
            let resp = null;
            for (const s of respSels) {
              const list = Array.from(document.querySelectorAll(s));
              if (list.length > 0) { resp = list[list.length - 1]; break; }
            }
            if (!resp) return false;
            for (const s of overflowSels) {
              const btns = Array.from(resp.querySelectorAll(s));
              if (btns[${idx}]) {
                btns[${idx}].click();
                return true;
              }
            }
            return false;
          })()`,
        );
        if (!opened) continue;

        await sleep(400);
        const clickedDownload = await session.evaluate<boolean>(
          `(() => {
            const items = Array.from(document.querySelectorAll('[role="menu"] [role="menuitem"], [role="menuitem"], .cdk-overlay-container [role="menuitem"]'));
            const dl = items.find((el) => {
              const t = (el.innerText || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().toLowerCase();
              return t === '下載' || t === 'download' || t.includes('下載') || t.includes('download');
            });
            if (!dl) return false;
            dl.click();
            return true;
          })()`,
        );
        if (!clickedDownload) {
          await this.pressEscape(session);
          continue;
        }

        const deadline = Date.now() + 12_000;
        while (Date.now() < deadline) {
          await sleep(350);
          const candidates = fs
            .readdirSync(stagingDir)
            .filter(
              (f) =>
                !beforeFiles.has(f) &&
                !f.endsWith('.crdownload') &&
                !f.endsWith('.tmp') &&
                !f.endsWith('.part'),
            );
          if (candidates.length === 0) continue;

          for (const fileName of candidates) {
            const fullPath = path.join(stagingDir, fileName);
            const buf = fs.readFileSync(fullPath);
            if (buf.byteLength === 0) continue;
            if (accumulated + buf.byteLength > maxBytes) {
              warnings.push(`SKIPPED_OVERSIZED_IMAGE_DOWNLOAD:${fileName}`);
              continue;
            }
            const mime = this.detectImageMime(buf);
            accumulated += buf.byteLength;
            payloads.push({ ext: mimeToExt(mime), bytes: buf });
          }
          break;
        }
      }

      if (payloads.length > 0) {
        warnings.push('IMAGE_FALLBACK_OVERFLOW_MENU');
      }
      return payloads;
    } catch (err) {
      warnings.push(`IMAGE_OVERFLOW_DOWNLOAD_FAILED:${String(err).slice(0, 80)}`);
      return [];
    } finally {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // ignore transient Windows handle
      }
    }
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

      const respSels = JSON.stringify(this.selectors.responseContainer);
      const expanded = await session.evaluate<boolean>(
        `(() => {
          const respSels = ${respSels};
          let resp = null;
          for (const s of respSels) {
            const list = Array.from(document.querySelectorAll(s));
            if (list.length > 0) { resp = list[list.length - 1]; break; }
          }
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
          const respSels = ${respSels};
          let resp = null;
          for (const s of respSels) {
            const list = Array.from(document.querySelectorAll(s));
            if (list.length > 0) { resp = list[list.length - 1]; break; }
          }
          const scopes = [
            resp,
            document.querySelector('.cdk-overlay-container'),
            document.querySelector('[role="menu"]'),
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
    const surfaceSels = this.selectors.surfaceButton ?? [
      "button[role='tab']",
      'button.gem-segmented-button-action',
    ];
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
      fast: ['hydrogen', 'helium', '氦', 'fast', 'flash', '快速', '全天候'],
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

    // Fallback: open tools menu ("開啟輸入選單" / "上傳與工具" / "Tools") and search inside (+ "更多工具" submenu)
    const toolsSels = this.selectors.toolsMenuButton ?? [
      "button[aria-label*='開啟輸入選單']",
      "button[aria-label*='Open input menu' i]",
      "button[aria-label*='選取工具和上傳']",
      "button[aria-label*='選取工具']",
      "button[aria-label*='上傳與工具']",
      "button[aria-label='工具']",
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

    const findAndClickModeItem = () =>
      session.evaluate<'CLICKED' | 'ALREADY_ON' | 'NOT_FOUND'>(
        `(() => {
          const hints = ${JSON.stringify(textHints)};
          const items = Array.from(document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"]'));
          for (const item of items) {
            const txt = (item.innerText || item.getAttribute('aria-label') || '').toLowerCase();
            if (!hints.some((h) => txt.includes(h))) continue;
            if (item.getAttribute('aria-checked') === 'true') {
              return 'ALREADY_ON';
            }
            item.click();
            return 'CLICKED';
          }
          return 'NOT_FOUND';
        })()`,
      );

    const topHit = await findAndClickModeItem();
    if (topHit === 'CLICKED') {
      await sleep(350);
      return;
    }
    if (topHit === 'ALREADY_ON') {
      await this.pressEscape(session);
      await sleep(150);
      return;
    }

    // New Base-UI composer groups tools (Canvas / Deep Research / ...) under a "更多工具 / More tools" submenu
    const subRect = await session.evaluate<{ x: number; y: number } | null>(
      `(() => {
        const el = Array.from(document.querySelectorAll('[role="menuitem"], button')).find((e) => {
          const t = (e.innerText || '').toLowerCase();
          return t.includes('更多工具') || t.includes('more tools');
        });
        if (!el) return null;
        const r = el.getBoundingClientRect();
        el.click();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`,
    );
    if (subRect) {
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: subRect.x,
        y: subRect.y,
      });
      await sleep(400);
      const subHit = await findAndClickModeItem();
      if (subHit === 'CLICKED') {
        await sleep(350);
        return;
      }
      if (subHit === 'ALREADY_ON') {
        await this.pressEscape(session);
        await sleep(150);
        await this.pressEscape(session);
        await sleep(150);
        return;
      }
      await this.pressEscape(session);
      await sleep(150);
    }

    await this.pressEscape(session);
    warnings.push(`MODE_TOGGLE_NOT_FOUND:${mode}`);
  }

  private buildLongPollExpression(beforeCount: number, maxWaitMs: number, quietMs: number): string {
    return `(async () => {
      const authSels = ${JSON.stringify(this.selectors.authIndicators)};
      const captchaSels = ${JSON.stringify(this.selectors.captchaIndicators)};
      const stopSels = ${JSON.stringify(this.selectors.stopButton)};
      const respSels = ${JSON.stringify(this.selectors.responseContainer)};
      const confirmSels = ${JSON.stringify(this.selectors.researchPlanConfirmButton)};
      const imgOverflowSels = ${JSON.stringify(
        this.selectors.imageOverflowButton ?? [
          "button[data-test-id='image-overflow-menu-button']",
          "button[data-testid='image-overflow-menu-button']",
        ],
      )};
      const before = ${JSON.stringify(beforeCount)};
      const maxWait = ${JSON.stringify(maxWaitMs)};
      const quietMs = ${JSON.stringify(quietMs)};

      function snapshot() {
        const hasAuthIndicator = authSels.some((s) => Boolean(document.querySelector(s)));
        const hasCaptcha = captchaSels.some((s) => Boolean(document.querySelector(s)));
        const hasResearchConfirm = confirmSels.some((s) => Boolean(document.querySelector(s)));

        let nodes = [];
        for (const s of respSels) {
          const found = Array.from(document.querySelectorAll(s));
          if (found.length > 0) { nodes = found; break; }
        }
        const latest = nodes.length > 0 ? nodes[nodes.length - 1] : null;
        const isGenerating =
          stopSels.some((s) => Boolean(document.querySelector(s))) ||
          Boolean(latest && latest.getAttribute('data-turn-status') === 'streaming') ||
          Boolean(latest && latest.querySelector("[data-testid='chat-turn-thinking']"));
        const latestTextLen = latest ? (latest.innerText || latest.textContent || '').trim().length : 0;
        const imgEls = latest ? Array.from(latest.querySelectorAll('img')) : [];
        const latestImageCount = imgEls.length;
        const imagesPending = imgEls.filter((img) => Boolean(img.currentSrc || img.src) && !img.complete).length;
        const hasImageOverflowButton = Boolean(
          latest && imgOverflowSels.some((s) => Boolean(latest.querySelector(s))),
        );
        return {
          url: location.href,
          hasAuthIndicator,
          hasCaptcha,
          responseCount: nodes.length,
          isGenerating,
          hasResearchConfirm,
          latestTextLen,
          latestImageCount,
          imagesPending,
          hasImageOverflowButton,
        };
      }

      const first = snapshot();
      if (first.hasAuthIndicator || first.hasCaptcha || first.hasResearchConfirm) {
        return { ...first, settled: false };
      }

      return await new Promise((resolve) => {
        let settledTimer = null;
        let maxTimer = null;
        let done = false;
        let lastSignature = first.responseCount + ':' + first.latestTextLen + ':' + first.latestImageCount + ':' + first.imagesPending + ':' + first.hasImageOverflowButton + ':' + first.isGenerating;

        function finish(state, settled) {
          if (done) return;
          done = true;
          if (settledTimer) clearTimeout(settledTimer);
          if (maxTimer) clearTimeout(maxTimer);
          try { observer.disconnect(); } catch {}
          document.removeEventListener('load', onActivity, true);
          resolve({ ...state, settled });
        }

        function evaluateNow() {
          if (done) return;
          const st = snapshot();
          if (st.hasAuthIndicator || st.hasCaptcha || st.hasResearchConfirm) {
            finish(st, false);
            return;
          }
          const sig = st.responseCount + ':' + st.latestTextLen + ':' + st.latestImageCount + ':' + st.imagesPending + ':' + st.hasImageOverflowButton + ':' + st.isGenerating;
          if (sig !== lastSignature) {
            lastSignature = sig;
            if (settledTimer) {
              clearTimeout(settledTimer);
              settledTimer = null;
            }
          }
          const hasContent = st.latestTextLen > 0 || st.latestImageCount > 0 || st.hasImageOverflowButton;
          const hasNewResponse =
            st.responseCount > before ||
            (before === 0 && hasContent);
          const readyToSettle =
            hasNewResponse &&
            !st.isGenerating &&
            st.imagesPending === 0 &&
            hasContent;
          if (readyToSettle) {
            if (!settledTimer) {
              settledTimer = setTimeout(() => {
                const recheck = snapshot();
                const stillHasContent = recheck.latestTextLen > 0 || recheck.latestImageCount > 0 || recheck.hasImageOverflowButton;
                const stillNew =
                  recheck.responseCount > before ||
                  (before === 0 && stillHasContent);
                if (
                  stillNew &&
                  !recheck.isGenerating &&
                  recheck.imagesPending === 0 &&
                  stillHasContent
                ) {
                  finish(recheck, true);
                } else {
                  settledTimer = null;
                  evaluateNow();
                }
              }, quietMs);
            }
          } else if (settledTimer) {
            clearTimeout(settledTimer);
            settledTimer = null;
          }
        }

        function onActivity() {
          evaluateNow();
        }

        const observer = new MutationObserver(onActivity);
        try {
          observer.observe(document.body || document.documentElement, {
            childList: true,
            characterData: true,
            subtree: true,
          });
        } catch {}
        document.addEventListener('load', onActivity, true);
        maxTimer = setTimeout(() => finish(snapshot(), false), maxWait);
        evaluateNow();
      });
    })()`;
  }

  private async bestEffortStopGeneration(session: CdpSessionLike): Promise<void> {
    try {
      await session.evaluate(
        `(() => {
          const sels = ${JSON.stringify(this.selectors.stopButton)};
          for (const s of sels) {
            const el = document.querySelector(s);
            if (el) { el.click(); return true; }
          }
          return false;
        })()`,
        { timeoutMs: 2_000 },
      );
    } catch {
      // best effort only
    }
  }

  private async reconnectTargetSession(
    targetId: string,
    oldSession: CdpSessionLike,
    signal?: AbortSignal,
  ): Promise<{ ok: true; session: CdpSessionLike } | { ok: false; error: string }> {
    const backoffs = [500, 1500, 3000];
    try {
      await oldSession.close();
    } catch {
      // ignore
    }

    for (let attempt = 0; attempt < backoffs.length; attempt += 1) {
      if (signal?.aborted) {
        return { ok: false, error: 'E_ABORTED: 任務已由呼叫端取消。' };
      }
      await sleep(backoffs[attempt], signal);
      if (signal?.aborted) {
        return { ok: false, error: 'E_ABORTED: 任務已由呼叫端取消。' };
      }

      const ep = await this.ensureEndpoint(false);
      if (!ep.ok) {
        if (ep.failure.status !== 'OFFLINE') {
          return { ok: false, error: `${ep.failure.code}: ${ep.failure.details}` };
        }
        continue;
      }

      try {
        const targets = await ep.client.listTargets(5000);
        const found = targets.find((t) => t.id === targetId && Boolean(t.webSocketDebuggerUrl));
        if (!found || !found.webSocketDebuggerUrl) {
          return {
            ok: false,
            error: 'E_TARGET_LOST: Gemini 分頁在生成期間被關閉或崩潰（為避免重複送出，未自動重送）。',
          };
        }
        const nextSession = await ep.client.connectTarget(
          found.webSocketDebuggerUrl,
          this.policy.allowedOrigins,
          this.policy.timeoutsMs.cdp,
        );
        await this.prepareSession(nextSession);
        return { ok: true, session: nextSession };
      } catch {
        // retry next backoff
      }
    }

    return {
      ok: false,
      error: 'E_CDP_RECONNECT_FAILED: 輪詢期間 CDP WebSocket 斷線且重連 3 次失敗（為避免重複送出，未自動重送）。',
    };
  }

  async ask(req: GeminiAskRequest): Promise<GeminiAskResult> {
    const mode: GeminiMode = req.mode ?? 'chat';
    const prompt = typeof req.prompt === 'string' ? req.prompt : '';
    const workspacePath = resolveImplicitWorkspacePath(req.workspacePath, this.policy);
    const outDir = req.outDir
      ? path.resolve(req.outDir)
      : resolveSafeDefaultOutDir(this.policy);
    const attachPaths = Array.isArray(req.attachPaths) ? req.attachPaths : [];
    const signal = req.signal;
    const onProgress = req.onProgress;

    let ctx: WorkerLifecycleContext = create_worker_lifecycle();

    if (signal?.aborted) {
      return { status: 'ERROR', lifecycle: ctx.state, error: 'E_ABORTED: 任務已由呼叫端取消。' };
    }

    const attachInfo = inspectAttachments(attachPaths, this.policy);
    if (!attachInfo.ok && !attachInfo.hasConfidential) {
      return {
        status: 'BLOCKED',
        lifecycle: ctx.state,
        error: attachInfo.error ?? 'E_ATTACHMENT_INVALID',
      };
    }

    const profilePathIsolated = isIsolatedProfilePath(
      this.profileDir,
      this.policy.isolatedProfileDirName,
    );
    const markerCheck = verifySessionMarker(this.profileDir, this.policy);
    const localProfileOk = this.injectedCdpClient
      ? markerCheck.ok
      : profilePathIsolated && (markerCheck.ok || this.policy.autoLaunch !== false);
    const confidentialWorkspace =
      isConfidentialPath(workspacePath, this.policy) ||
      isConfidentialPath(outDir, this.policy) ||
      attachInfo.hasConfidential;

    const targetUrl = 'https://gemini.google.com/app';
    const hourlyCount = this.rateLimiter.countRecent();

    // Phase 1: Pure local A-Lang guard check BEFORE any network/CDP traffic or Chrome launch
    const baseGuardInput: DispatchGuardInput = {
      is_loopback: isLoopbackHost(this.policy.cdpHost),
      is_isolated_profile: localProfileOk,
      is_endpoint_verified: true,
      is_allowed_origin: isAllowedOrigin(targetUrl, this.policy.allowedOrigins),
      is_confidential_path: confidentialWorkspace,
      prompt_len: Array.from(prompt).length,
      attach_count: attachInfo.attachCount,
      max_attach_mb: attachInfo.maxAttachMb,
      hourly_count: hourlyCount,
    };

    const localCheck = check_dispatch_guard(baseGuardInput);
    if (!localCheck.ok) {
      return {
        status: 'BLOCKED',
        lifecycle: ctx.state,
        error: 'rule_failed:dispatch_guard',
        ruleErrors: localCheck.errors,
        reason: localProfileOk ? undefined : markerCheck.reason ?? 'E_SHARED_CHROME_PROFILE',
      };
    }

    // Phase 2: Resolve & cryptographically/GUID-verify the isolated Chrome endpoint
    const ep = await this.ensureEndpoint(true);
    if (!ep.ok) {
      if (ep.failure.status === 'OFFLINE') {
        return {
          status: 'ERROR',
          lifecycle: ctx.state,
          error: `CHROME_OFFLINE: ${ep.failure.details}`,
        };
      }
      const unverifiedInput: DispatchGuardInput = {
        ...baseGuardInput,
        is_endpoint_verified: false,
      };
      const rejected = step_worker_lifecycle(ctx, 'precheck', {
        dispatch_guard: unverifiedInput,
      });
      return {
        status: 'BLOCKED',
        lifecycle: ctx.state,
        error: rejected.ok ? 'rule_failed:dispatch_guard' : rejected.error,
        ruleErrors: rejected.ok ? ['E_CDP_IDENTITY_MISMATCH'] : rejected.ruleErrors,
        reason: `${ep.failure.code}: ${ep.failure.details}`,
      };
    }

    const postLaunchMarkerOk =
      ep.source === 'DevToolsActivePort' ||
      verifySessionMarker(this.profileDir, this.policy).ok;
    const guardInput: DispatchGuardInput = {
      ...baseGuardInput,
      is_isolated_profile: profilePathIsolated && postLaunchMarkerOk,
      is_endpoint_verified: true,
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
        reason: postLaunchMarkerOk ? undefined : 'E_SHARED_CHROME_PROFILE',
      };
    }
    ctx = precheckStep.ctx;

    // Acquire an exclusive cross-process tab slot (lease + session store)
    const slotRes = await this.acquireTabSlot(ep.client, {
      sessionKey: req.sessionKey,
      allowCreate: true,
      targetUrl,
      signal,
      onProgress,
    });

    if (!slotRes.ok) {
      if (slotRes.kind === 'NEED_HUMAN_AUTH') {
        const paused = step_worker_lifecycle(ctx, 'pause_for_human_auth');
        if (paused.ok) ctx = paused.ctx;
        return {
          status: 'NEED_HUMAN_AUTH',
          lifecycle: ctx.state,
          reason: `偵測到 Google 登入頁 (${slotRes.authTab.url})`,
          actionRequired:
            '請在隔離 Chrome 視窗手動完成登入後，再重新呼叫 gemini_ask。若新設備／新網段遭 Google 提示「這個瀏覽器或應用程式可能不安全」，請關閉所有隔離 Chrome 視窗，執行 node src/cli.ts login（無除錯埠純原生 Chrome）登入並關閉後再執行 launch。',
        };
      }
      if (slotRes.kind === 'ABORTED') {
        return { status: 'ERROR', lifecycle: ctx.state, error: 'E_ABORTED: 任務已由呼叫端取消。' };
      }
      return { status: 'ERROR', lifecycle: ctx.state, error: slotRes.error };
    }

    const { target: geminiTab, lease: tabLease, openedNewTab, forceNewChat } = slotRes.slot;
    let session: CdpSessionLike | null = null;
    const warnings: string[] = [];

    // Zero-leak guarantee: connectTarget and ALL subsequent work live inside try/finally
    try {
      if (!geminiTab.webSocketDebuggerUrl) {
        return {
          status: 'ERROR',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
          error: 'E_NO_CDP_WEBSOCKET_URL',
        };
      }

      if (openedNewTab) {
        await sleep(1500, signal);
      }

      session = await ep.client.connectTarget(
        geminiTab.webSocketDebuggerUrl,
        this.policy.allowedOrigins,
        this.policy.timeoutsMs.cdp,
      );
      await this.prepareSession(session);

      if (openedNewTab || ep.autoLaunched) {
        await this.waitForFreshGeminiReady(session, 15_000, signal);
      }

      if (signal?.aborted) {
        return {
          status: 'ERROR',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
          error: 'E_ABORTED: 任務已由呼叫端取消。',
        };
      }

      const auth = await this.waitForPageAuthReady(session, 10_000, signal);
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
          actionRequired:
            '請在隔離 Chrome 視窗手動完成登入或驗證，再重新呼叫 gemini_ask。若遭 Google 提示「這個瀏覽器或應用程式可能不安全」，請關閉隔離 Chrome 後改執行 node src/cli.ts login 完成首次登入並關閉，再重新 launch。',
        };
      }

      // Atomic cross-process rate limit check-and-record BEFORE advancing to dispatch
      const reservation = this.rateLimiter.tryRecordDispatch(
        this.policy.limits.max_hourly_dispatches,
      );
      if (!reservation.ok) {
        const overInput: DispatchGuardInput = {
          ...guardInput,
          hourly_count: reservation.count,
        };
        const blocked = step_worker_lifecycle(ctx, 'dispatch', { dispatch_guard: overInput });
        return {
          status: 'BLOCKED',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
          error: blocked.ok ? 'rule_failed:dispatch_guard' : blocked.error,
          ruleErrors: blocked.ok ? ['E_HOURLY_RATE_LIMIT'] : blocked.ruleErrors,
        };
      }

      const dispatchGuardForStep: DispatchGuardInput = {
        ...guardInput,
        hourly_count: Math.max(0, reservation.count - 1),
      };
      const dispatchStep = step_worker_lifecycle(ctx, 'dispatch', {
        dispatch_guard: dispatchGuardForStep,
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

      let beforeCount = 0;
      const shouldStartFreshChat = (Boolean(req.newChat) || forceNewChat) && !openedNewTab;
      const activeSession = session;

      const submitResult = await this.withSubmitLock(async () => {
        if (!tabLease.refresh()) {
          return {
            ok: false as const,
            error: 'E_LEASE_LOST: 分頁租約在送出前已失效。',
          };
        }

        if (shouldStartFreshChat) {
          await activeSession.navigate(targetUrl, this.policy.timeoutsMs.cdp);
          await this.waitForFreshGeminiReady(activeSession, 10_000, signal);
        }

        // Wait for SPA prompt input hydration on newly opened real-Chrome tabs before touching toolbar/uploads
        if (!this.injectedCdpClient) {
          const hydrateDeadline = Date.now() + 10_000;
          while (Date.now() < hydrateDeadline && !signal?.aborted) {
            const hydrated = await activeSession.evaluate<boolean>(
              `(() => {
                const sels = ${JSON.stringify(this.selectors.promptInput)};
                return sels.some((s) => Boolean(document.querySelector(s)));
              })()`,
              { signal },
            );
            if (hydrated) break;
            await sleep(400, signal);
          }
          if (openedNewTab) {
            await sleep(800, signal);
          }
        }

        // Optional surface switch ("對話" vs "任務")
        if (req.surface) {
          await this.selectSurface(activeSession, req.surface, warnings);
        }

        // Optional model tier & thinking level switch
        if (req.model && req.model !== 'default') {
          await this.selectModelTier(activeSession, req.model, warnings);
        }
        if (req.thinkingLevel && req.thinkingLevel !== 'default') {
          await this.selectThinkingLevel(activeSession, req.thinkingLevel, warnings);
        }

        // Optional tool mode toggle (deep_research / image / canvas)
        if (mode === 'deep_research' || mode === 'image' || mode === 'canvas') {
          await this.selectToolMode(activeSession, mode, warnings);
        }

        // Optional attachments (poll briefly for lazy-mounted Angular file input on fresh tabs)
        if (attachInfo.canonicalPaths.length > 0) {
          const findFileInput = () =>
            activeSession.evaluate<string | null>(
              `(() => {
                const sels = ${JSON.stringify(this.selectors.fileInput)};
                for (const s of sels) {
                  if (document.querySelector(s)) return s;
                }
                return null;
              })()`,
              { signal },
            );

          let inputSel = await findFileInput();
          if (!inputSel) {
            const attachDeadline = Date.now() + (this.injectedCdpClient ? 600 : 8_000);
            let clickedTrigger = false;
            while (!inputSel && Date.now() < attachDeadline && !signal?.aborted) {
              if (!clickedTrigger) {
                clickedTrigger = await activeSession.evaluate<boolean>(
                  `(() => {
                    const triggers = ${JSON.stringify(this.selectors.uploadTrigger)};
                    for (const s of triggers) {
                      const el = document.querySelector(s);
                      if (el) { el.click(); return true; }
                    }
                    return false;
                  })()`,
                  { signal },
                );
              }
              await sleep(450, signal);
              inputSel = await findFileInput();
              if (!inputSel && clickedTrigger && !this.injectedCdpClient) {
                // In Gemini Web's "上傳與工具" menu, clicking the "上傳檔案 / Upload files" menu item mounts input[type=file]
                await activeSession.evaluate(
                  `(() => {
                    const items = Array.from(document.querySelectorAll('[role="menuitem"], button'));
                    for (const el of items) {
                      const txt = (el.innerText || el.getAttribute('aria-label') || '').toLowerCase();
                      const tid = (el.getAttribute('data-test-id') || '').toLowerCase();
                      if (tid.includes('local-images-files-uploader') || txt.includes('上傳檔案') || txt.includes('upload files')) {
                        el.click();
                        return true;
                      }
                    }
                    return false;
                  })()`,
                  { signal },
                );
                await sleep(450, signal);
                inputSel = await findFileInput();
              }
            }
            if (!inputSel) {
              inputSel = this.selectors.fileInput[0] ?? "input[type='file']";
            }
          }
          await activeSession.setFileInputFiles(inputSel, attachInfo.canonicalPaths);
          await sleep(800, signal);
        }

        // Count responses before sending
        beforeCount = await activeSession.evaluate<number>(
          `(() => {
            const sels = ${JSON.stringify(this.selectors.responseContainer)};
            for (const s of sels) {
              const n = document.querySelectorAll(s).length;
              if (n > 0) return n;
            }
            return 0;
          })()`,
        );

        // Focus prompt box (retry briefly on real Chrome during SPA hydration)
        const focusPromptOnce = () =>
          activeSession.evaluate<boolean>(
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
        let focused = await focusPromptOnce();
        if (!focused && !this.injectedCdpClient) {
          const focusDeadline = Date.now() + 8_000;
          while (!focused && Date.now() < focusDeadline && !signal?.aborted) {
            await sleep(400, signal);
            focused = await focusPromptOnce();
          }
        }
        if (!focused) {
          return {
            ok: false as const,
            error:
              'E_PROMPT_INPUT_NOT_FOUND: 找不到 Gemini 輸入框，請執行 node src/cli.ts probe 校正 selectors.json。',
          };
        }

        await activeSession.insertText(prompt);

        // Wait up to 3s for send button to become enabled, then click ONCE
        const enableDeadline = Date.now() + 3000;
        let clickedOnce = false;
        let triedExecCommandFallback = false;
        while (Date.now() < enableDeadline) {
          await sleep(200, signal);
          clickedOnce = await activeSession.evaluate<boolean>(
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
          // If Input.insertText did not populate an unfocused background tab, fall back once to execCommand
          if (!triedExecCommandFallback && Date.now() > enableDeadline - 1800) {
            triedExecCommandFallback = true;
            await activeSession.evaluate<boolean>(
              `(() => {
                const pSels = ${JSON.stringify(this.selectors.promptInput)};
                const txt = ${JSON.stringify(prompt)};
                for (const s of pSels) {
                  const el = document.querySelector(s);
                  if (el) {
                    if ((el.innerText || '').trim().length === 0) {
                      el.focus();
                      document.execCommand('insertText', false, txt);
                      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: txt, inputType: 'insertText' }));
                      return true;
                    }
                    return false;
                  }
                }
                return false;
              })()`,
            );
          }
        }

        // Confirm submission via ANY of: empty input, stop button visible, or responseCount increased.
        // Never click sendButton again in a loop (prevents duplicate image/chat dispatches).
        let submitted = false;
        if (clickedOnce) {
          const confirmDeadline = Date.now() + 2500;
          while (Date.now() < confirmDeadline) {
            await sleep(300, signal);
            submitted = await activeSession.evaluate<boolean>(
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
          await activeSession.send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
          });
          await activeSession.send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
          });
        }
        return { ok: true as const };
      }, signal);

      if (!submitResult.ok) {
        return {
          status: 'ERROR',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
          error: submitResult.error,
        };
      }

      // Deterministic event-driven in-page long-poll loop (0 LLM tokens)
      const timeoutMs =
        req.timeoutMs ??
        (mode === 'canvas' ? this.policy.timeoutsMs.chat : this.policy.timeoutsMs[mode]);
      const deadline = Date.now() + timeoutMs;
      let stablePolls = 0;
      let lastLen = -1;
      let lastImgCount = -1;
      let pollRound = 0;
      let completedPoll = false;

      while (Date.now() < deadline) {
        if (signal?.aborted) {
          await this.bestEffortStopGeneration(session);
          return {
            status: 'ERROR',
            lifecycle: ctx.state,
            tabId: geminiTab.id,
            sessionKey: req.sessionKey,
            error: 'E_ABORTED: 任務已由呼叫端取消。',
          };
        }

        if (!tabLease.refresh()) {
          return {
            status: 'ERROR',
            lifecycle: ctx.state,
            tabId: geminiTab.id,
            sessionKey: req.sessionKey,
            error: 'E_LEASE_LOST: 分頁租約已失效，為避免覆寫其他任務已中止。',
          };
        }

        const remainingMs = Math.max(200, deadline - Date.now());
        const waitSliceMs = Math.min(this.longPollMaxWaitMs, remainingMs);
        if (pollRound === 0) {
          await sleep(Math.min(this.pollIntervalMs, remainingMs), signal);
        } else if (this.injectedCdpClient) {
          await sleep(Math.min(this.pollIntervalMs, remainingMs), signal);
        }

        if (signal?.aborted) {
          await this.bestEffortStopGeneration(session);
          return {
            status: 'ERROR',
            lifecycle: ctx.state,
            tabId: geminiTab.id,
            sessionKey: req.sessionKey,
            error: 'E_ABORTED: 任務已由呼叫端取消。',
          };
        }

        pollRound += 1;
        onProgress?.({
          progress: pollRound,
          message: `等待 Gemini 回覆生成中（round ${pollRound}）...`,
        });

        let poll: PagePollState;
        try {
          poll = await session.evaluate<PagePollState>(
            this.buildLongPollExpression(beforeCount, waitSliceMs, this.quietPeriodMs),
            {
              awaitPromise: true,
              timeoutMs: waitSliceMs + 10_000,
              signal,
            },
          );
        } catch (err) {
          if (signal?.aborted || String(err).includes('E_ABORTED')) {
            await this.bestEffortStopGeneration(session);
            return {
              status: 'ERROR',
              lifecycle: ctx.state,
              tabId: geminiTab.id,
              sessionKey: req.sessionKey,
              error: 'E_ABORTED: 任務已由呼叫端取消。',
            };
          }
          const rec = await this.reconnectTargetSession(geminiTab.id, session, signal);
          if (!rec.ok) {
            return {
              status: 'ERROR',
              lifecycle: ctx.state,
              tabId: geminiTab.id,
              sessionKey: req.sessionKey,
              error: rec.error,
            };
          }
          session = rec.session;
          warnings.push('CDP_SESSION_RECONNECTED');
          continue;
        }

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
            tabId: geminiTab.id,
            sessionKey: req.sessionKey,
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
              { signal },
            );
            stablePolls = 0;
            continue;
          }
          return {
            status: 'AWAITING_PLAN_CONFIRMATION',
            lifecycle: ctx.state,
            tabId: geminiTab.id,
            sessionKey: req.sessionKey,
            reason: 'Deep Research 已產生研究計畫，等待確認開始研究。',
            actionRequired: '請在隔離 Chrome 視窗點擊開始研究，完成後呼叫 gemini_export_current 收割結果；或傳入 autoConfirmResearchPlan: true。',
          };
        }

        const hasPollContent =
          poll.latestTextLen > 0 || poll.latestImageCount > 0 || Boolean(poll.hasImageOverflowButton);
        const hasNewResponse =
          poll.responseCount > beforeCount ||
          (beforeCount === 0 && hasPollContent);
        const imagesPending = poll.imagesPending ?? 0;

        if (poll.settled === true && hasNewResponse && !poll.isGenerating && imagesPending === 0) {
          completedPoll = true;
          break;
        }

        if (
          hasNewResponse &&
          !poll.isGenerating &&
          imagesPending === 0 &&
          hasPollContent
        ) {
          if (poll.latestTextLen === lastLen && poll.latestImageCount === lastImgCount) {
            stablePolls += 1;
            if (stablePolls >= 2) {
              completedPoll = true;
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

      if (!completedPoll) {
        return {
          status: 'ERROR',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
          warnings,
          error: `E_GENERATION_TIMEOUT: 等待 Gemini 回覆逾時（${timeoutMs}ms）。可使用 gemini_export_current 檢查分頁內容。`,
        };
      }

      const extracted = await this.extractResponsePayload(session, 'latest');
      const sanitized = sanitizeMarkdown(extracted.markdown);
      const { payloads: decodedImages, warnings: imgWarnings } = this.decodeAllowedImages(
        extracted.images,
      );
      const allWarnings = [...warnings, ...sanitized.warnings, ...imgWarnings];
      const imagePayloads =
        decodedImages.length > 0
          ? decodedImages
          : extracted.hasImageOverflowMenu
            ? await this.downloadImagesViaOverflowMenu(session, outDir, allWarnings)
            : [];
      const exportedFiles =
        extracted.hasExportArtifact
          ? await this.downloadExportedArtifacts(session, outDir, allWarnings)
          : [];

      const sanitizeStep = step_worker_lifecycle(ctx, 'sanitize');
      if (!sanitizeStep.ok) {
        return {
          status: 'ERROR',
          lifecycle: ctx.state,
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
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
          tabId: geminiTab.id,
          sessionKey: req.sessionKey,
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
      tabLease.release();
      if (session) {
        await session.close();
      }
    }
  }

  async askBatch(
    tasks: GeminiAskRequest[],
    maxConcurrency = 3,
    opts: { signal?: AbortSignal; onProgress?: (info: GeminiProgressInfo) => void } = {},
  ): Promise<GeminiBatchResult> {
    const safeConcurrency = Math.max(1, Math.min(3, Math.floor(maxConcurrency || 1)));
    const results: GeminiAskResult[] = new Array(tasks.length);
    const batchTag = `${process.pid}_${Date.now().toString(36)}`;
    let cursor = 0;
    let completedCount = 0;

    const runWorker = async (): Promise<void> => {
      while (true) {
        if (opts.signal?.aborted) return;
        const idx = cursor++;
        if (idx >= tasks.length) return;
        const task = tasks[idx];
        const isEphemeralKey = !task.sessionKey;
        const sessionKey = task.sessionKey ?? `batch_${batchTag}_${idx + 1}`;
        try {
          results[idx] = await this.ask({
            ...task,
            sessionKey,
            signal: task.signal ?? opts.signal,
          });
        } catch (err) {
          results[idx] = {
            status: 'ERROR',
            lifecycle: 'idle',
            sessionKey,
            error: err instanceof Error ? err.message : String(err),
          };
        } finally {
          completedCount += 1;
          opts.onProgress?.({
            progress: completedCount,
            total: tasks.length,
            message: `批次進度 ${completedCount}/${tasks.length}`,
          });
          if (isEphemeralKey && results[idx]?.tabId) {
            const bound = this.sessionStore.get(sessionKey);
            if (bound) this.sessionStore.unbindTarget(bound);
          }
        }
      }
    };

    const workerCount = Math.min(safeConcurrency, tasks.length);
    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

    for (let i = 0; i < tasks.length; i += 1) {
      if (!results[i]) {
        results[i] = {
          status: 'ERROR',
          lifecycle: 'idle',
          error: 'E_ABORTED: 批次任務已由呼叫端取消。',
        };
      }
    }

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
    const workspacePath = resolveImplicitWorkspacePath(req.workspacePath, this.policy);
    const outDir = req.outDir
      ? path.resolve(req.outDir)
      : resolveSafeDefaultOutDir(this.policy);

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

    if (!isIsolatedProfilePath(this.profileDir, this.policy.isolatedProfileDirName)) {
      return {
        status: 'BLOCKED',
        error: 'E_SHARED_CHROME_PROFILE',
        reason: 'profile path is not an isolated worker profile',
      };
    }

    const ep = await this.ensureEndpoint(false);
    if (!ep.ok) {
      if (ep.failure.status === 'OFFLINE') {
        return { status: 'ERROR', error: `CHROME_OFFLINE: ${ep.failure.details}` };
      }
      return {
        status: 'BLOCKED',
        error: ep.failure.code,
        reason: ep.failure.details,
      };
    }

    const slotRes = await this.acquireTabSlot(ep.client, {
      sessionKey: req.sessionKey,
      allowCreate: false,
      targetUrl: 'https://gemini.google.com/app',
    });
    if (!slotRes.ok) {
      return {
        status: 'ERROR',
        error: slotRes.kind === 'ERROR' ? slotRes.error : 'NO_GEMINI_TAB: 找不到已開啟的 gemini.google.com 分頁。',
      };
    }

    const { target: geminiTab, lease: tabLease } = slotRes.slot;
    let session: CdpSessionLike | null = null;
    try {
      if (!geminiTab.webSocketDebuggerUrl) {
        return { status: 'ERROR', error: 'E_NO_CDP_WEBSOCKET_URL' };
      }
      session = await ep.client.connectTarget(
        geminiTab.webSocketDebuggerUrl,
        this.policy.allowedOrigins,
        this.policy.timeoutsMs.cdp,
      );
      await this.prepareSession(session);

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
      const { payloads: decodedImages, warnings: imgWarnings } = this.decodeAllowedImages(
        extracted.images,
      );
      const allWarnings = [...sanitized.warnings, ...imgWarnings];
      const imagePayloads =
        decodedImages.length > 0
          ? decodedImages
          : extracted.hasImageOverflowMenu
            ? await this.downloadImagesViaOverflowMenu(session, outDir, allWarnings)
            : [];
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
      tabLease.release();
      if (session) {
        await session.close();
      }
    }
  }
}
