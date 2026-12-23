import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  check_worker_policy,
  type WorkerPolicyInput,
} from '../generated/worker_guard.ts';
import { withFileMutexSync, writeFileAtomic } from './coordination.ts';

export interface WorkerTimeouts {
  chat: number;
  image: number;
  deep_research: number;
  cdp: number;
}

export interface WorkerPolicyConfig {
  cdpHost: string;
  /** 0 = ephemeral port chosen by the OS and discovered via DevToolsActivePort (recommended). */
  cdpPort: number;
  isolatedProfileDirName: string;
  sessionMarkerFile: string;
  sessionMarkerTag: string;
  allowedOrigins: string[];
  allowedImageHostSuffixes: string[];
  authChallengeHosts: string[];
  confidentialPathPatterns: string[];
  confidentialFilePatterns: string[];
  limits: WorkerPolicyInput;
  defaultOutDir: string;
  stateDir: string;
  timeoutsMs: WorkerTimeouts;
  /** Launch the isolated Chrome automatically when it is offline (default true). */
  autoLaunch?: boolean;
  /** Optional explicit Chrome/Chromium binary. */
  chromePath?: string;
  /** Upper bound of Gemini tabs the worker may open (default 6). */
  maxTabs?: number;
  /** Open new worker tabs in separate background windows instead of tabs inside one window (default false). */
  openTabsInNewWindow?: boolean;
  /** How long a request waits for a busy tab / free slot (default 180000 ms). */
  slotWaitMs?: number;
}

export interface SessionMarker {
  port: number;
  profileDir: string;
  startedAt: string;
  marker: string;
  requestedPort?: number;
  browserWsPath?: string;
  pid?: number;
}

export interface IsolatedChromeCheckResult {
  ok: boolean;
  reason?: string;
  profileDir: string;
  marker?: SessionMarker;
}

export interface AttachmentInspectionResult {
  ok: boolean;
  error?: string;
  canonicalPaths: string[];
  hasConfidential: boolean;
  confidentialPaths: string[];
  attachCount: number;
  maxAttachBytes: number;
  maxAttachMb: number;
}

export const PROJECT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
);

const DEFAULT_BROWSER_PROFILE_PATTERNS = [
  '\\google\\chrome\\user data\\',
  '\\chromium\\user data\\',
  '\\microsoft\\edge\\user data\\',
  '\\brave-browser\\user data\\',
  '\\library\\application support\\google\\chrome\\',
  '\\library\\application support\\chromium\\',
  '\\library\\application support\\microsoft edge\\',
  '\\library\\application support\\bravesoftware\\brave-browser\\',
  '\\.config\\google-chrome\\',
  '\\.config\\chromium\\',
  '\\.config\\microsoft-edge\\',
  '\\.config\\bravesoftware\\brave-browser\\',
  // Desktop Gemini (Electron) user data / install dirs: never share them with the worker.
  '\\appdata\\roaming\\gemini\\',
  '\\appdata\\local\\google\\gemini\\',
  '\\library\\application support\\gemini\\',
  '\\.config\\gemini\\',
];

const SYSTEM_ROOT_PATTERNS = [
  'c:\\windows\\',
  'c:\\program files\\',
  'c:\\program files (x86)\\',
  '\\etc\\',
  '\\usr\\',
  '\\bin\\',
  '\\sbin\\',
  '\\boot\\',
  '\\sys\\',
  '\\proc\\',
  '\\system\\',
];

export function isLoopbackHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();
  return normalized === '127.0.0.1' || normalized === 'localhost';
}

export function isAllowedOrigin(rawUrl: string, allowedOrigins: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  const normalizedAllowed = new Set(allowedOrigins.map((o) => o.trim().toLowerCase()));
  return normalizedAllowed.has(parsed.origin.toLowerCase());
}

export function isAllowedImageUrl(rawUrl: string, allowedHostSuffixes: string[]): boolean {
  const trimmed = rawUrl.trim();
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) {
    return true;
  }
  if (/^blob:https:\/\/gemini\.google\.com\//i.test(trimmed)) {
    return true;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  for (const suffix of allowedHostSuffixes) {
    const s = suffix.trim().toLowerCase();
    if (!s) continue;
    if (s.startsWith('.')) {
      if (host.endsWith(s) || host === s.slice(1)) {
        return true;
      }
    } else if (host === s) {
      return true;
    }
  }
  return false;
}

