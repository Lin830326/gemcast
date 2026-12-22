import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from './coordination.ts';
import {
  canonicalizePath,
  isConfidentialPath,
  isSafeOutputDir,
  loadPolicy,
  type WorkerPolicyConfig,
} from './policy.ts';

export interface SecretFinding {
  code: string;
  file: string;
  line: number;
  detail: string;
}

export interface BundleFileEntry {
  relPath: string;
  bytes: number;
  sha256: string;
}

export interface RedactionCounts {
  homePaths: number;
  privateIps: number;
}

export interface BundleManifest {
  version: '1.0';
  createdAt: string;
  bundlePath: string;
  bundleSha256: string;
  totalBytes: number;
  fileCount: number;
  gitTrackedOnly: boolean;
  redactions: RedactionCounts;
  files: BundleFileEntry[];
}

export interface BundleOptions {
  rootDir: string;
  files: string[];
  outFile: string;
  manifestFile?: string;
  gitTrackedOnly?: boolean;
  maxBytes?: number;
  title?: string;
  policy?: WorkerPolicyConfig;
}

export interface BundleSuccessResult {
  ok: true;
  bundlePath: string;
  manifestPath: string;
  bundleSha256: string;
  totalBytes: number;
  fileCount: number;
  redactions: RedactionCounts;
  files: BundleFileEntry[];
}

export interface BundleFailureResult {
  ok: false;
  code: string;
  error: string;
  findings?: SecretFinding[];
}

export type BundleResult = BundleSuccessResult | BundleFailureResult;

export interface VerifyBundleResult {
  ok: boolean;
  code?: string;
  error?: string;
  bundlePath?: string;
  expectedSha256?: string;
  actualSha256?: string;
  totalBytes?: number;
}

