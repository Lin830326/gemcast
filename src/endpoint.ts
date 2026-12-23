import fs from 'node:fs';
import path from 'node:path';
import { isLoopbackHost, type SessionMarker, type WorkerPolicyConfig } from './policy.ts';

/**
 * Endpoint identity binding.
 *
 * A fixed CDP port (historically 9222) is shared by many tools: Playwright, other
 * agents' debug browsers, Antigravity's browser, ad-hoc `--remote-debugging-port`
 * sessions. If the isolated worker Chrome is closed, any of them can take the port
 * and the worker would happily drive a FOREIGN browser that may be signed in to the
 * user's daily Google account.
 *
 * Chrome writes `<user-data-dir>/DevToolsActivePort` = "<port>\n/devtools/browser/<GUID>"
 * where GUID is random per browser launch. Only the process that owns our isolated
 * profile can produce a /json/version whose webSocketDebuggerUrl ends with that exact
 * GUID on that exact port. We therefore require a byte-exact GUID match before any
 * page-level CDP traffic.
 *
 * Desktop Gemini (Electron) refuses to start with debugging switches, but we still
 * reject Electron / Gemini-desktop user agents as defence in depth.
 */

export interface DevToolsActivePort {
  port: number;
  browserPath: string;
}

export type EndpointFailureStatus =
  | 'OFFLINE'
  | 'TIMEOUT'
  | 'IDENTITY_MISMATCH'
  | 'FOREIGN_ENDPOINT'
  | 'UNVERIFIED';

export interface ResolvedEndpoint {
  ok: true;
  host: string;
  port: number;
  browserWsUrl: string;
  browserVersion: string;
  userAgent: string;
  source: 'DevToolsActivePort' | 'marker';
}

export interface EndpointFailure {
  ok: false;
  status: EndpointFailureStatus;
  code: string;
  port?: number;
  details: string;
}

export type EndpointResolution = ResolvedEndpoint | EndpointFailure;

const FOREIGN_UA_RE = /\bElectron\/\d|\bGemini\/\d/i;
const CHROME_BROWSER_RE = /^(?:Headless)?Chrom(?:e|ium)\/\d/i;
const BROWSER_WS_PATH_RE = /^\/devtools\/browser\/[A-Za-z0-9-]{8,}$/;

export function isForeignEndpoint(browser: string, userAgent: string): boolean {
  if (FOREIGN_UA_RE.test(userAgent) || FOREIGN_UA_RE.test(browser)) {
    return true;
  }
  return Boolean(browser) && !CHROME_BROWSER_RE.test(browser);
}

export function readDevToolsActivePort(profileDir: string): DevToolsActivePort | null {
  const file = path.join(profileDir, 'DevToolsActivePort');
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
  const [portLine, pathLine] = raw.split(/\r?\n/).map((s) => s.trim());
  const port = Number(portLine);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
  if (!pathLine || !BROWSER_WS_PATH_RE.test(pathLine)) return null;
  return { port, browserPath: pathLine };
}

export function readSessionMarker(profileDir: string, policy: WorkerPolicyConfig): SessionMarker | null {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(profileDir, policy.sessionMarkerFile), 'utf8').replace(/^\uFEFF/, ''),
    ) as SessionMarker;
  } catch {
    return null;
  }
}

interface VersionPayload {
  Browser?: string;
  'User-Agent'?: string;
  webSocketDebuggerUrl?: string;
}