export function isAuthChallengeUrl(rawUrl: string, authChallengeHosts: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  return authChallengeHosts.some((h) => {
    const target = h.trim().toLowerCase();
    return host === target || host.endsWith('.' + target);
  });
}

function normalizeForMatch(p: string): string {
  const replaced = p.replace(/\//g, '\\').toLowerCase();
  return replaced.endsWith('\\') ? replaced : replaced + '\\';
}

function extractLastSegment(p: string): string {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1].toLowerCase() : '';
}

export function canonicalizePath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const tailSegments: string[] = [];
  let cursor = resolved;

  while (true) {
    if (fs.existsSync(cursor)) {
      let realBase: string;
      try {
        // Windows 下 fs.realpathSync 不會展開 8.3 短路徑（如 GitHub Actions 之 RUNNER~1），
        // 優先使用 native realpath 以與 git rev-parse 回傳長路徑一致。
        const realpathFn =
          typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native : fs.realpathSync;
        realBase = realpathFn(cursor);
      } catch {
        realBase = cursor;
      }
      return tailSegments.length > 0
        ? path.join(realBase, ...tailSegments.reverse())
        : realBase;
    }
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      return resolved;
    }
    tailSegments.push(path.basename(cursor));
    cursor = parent;
  }
}

export function isIsolatedProfilePath(
  profileDir: string,
  expectedDirName: string,
): boolean {
  if (!profileDir || !profileDir.trim()) {
    return false;
  }
  const canonical = canonicalizePath(profileDir);
  const normalized = normalizeForMatch(canonical);

  for (const banned of DEFAULT_BROWSER_PROFILE_PATTERNS) {
    if (normalized.includes(banned)) {
      return false;
    }
  }

  const expectedLower = expectedDirName.trim().toLowerCase();
  if (!expectedLower) {
    return false;
  }
  const baseLower = extractLastSegment(canonical);
  if (baseLower === expectedLower) {
    return true;
  }
  return normalized.includes('\\' + expectedLower + '\\');
}

export function resolveDefaultProfileDir(policy: WorkerPolicyConfig): string {
  const envDir = process.env.GEMINI_WORKER_PROFILE_DIR;
  if (envDir && envDir.trim()) {
    return path.resolve(envDir.trim());
  }
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || os.homedir();
    return path.join(base, policy.isolatedProfileDirName);
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', policy.isolatedProfileDirName);
  }
  const xdgBase = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(xdgBase, policy.isolatedProfileDirName);
}

export function verifySessionMarker(
  profileDir: string,
  policy: WorkerPolicyConfig,
): IsolatedChromeCheckResult {
  if (!isIsolatedProfilePath(profileDir, policy.isolatedProfileDirName)) {
    return {
      ok: false,
      reason: 'E_SHARED_CHROME_PROFILE: profile path is not an isolated worker profile',
      profileDir,
    };
  }

  const canonicalProfile = canonicalizePath(profileDir);
  const markerPath = path.join(canonicalProfile, policy.sessionMarkerFile);
  if (!fs.existsSync(markerPath)) {
    return {
      ok: false,
      reason: `E_SHARED_CHROME_PROFILE: missing session marker (${markerPath}); launch Chrome via scripts/start-worker-chrome.ps1 (Windows) or scripts/start-worker-chrome.sh (macOS/Linux)`,
      profileDir: canonicalProfile,
    };
  }

  let parsed: SessionMarker;
  try {
    parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8').replace(/^\uFEFF/, '')) as SessionMarker;
  } catch (err) {
    return {
      ok: false,
      reason: `E_SHARED_CHROME_PROFILE: invalid session marker JSON (${String(err)})`,
      profileDir: canonicalProfile,
    };
  }

  if (parsed.marker !== policy.sessionMarkerTag) {
    return {
      ok: false,
      reason: 'E_SHARED_CHROME_PROFILE: session marker tag mismatch',
      profileDir: canonicalProfile,
    };
  }

  if (policy.cdpPort !== 0 && parsed.port !== policy.cdpPort) {
    return {
      ok: false,
      reason: `E_SHARED_CHROME_PROFILE: marker port ${parsed.port} does not match policy port ${policy.cdpPort}`,
      profileDir: canonicalProfile,
    };
  }

  const markerProfileNorm = normalizeForMatch(canonicalizePath(parsed.profileDir));
  const targetProfileNorm = normalizeForMatch(canonicalProfile);
  if (markerProfileNorm !== targetProfileNorm) {
    return {
      ok: false,
      reason: 'E_SHARED_CHROME_PROFILE: marker profileDir mismatch',
      profileDir: canonicalProfile,
    };
  }

  const activePortPath = path.join(canonicalProfile, 'DevToolsActivePort');
  if (policy.cdpPort !== 0 && fs.existsSync(activePortPath)) {
    const firstLine = fs.readFileSync(activePortPath, 'utf8').split(/\r?\n/)[0]?.trim();
    if (firstLine && firstLine !== String(policy.cdpPort)) {
      return {
        ok: false,
        reason: `E_SHARED_CHROME_PROFILE: DevToolsActivePort (${firstLine}) does not match policy port ${policy.cdpPort}`,
        profileDir: canonicalProfile,
      };
    }
  }

  return {
    ok: true,
    profileDir: canonicalProfile,
    marker: parsed,
  };
}