// Construct high-sensitivity regexes dynamically so static hygiene scanners on this repo
// do not false-positive on literal private-key headers or provider prefixes.
const PEM_HEADER_RE = new RegExp(
  '-----BEGIN ' + '(?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?' + 'PRIVATE KEY-----',
);
const GOOGLE_API_KEY_RE = new RegExp('\\b' + 'AI' + 'za[0-9A-Za-z_-]{20,}\\b');
const AWS_ACCESS_KEY_RE = new RegExp('\\b(?:AK' + 'IA|AS' + 'IA)[0-9A-Z]{16}\\b');
const GITHUB_TOKEN_RE = new RegExp(
  '\\b(?:' + 'gh' + '[pousr]_[0-9A-Za-z]{20,}|' + 'github_' + 'pat_[0-9A-Za-z_]{20,})\\b',
);
const OPENAI_ANTHROPIC_RE = new RegExp(
  '\\b(?:' + 'sk-' + 'proj-[0-9A-Za-z_-]{16,}|' + 'sk-' + 'ant-[0-9A-Za-z_-]{16,}|' + 'sk-' + '[A-Za-z0-9]{24,})\\b',
);
const SLACK_TOKEN_RE = new RegExp('\\b' + 'xo' + 'x[baprs]-[0-9A-Za-z-]{16,}\\b');
const STRIPE_LIVE_RE = new RegExp('\\b(?:' + 'sk_' + 'live_|' + 'rk_' + 'live_)[0-9A-Za-z]{16,}\\b');
const JWT_RE = /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/;
const AUTH_HEADER_RE = /\bAuthorization\s*[:=]\s*['"]?(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}['"]?/i;
const URL_CRED_RE = /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqps?|mssql):\/\/[^/\s:@'"]+:[^/\s@'"]{4,}@[^\s'"]+/i;
const ADO_PASSWORD_RE = /\b(?:Password|Pwd)\s*=\s*[^;\s'"]{6,}\s*;/i;

const SECRET_ASSIGNMENT_QUOTED_RE =
  /\b(?:api[_-]?key|secret[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|auth[_-]?token|db[_-]?password|database[_-]?password|master[_-]?key|signing[_-]?key|encryption[_-]?key)\b\s*[:=]\s*(['"`])([^'"`\r\n]{12,})\1/i;

const SECRET_ASSIGNMENT_UNQUOTED_RE =
  /\b(?:api[_-]?key|secret[_-]?key|private[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|auth[_-]?token|db[_-]?password|database[_-]?password|master[_-]?key|signing[_-]?key|encryption[_-]?key)\b\s*[:=]\s*([A-Za-z0-9._~+/=-]{14,})(?:\s|$|;|,)/i;

const QUOTED_TOKEN_RE = /(['"`])([A-Za-z0-9+/=_-]{28,})\1/g;

const PLACEHOLDER_RE =
  /^(?:example|dummy|sample|placeholder|changeme|replace[_-]?me|your[_-]|test[_-]?|fake[_-]?|mock[_-]?|redacted|xxx+|000+|<[^>]+>|\$\{[^}]+\}|\$[A-Z0-9_]+)$/i;

const HEX_HASH_RE = /^[0-9a-f]{32,128}$/i;
const HOME_PATH_WIN_RE = /([A-Za-z]:\\Users\\)([^\\/\s"'`]+)/g;
const HOME_PATH_UNIX_RE = /(\/(?:Users|home)\/)([^\\/\s"'`]+)/g;
const ALLOWED_HOME_PLACEHOLDERS = new Set(['demo', 'example', 'user', '<user>', '<your-user>', '<home_dir>']);

const PRIVATE_IPV4_RE =
  /\b(?:10\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|192\.168\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)|172\.(?:1[6-9]|2\d|3[01])\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d))\b/g;

export function shannonEntropy(input: string): number {
  if (!input) return 0;
  const freq = new Map<string, number>();
  for (const ch of input) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = input.length;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function looksLikePlaceholder(val: string): boolean {
  const trimmed = val.trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_RE.test(trimmed)) return true;
  if (/^(?:process\.env\.|os\.getenv|env\.)/i.test(trimmed)) return true;
  return false;
}

function hasMixedTokenCharset(val: string): boolean {
  let classes = 0;
  if (/[a-z]/.test(val)) classes += 1;
  if (/[A-Z]/.test(val)) classes += 1;
  if (/[0-9]/.test(val)) classes += 1;
  return classes >= 3;
}

function isLikelyCodeIdentifierOrPath(val: string): boolean {
  if (val.includes('/') && !val.startsWith('eyJ') && !/^[A-Za-z0-9+/=]{36,}$/.test(val)) {
    return true;
  }
  if (/^[a-z]+(?:[A-Z][a-z0-9]+){2,}$/.test(val)) return true; // camelCase identifier
  if (/^[A-Z]+(?:_[A-Z0-9]+){2,}$/.test(val)) return true; // SCREAMING_SNAKE_CASE constant
  if (/^[a-z]+(?:_[a-z0-9]+){2,}$/.test(val)) return true; // snake_case identifier
  if (/^[a-z]+(?:-[a-z0-9]+){2,}$/.test(val)) return true; // kebab-case slug
  return false;
}

export function scanContentForSecrets(content: string, relFile: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  const lines = content.split(/\r?\n/);

  const deterministicRules: Array<{ code: string; re: RegExp; detail: string }> = [
    { code: 'E_SECRET_PRIVATE_KEY', re: PEM_HEADER_RE, detail: '偵測到 PEM 私鑰標頭' },
    { code: 'E_SECRET_CLOUD_KEY', re: GOOGLE_API_KEY_RE, detail: '偵測到疑似 Google API Key' },
    { code: 'E_SECRET_CLOUD_KEY', re: AWS_ACCESS_KEY_RE, detail: '偵測到疑似 AWS Access Key ID' },
    { code: 'E_SECRET_CLOUD_KEY', re: GITHUB_TOKEN_RE, detail: '偵測到疑似 GitHub Token' },
    { code: 'E_SECRET_CLOUD_KEY', re: OPENAI_ANTHROPIC_RE, detail: '偵測到疑似 LLM Provider Secret Key' },
    { code: 'E_SECRET_CLOUD_KEY', re: SLACK_TOKEN_RE, detail: '偵測到疑似 Slack Token' },
    { code: 'E_SECRET_CLOUD_KEY', re: STRIPE_LIVE_RE, detail: '偵測到疑似 Stripe Live Key' },
    { code: 'E_SECRET_JWT', re: JWT_RE, detail: '偵測到疑似 JWT 憑證' },
    { code: 'E_SECRET_AUTH_HEADER', re: AUTH_HEADER_RE, detail: '偵測到疑似 Authorization 憑證標頭' },
    { code: 'E_SECRET_CONN_STRING', re: URL_CRED_RE, detail: '偵測到含密碼之資料庫／服務連線字串' },
    { code: 'E_SECRET_CONN_STRING', re: ADO_PASSWORD_RE, detail: '偵測到含 Password= 之連線字串' },
  ];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    let matchedDeterministic = false;

    for (const rule of deterministicRules) {
      if (rule.re.test(line)) {
        findings.push({
          code: rule.code,
          file: relFile,
          line: lineNo,
          detail: rule.detail,
        });
        matchedDeterministic = true;
      }
    }

    const assignMatch = SECRET_ASSIGNMENT_QUOTED_RE.exec(line);
    const unquotedAssignMatch = !assignMatch ? SECRET_ASSIGNMENT_UNQUOTED_RE.exec(line) : null;
    const assignedVal = assignMatch ? assignMatch[2] ?? '' : unquotedAssignMatch ? unquotedAssignMatch[1] ?? '' : '';
    if (assignedVal && !looksLikePlaceholder(assignedVal) && !isLikelyCodeIdentifierOrPath(assignedVal)) {
      findings.push({
        code: 'E_SECRET_ASSIGNMENT',
        file: relFile,
        line: lineNo,
        detail: '偵測到高敏感密鑰變數之硬編碼字面值',
      });
      matchedDeterministic = true;
    }

    if (!matchedDeterministic) {
      QUOTED_TOKEN_RE.lastIndex = 0;
      let qm: RegExpExecArray | null;
      while ((qm = QUOTED_TOKEN_RE.exec(line)) !== null) {
        const candidate = qm[2] ?? '';
        if (looksLikePlaceholder(candidate)) continue;
        if (HEX_HASH_RE.test(candidate)) continue; // SHA-256 / MD5 digests in tests or manifests
        if (isLikelyCodeIdentifierOrPath(candidate)) continue;
        if (!hasMixedTokenCharset(candidate)) continue;
        const entropy = shannonEntropy(candidate);
        if (entropy >= 4.35) {
          findings.push({
            code: 'E_SECRET_HIGH_ENTROPY',
            file: relFile,
            line: lineNo,
            detail: `偵測到高熵疑似密鑰字串（len=${candidate.length}, H=${entropy.toFixed(2)}）`,
          });
          break;
        }
      }
    }
  }

  return findings;
}

export function redactBenignLocalMetadata(content: string): {
  text: string;
  counts: RedactionCounts;
} {
  let homePaths = 0;
  let privateIps = 0;

  let text = content.replace(HOME_PATH_WIN_RE, (full, prefix: string, userSeg: string) => {
    if (ALLOWED_HOME_PLACEHOLDERS.has(userSeg.toLowerCase())) return full;
    homePaths += 1;
    return `${prefix}<USER>`;
  });

  text = text.replace(HOME_PATH_UNIX_RE, (full, prefix: string, userSeg: string) => {
    if (ALLOWED_HOME_PLACEHOLDERS.has(userSeg.toLowerCase())) return full;
    homePaths += 1;
    return `${prefix}<USER>`;
  });

  text = text.replace(PRIVATE_IPV4_RE, () => {
    privateIps += 1;
    return '<PRIVATE_IP>';
  });

  return { text, counts: { homePaths, privateIps } };
}

function isBinaryBuffer(buf: Uint8Array): boolean {
  const sampleLen = Math.min(buf.length, 8192);
  for (let i = 0; i < sampleLen; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function isWithinRoot(canonicalRoot: string, canonicalTarget: string): boolean {
  const rel = path.relative(canonicalRoot, canonicalTarget);
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

function loadGitTrackedSet(canonicalRoot: string): { isGitRepo: boolean; tracked: Set<string> } {
  try {
    const topRaw = execFileSync('git', ['-C', canonicalRoot, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8',
      timeout: 5_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!topRaw) return { isGitRepo: false, tracked: new Set() };
    const repoTop = canonicalizePath(topRaw);

    const out = execFileSync('git', ['-C', repoTop, 'ls-files', '-z'], {
      encoding: 'buffer',
      timeout: 10_000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const tracked = new Set<string>();
    const rawStr = out.toString('utf8');
    for (const rel of rawStr.split('\0')) {
      if (!rel) continue;
      const abs = canonicalizePath(path.join(repoTop, rel));
      tracked.add(process.platform === 'win32' ? abs.toLowerCase() : abs);
    }
    return { isGitRepo: true, tracked };
  } catch {
    return { isGitRepo: false, tracked: new Set() };
  }
}

function sha256Hex(data: string | Uint8Array): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function fenceLanguageFor(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  const map: Record<string, string> = {
    '.ts': 'ts',
    '.tsx': 'tsx',
    '.js': 'js',
    '.mjs': 'js',
    '.go': 'go',
    '.py': 'python',
    '.json': 'json',
    '.yaml': 'yaml',
    '.yml': 'yaml',
    '.md': 'markdown',
    '.sql': 'sql',
    '.sh': 'bash',
    '.ps1': 'powershell',
    '.alang': 'lisp',
  };
  return map[ext] ?? '';
}

export function createRedactedBundle(opts: BundleOptions): BundleResult {
  const policy = opts.policy ?? loadPolicy();
  const gitTrackedOnly = opts.gitTrackedOnly !== false;
  const policyMaxBytes = Math.min(10 * 1024 * 1024, policy.limits.max_attach_mb * 1024 * 1024);
  const maxBytes =
    typeof opts.maxBytes === 'number' && Number.isFinite(opts.maxBytes) && opts.maxBytes > 0
      ? Math.min(Math.floor(opts.maxBytes), policyMaxBytes)
      : policyMaxBytes;

  if (!opts.rootDir || !opts.rootDir.trim()) {
    return { ok: false, code: 'E_INVALID_ROOT', error: 'rootDir 不得為空。' };
  }
  if (!Array.isArray(opts.files) || opts.files.length === 0) {
    return { ok: false, code: 'E_NO_INPUT_FILES', error: '至少須指定 1 個打包檔案。' };
  }
  if (!opts.outFile || !opts.outFile.trim()) {
    return { ok: false, code: 'E_INVALID_OUT_FILE', error: 'outFile 不得為空。' };
  }

  const canonicalRoot = canonicalizePath(opts.rootDir);
  if (!fs.existsSync(canonicalRoot) || !fs.statSync(canonicalRoot).isDirectory()) {
    return { ok: false, code: 'E_ROOT_NOT_FOUND', error: `找不到工作區根目錄：${opts.rootDir}` };
  }
  if (isConfidentialPath(canonicalRoot, policy)) {
    return {
      ok: false,
      code: 'E_CONFIDENTIAL_WORKSPACE',
      error: '禁止從機密目錄建立外送打包檔。',
    };
  }

  const resolvedOut = path.resolve(opts.outFile);
  const outDir = path.dirname(resolvedOut);
  if (!isSafeOutputDir(outDir, policy) || isConfidentialPath(resolvedOut, policy)) {
    return {
      ok: false,
      code: 'E_UNSAFE_OUT_DIR',
      error: `輸出路徑不安全或位於機密路徑：${opts.outFile}`,
    };
  }

  const gitInfo = gitTrackedOnly ? loadGitTrackedSet(canonicalRoot) : { isGitRepo: false, tracked: new Set<string>() };
  if (gitTrackedOnly && !gitInfo.isGitRepo) {
    return {
      ok: false,
      code: 'E_NOT_GIT_REPO',
      error: 'rootDir 不是 Git 儲存庫；若確認為公開非 Git 目錄，請顯式傳入 --allow-untracked。',
    };
  }

  const seenCanonical = new Set<string>();
  const allFindings: SecretFinding[] = [];
  const entries: BundleFileEntry[] = [];
  const sections: string[] = [];
  const totalRedactions: RedactionCounts = { homePaths: 0, privateIps: 0 };

  for (const rawFile of opts.files) {
    const absCandidate = path.isAbsolute(rawFile) ? rawFile : path.resolve(canonicalRoot, rawFile);
    if (!fs.existsSync(absCandidate)) {
      return { ok: false, code: 'E_FILE_NOT_FOUND', error: `找不到指定檔案：${rawFile}` };
    }
    const canonicalFile = canonicalizePath(absCandidate);
    if (!isWithinRoot(canonicalRoot, canonicalFile)) {
      return {
        ok: false,
        code: 'E_PATH_ESCAPE',
        error: `檔案（或符號連結目標）逃逸出工作區根目錄：${rawFile}`,
      };
    }
    if (isConfidentialPath(canonicalFile, policy)) {
      return {
        ok: false,
        code: 'E_CONFIDENTIAL_FILE',
        error: `檔案命中機密路徑黑名單：${rawFile}`,
      };
    }

    const stat = fs.statSync(canonicalFile);
    if (!stat.isFile()) {
      return { ok: false, code: 'E_NOT_A_FILE', error: `目標不是一般檔案：${rawFile}` };
    }

    const normKey = process.platform === 'win32' ? canonicalFile.toLowerCase() : canonicalFile;
    if (seenCanonical.has(normKey)) continue;
    seenCanonical.add(normKey);

    if (gitTrackedOnly && !gitInfo.tracked.has(normKey)) {
      return {
        ok: false,
        code: 'E_UNTRACKED_FILE',
        error: `檔案未被 Git 追蹤（防誤送 .env.local 或臨時密鑰檔）：${path.relative(canonicalRoot, canonicalFile)}`,
      };
    }

    const buf = fs.readFileSync(canonicalFile);
    if (isBinaryBuffer(buf)) {
      return {
        ok: false,
        code: 'E_BINARY_FILE_FORBIDDEN',
        error: `禁止將二進位檔打包進文字審查束：${path.relative(canonicalRoot, canonicalFile)}`,
      };
    }

    const rawText = buf.toString('utf8');
    const relPath = path.relative(canonicalRoot, canonicalFile).replace(/\\/g, '/');
    const findings = scanContentForSecrets(rawText, relPath);
    if (findings.length > 0) {
      allFindings.push(...findings);
      continue;
    }

    const { text: redactedText, counts } = redactBenignLocalMetadata(rawText);
    totalRedactions.homePaths += counts.homePaths;
    totalRedactions.privateIps += counts.privateIps;

    const fileBytes = Buffer.byteLength(redactedText, 'utf8');
    entries.push({
      relPath,
      bytes: fileBytes,
      sha256: sha256Hex(redactedText),
    });

    const lang = fenceLanguageFor(relPath);
    // Use 4-backtick fence if content contains triple backticks
    const fence = redactedText.includes('```') ? '````' : '```';
    sections.push(
      `## File: \`${relPath}\` (${fileBytes} bytes)\n\n${fence}${lang}\n${redactedText.replace(/\r\n/g, '\n').trimEnd()}\n${fence}\n`,
    );
  }

  // Fail-Closed: if any file triggered secret findings, refuse to write bundle.
  if (allFindings.length > 0) {
    return {
      ok: false,
      code: 'E_SECRET_DETECTED',
      error: `偵測到 ${allFindings.length} 處疑似密鑰或敏感憑證，已強制中止打包（Fail-Closed，未寫出任何檔案）。`,
      findings: allFindings,
    };
  }

  const header = [
    `# ${opts.title?.trim() || 'Sanitized Context Bundle'}`,
    '',
    `- Files: ${entries.length}`,
    `- Redactions: homePaths=${totalRedactions.homePaths}, privateIps=${totalRedactions.privateIps}`,
    `- Policy: Fail-Closed Secret Scan + Git-Tracked=${gitTrackedOnly}`,
    '',
    '---',
    '',
  ].join('\n');

  const bundleContent = header + sections.join('\n');
  const totalBytes = Buffer.byteLength(bundleContent, 'utf8');
  if (totalBytes > maxBytes) {
    return {
      ok: false,
      code: 'E_BUNDLE_TOO_LARGE',
      error: `打包體積 ${totalBytes} bytes 超過上限 ${maxBytes} bytes。請縮小檔案範圍或拆分打包。`,
    };
  }

  const bundleSha256 = sha256Hex(bundleContent);
  const manifestPath = opts.manifestFile
    ? path.resolve(opts.manifestFile)
    : `${resolvedOut}.manifest.json`;

  const manifest: BundleManifest = {
    version: '1.0',
    createdAt: new Date().toISOString(),
    bundlePath: resolvedOut,
    bundleSha256,
    totalBytes,
    fileCount: entries.length,
    gitTrackedOnly,
    redactions: totalRedactions,
    files: entries,
  };

  fs.mkdirSync(outDir, { recursive: true });
  writeFileAtomic(resolvedOut, bundleContent);
  writeFileAtomic(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  return {
    ok: true,
    bundlePath: resolvedOut,
    manifestPath,
    bundleSha256,
    totalBytes,
    fileCount: entries.length,
    redactions: totalRedactions,
    files: entries,
  };
}

export function verifyBundleManifest(manifestPath: string): VerifyBundleResult {
  const resolvedManifest = path.resolve(manifestPath);
  if (!fs.existsSync(resolvedManifest)) {
    return { ok: false, code: 'E_MANIFEST_NOT_FOUND', error: `找不到 Manifest：${manifestPath}` };
  }
  let manifest: BundleManifest;
  try {
    manifest = JSON.parse(
      fs.readFileSync(resolvedManifest, 'utf8').replace(/^\uFEFF/, ''),
    ) as BundleManifest;
  } catch (err) {
    return { ok: false, code: 'E_INVALID_MANIFEST', error: `Manifest JSON 解析失敗：${String(err)}` };
  }

  if (!manifest.bundlePath || !manifest.bundleSha256) {
    return { ok: false, code: 'E_INVALID_MANIFEST', error: 'Manifest 缺少必要欄位 bundlePath/bundleSha256。' };
  }

  if (!fs.existsSync(manifest.bundlePath)) {
    return {
      ok: false,
      code: 'E_BUNDLE_MISSING',
      error: `Manifest 指向的打包檔不存在：${manifest.bundlePath}`,
      bundlePath: manifest.bundlePath,
    };
  }

  const raw = fs.readFileSync(manifest.bundlePath);
  const actualSha = sha256Hex(raw);
  if (actualSha !== manifest.bundleSha256 || raw.length !== manifest.totalBytes) {
    return {
      ok: false,
      code: 'E_BUNDLE_TOCTOU_MISMATCH',
      error: '打包檔自建立後已被修改（SHA-256 或位元組數不符），已阻斷外送。',
      bundlePath: manifest.bundlePath,
      expectedSha256: manifest.bundleSha256,
      actualSha256: actualSha,
      totalBytes: raw.length,
    };
  }

  return {
    ok: true,
    bundlePath: manifest.bundlePath,
    expectedSha256: manifest.bundleSha256,
    actualSha256: actualSha,
    totalBytes: raw.length,
  };
}