export async function resolveEndpoint(
  profileDir: string,
  policy: WorkerPolicyConfig,
  opts: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<EndpointResolution> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 3_000;
  const host = policy.cdpHost;

  if (!isLoopbackHost(host)) {
    return { ok: false, status: 'FOREIGN_ENDPOINT', code: 'E_NON_LOOPBACK_CDP', details: `CDP host must be loopback (got ${host})` };
  }

  const dap = readDevToolsActivePort(profileDir);
  if (policy.cdpPort !== 0 && dap && dap.port !== policy.cdpPort) {
    return {
      ok: false,
      status: 'IDENTITY_MISMATCH',
      code: 'E_CDP_IDENTITY_MISMATCH',
      port: dap.port,
      details: `DevToolsActivePort (${dap.port}) 與 policy.cdpPort (${policy.cdpPort}) 不符，拒絕連線。`,
    };
  }
  const marker = readSessionMarker(profileDir, policy);
  const markerWsPath =
    typeof marker?.browserWsPath === 'string' && BROWSER_WS_PATH_RE.test(marker.browserWsPath)
      ? marker.browserWsPath
      : undefined;
  const expectedPath = dap?.browserPath ?? markerWsPath;
  const port = dap?.port ?? (marker && marker.port > 0 ? marker.port : policy.cdpPort);
  const source: ResolvedEndpoint['source'] = dap ? 'DevToolsActivePort' : 'marker';

  if (!port || port <= 0) {
    return {
      ok: false,
      status: 'OFFLINE',
      code: 'CHROME_OFFLINE',
      details: '隔離 Chrome 尚未啟動（Profile 內沒有 DevToolsActivePort）。',
    };
  }

  // Enforce fixed-port policy regardless of whether port came from DevToolsActivePort or marker fallback
  if (policy.cdpPort !== 0 && port !== policy.cdpPort) {
    return {
      ok: false,
      status: 'IDENTITY_MISMATCH',
      code: 'E_CDP_IDENTITY_MISMATCH',
      port,
      details: `端點埠號 (${port}) 與 policy.cdpPort (${policy.cdpPort}) 不符，拒絕連線。`,
    };
  }

  let ver: VersionPayload;
  try {
    const res = await fetchImpl(`http://${host}:${port}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { ok: false, status: 'OFFLINE', code: 'CHROME_OFFLINE', port, details: `/json/version HTTP ${res.status}` };
    }
    ver = (await res.json()) as VersionPayload;
  } catch (err) {
    const errName = err instanceof Error ? err.name : '';
    const isTimeout = errName === 'TimeoutError' || errName === 'AbortError' || /timeout|aborted/i.test(String(err));
    if (isTimeout) {
      return {
        ok: false,
        status: 'TIMEOUT',
        code: 'E_CDP_TIMEOUT',
        port,
        details: `連線至 ${host}:${port}/json/version 逾時（${timeoutMs}ms）；隔離 Chrome 可能正高負載卡頓，拒絕誤判為離線重啟。`,
      };
    }
    return {
      ok: false,
      status: 'OFFLINE',
      code: 'CHROME_OFFLINE',
      port,
      details: `無法連線至 ${host}:${port}（${String(err).slice(0, 160)}）`,
    };
  }

  const browser = String(ver.Browser ?? '');
  const ua = String(ver['User-Agent'] ?? '');
  if (isForeignEndpoint(browser, ua)) {
    return {
      ok: false,
      status: 'FOREIGN_ENDPOINT',
      code: 'E_FOREIGN_CDP_ENDPOINT',
      port,
      details: `${host}:${port} 上的除錯端點不是隔離 Chrome（Browser="${browser.slice(0, 60)}"）。可能是桌面版 Gemini / Electron 或其他程式。`,
    };
  }

  let wsUrl: URL;
  try {
    wsUrl = new URL(String(ver.webSocketDebuggerUrl ?? ''));
  } catch {
    return { ok: false, status: 'IDENTITY_MISMATCH', code: 'E_CDP_IDENTITY_MISMATCH', port, details: '/json/version 缺少 webSocketDebuggerUrl' };
  }
  if (wsUrl.protocol !== 'ws:' || !isLoopbackHost(wsUrl.hostname) || Number(wsUrl.port) !== port) {
    return {
      ok: false,
      status: 'IDENTITY_MISMATCH',
      code: 'E_NON_LOOPBACK_CDP',
      port,
      details: `webSocketDebuggerUrl 不是 ws://127.0.0.1:${port}`,
    };
  }

  if (!expectedPath) {
    return {
      ok: false,
      status: 'UNVERIFIED',
      code: 'E_CDP_IDENTITY_UNVERIFIED',
      port,
      details:
        '無法驗證 CDP 端點身分（缺少 DevToolsActivePort 與 marker.browserWsPath）。請關閉舊的隔離 Chrome 視窗後執行 node src/cli.ts launch 重新啟動。',
    };
  }

  if (wsUrl.pathname !== expectedPath) {
    return {
      ok: false,
      status: 'IDENTITY_MISMATCH',
      code: 'E_CDP_IDENTITY_MISMATCH',
      port,
      details: `${host}:${port} 的 browser GUID 與隔離 Profile 記錄不符，判定為外來瀏覽器，已拒絕連線。`,
    };
  }

  return {
    ok: true,
    host,
    port,
    browserWsUrl: wsUrl.toString(),
    browserVersion: browser,
    userAgent: ua,
    source,
  };
}