export function isConfidentialPath(
  targetPath: string,
  policy: WorkerPolicyConfig,
): boolean {
  if (!targetPath || !targetPath.trim()) {
    return false;
  }
  const canonical = canonicalizePath(targetPath);
  const normalized = normalizeForMatch(canonical);

  for (const rawPattern of policy.confidentialPathPatterns) {
    const pat = rawPattern.replace(/\//g, '\\').toLowerCase();
    if (pat && normalized.includes(pat)) {
      return true;
    }
  }

  const baseName = extractLastSegment(canonical);
  for (const rawFilePat of policy.confidentialFilePatterns) {
    const pat = rawFilePat.trim().toLowerCase();
    if (!pat) continue;
    if (pat === '.env') {
      if (baseName === '.env' || baseName.startsWith('.env.')) {
        return true;
      }
      continue;
    }
    if (pat.startsWith('.')) {
      if (baseName.endsWith(pat)) {
        return true;
      }
      continue;
    }
    if (baseName === pat || baseName.includes(pat)) {
      return true;
    }
  }

  return false;
}

export function isSafeOutputDir(
  outDir: string,
  policy: WorkerPolicyConfig,
): boolean {
  if (!outDir || !outDir.trim()) {
    return false;
  }
  const trimmed = outDir.trim();
  if (trimmed === '/' || trimmed === '\\' || /^[a-z]:[\\/]?$/i.test(trimmed)) {
    return false;
  }
  const canonical = canonicalizePath(trimmed);
  const parsed = path.parse(canonical);
  if (canonical.toLowerCase() === parsed.root.toLowerCase()) {
    return false;
  }

  const normalizedCanonical = normalizeForMatch(canonical);
  const normalizedRaw = normalizeForMatch(trimmed);
  for (const sysRoot of SYSTEM_ROOT_PATTERNS) {
    if (
      normalizedCanonical === sysRoot ||
      normalizedCanonical.startsWith(sysRoot) ||
      normalizedRaw === sysRoot ||
      normalizedRaw.startsWith(sysRoot)
    ) {
      return false;
    }
  }

  if (isConfidentialPath(canonical, policy)) {
    return false;
  }

  return true;
}

export function inspectAttachments(
  attachPaths: string[],
  policy: WorkerPolicyConfig,
): AttachmentInspectionResult {
  const canonicalPaths: string[] = [];
  const confidentialPaths: string[] = [];
  let maxAttachBytes = 0;

  for (const rawPath of attachPaths) {
    const canonical = canonicalizePath(rawPath);
    if (isConfidentialPath(canonical, policy)) {
      confidentialPaths.push(canonical);
    }
    if (!fs.existsSync(canonical)) {
      return {
        ok: false,
        error: `E_ATTACHMENT_NOT_FOUND: ${rawPath}`,
        canonicalPaths,
        hasConfidential: confidentialPaths.length > 0,
        confidentialPaths,
        attachCount: attachPaths.length,
        maxAttachBytes,
        maxAttachMb: maxAttachBytes === 0 ? 0 : Math.ceil(maxAttachBytes / (1024 * 1024)),
      };
    }
    const stat = fs.statSync(canonical);
    if (!stat.isFile()) {
      return {
        ok: false,
        error: `E_ATTACHMENT_NOT_FILE: ${rawPath}`,
        canonicalPaths,
        hasConfidential: confidentialPaths.length > 0,
        confidentialPaths,
        attachCount: attachPaths.length,
        maxAttachBytes,
        maxAttachMb: maxAttachBytes === 0 ? 0 : Math.ceil(maxAttachBytes / (1024 * 1024)),
      };
    }
    if (stat.size > maxAttachBytes) {
      maxAttachBytes = stat.size;
    }
    canonicalPaths.push(canonical);
  }

  return {
    ok: true,
    canonicalPaths,
    hasConfidential: confidentialPaths.length > 0,
    confidentialPaths,
    attachCount: canonicalPaths.length,
    maxAttachBytes,
    maxAttachMb: maxAttachBytes === 0 ? 0 : Math.ceil(maxAttachBytes / (1024 * 1024)),
  };
}

export function resolveProjectRelativePath(rawPath: string, projectRoot = PROJECT_ROOT): string {
  if (path.isAbsolute(rawPath)) {
    return rawPath;
  }
  return path.resolve(projectRoot, rawPath);
}

/**
 * Resolve default output directory safely.
 * When installed as an Antigravity plugin under `~/.gemini/config/plugins/<name>`,
 * `./out` inside PROJECT_ROOT hits the `\.gemini\config\` confidential guard;
 * fall back to a user-owned safe directory outside confidential paths.
 */
export function resolveSafeDefaultOutDir(
  policy: WorkerPolicyConfig,
  projectRoot = PROJECT_ROOT,
): string {
  const candidate = resolveProjectRelativePath(policy.defaultOutDir, projectRoot);
  if (isSafeOutputDir(candidate, policy)) {
    return candidate;
  }
  const homeFallback = path.join(os.homedir(), 'gemini-cdp-out');
  if (isSafeOutputDir(homeFallback, policy)) {
    return homeFallback;
  }
  return path.join(os.tmpdir(), 'gemini-cdp-out');
}

/**
 * Resolve rate-limiter state directory safely.
 * When PROJECT_ROOT sits inside a protected plugin config directory, store state
 * in the persistent cross-process coordination dir so plugin upgrades preserve limits.
 */
export function resolveDefaultStateDir(
  policy: WorkerPolicyConfig,
  coordDir: string,
  projectRoot = PROJECT_ROOT,
): string {
  const candidate = resolveProjectRelativePath(policy.stateDir, projectRoot);
  if (!isConfidentialPath(candidate, policy)) {
    return candidate;
  }
  return coordDir;
}

/**
 * Resolve workspacePath for confidential checks.
 * Explicit caller-provided workspacePath is ALWAYS checked strictly.
 * Only when workspacePath is omitted AND the MCP server's own cwd equals its
 * plugin install directory (`cwd: "${PLUGIN_ROOT}"` under `~/.gemini/config/plugins/...`),
 * avoid falsely flagging the plugin's own install cwd as a confidential workspace.
 */
export function resolveImplicitWorkspacePath(
  explicitWorkspacePath: string | undefined,
  policy: WorkerPolicyConfig,
  opts: { cwd?: string; projectRoot?: string } = {},
): string {
  if (explicitWorkspacePath && explicitWorkspacePath.trim()) {
    return explicitWorkspacePath;
  }
  const cwd = opts.cwd ?? process.cwd();
  const projectRoot = opts.projectRoot ?? PROJECT_ROOT;
  const canonicalCwd = canonicalizePath(cwd).toLowerCase();
  const canonicalProject = canonicalizePath(projectRoot).toLowerCase();
  if (canonicalCwd === canonicalProject && isConfidentialPath(canonicalCwd, policy)) {
    return '';
  }
  return cwd;
}

export function loadPolicy(configPath?: string): WorkerPolicyConfig {
  const resolvedPath = configPath
    ? path.resolve(configPath)
    : process.env.GEMINI_WORKER_POLICY
      ? path.resolve(process.env.GEMINI_WORKER_POLICY)
      : path.join(PROJECT_ROOT, 'config', 'policy.json');

  const raw = JSON.parse(fs.readFileSync(resolvedPath, 'utf8')) as WorkerPolicyConfig;

  const policyCheck = check_worker_policy(raw.limits);
  if (!policyCheck.ok) {
    throw new Error(
      `Policy violates A-Lang worker_policy invariants: ${policyCheck.errors.join(', ')}`,
    );
  }

  if (!isLoopbackHost(raw.cdpHost)) {
    throw new Error(`E_NON_LOOPBACK_CDP: policy cdpHost must be loopback (got ${raw.cdpHost})`);
  }

  if (!Number.isInteger(raw.cdpPort) || raw.cdpPort < 0 || raw.cdpPort > 65535) {
    throw new Error(`E_POLICY_INVALID_PORT: cdpPort must be 0 (auto) or 1..65535 (got ${raw.cdpPort})`);
  }
  if (raw.maxTabs !== undefined && (!Number.isInteger(raw.maxTabs) || raw.maxTabs < 1 || raw.maxTabs > 8)) {
    throw new Error(`E_POLICY_INVALID_MAX_TABS: maxTabs must be 1..8 (got ${raw.maxTabs})`);
  }

  if (!Array.isArray(raw.allowedOrigins) || raw.allowedOrigins.length === 0) {
    throw new Error('E_DISALLOWED_ORIGIN: policy allowedOrigins must be non-empty');
  }

  for (const origin of raw.allowedOrigins) {
    if (!isAllowedOrigin(origin, [origin])) {
      throw new Error(`E_DISALLOWED_ORIGIN: invalid origin in policy (${origin})`);
    }
  }

  return raw;
}

interface RateLimitFile {
  timestamps: number[];
}

export class HourlyRateLimiter {
  private readonly filePath: string;
  private readonly lockPath: string;
  private readonly windowMs: number;

  constructor(stateDir: string, windowMs = 3_600_000) {
    this.filePath = path.join(path.resolve(stateDir), 'rate_limit.json');
    this.lockPath = path.join(path.resolve(stateDir), 'locks', 'rate_limit.mutex');
    this.windowMs = windowMs;
  }

  private readTimestamps(nowMs: number): number[] {
    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as RateLimitFile;
      if (!Array.isArray(parsed.timestamps)) {
        return [];
      }
      return parsed.timestamps.filter(
        (ts) => typeof ts === 'number' && Number.isFinite(ts) && nowMs - ts < this.windowMs && ts <= nowMs + 60_000,
      );
    } catch {
      return [];
    }
  }

  private writeTimestamps(timestamps: number[]): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    writeFileAtomic(this.filePath, JSON.stringify({ timestamps }, null, 2));
  }

  countRecent(nowMs = Date.now()): number {
    return this.readTimestamps(nowMs).length;
  }

  remaining(maxHourly: number, nowMs = Date.now()): number {
    return Math.max(0, maxHourly - this.countRecent(nowMs));
  }

  recordDispatch(nowMs = Date.now()): number {
    return withFileMutexSync(this.lockPath, () => {
      const recent = this.readTimestamps(nowMs);
      recent.push(nowMs);
      this.writeTimestamps(recent);
      return recent.length;
    });
  }

  /**
   * Atomic check-and-record across ALL processes sharing this state dir.
   * Prevents lost updates and over-dispatch when several MCP servers race.
   */
  tryRecordDispatch(maxHourly: number, nowMs = Date.now()): { ok: boolean; count: number } {
    return withFileMutexSync(this.lockPath, () => {
      const recent = this.readTimestamps(nowMs);
      if (recent.length >= maxHourly) {
        return { ok: false, count: recent.length };
      }
      recent.push(nowMs);
      this.writeTimestamps(recent);
      return { ok: true, count: recent.length };
    });
  }
}
