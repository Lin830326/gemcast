import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { PROJECT_ROOT } from '../src/policy.ts';

function collectTsFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts')) {
      out.push(full);
    }
  }
  return out;
}

test('架構純淨度：package.json 必須維持零外部依賴', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8'),
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.deepEqual(pkg.devDependencies ?? {}, {});
});

test('架構純淨度：A-Lang 規格、編譯產物與 CAS 帳本皆須存在', () => {
  assert.equal(fs.existsSync(path.join(PROJECT_ROOT, 'specs', 'worker_guard.alang')), true);
  assert.equal(fs.existsSync(path.join(PROJECT_ROOT, 'generated', 'worker_guard.ts')), true);
  assert.equal(fs.existsSync(path.join(PROJECT_ROOT, '.alang-cas')), true);
});

test('架構純淨度：src/ 與 tests/ 不得匯入任何外部 npm 套件', () => {
  const files = [
    ...collectTsFiles(path.join(PROJECT_ROOT, 'src')),
    ...collectTsFiles(path.join(PROJECT_ROOT, 'tests')),
  ];
  assert.ok(files.length >= 10);

  const importRe = /^\s*import\s+(?:type\s+)?[\s\S]*?\s+from\s+['"]([^'"]+)['"]/gm;
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    let match: RegExpExecArray | null;
    while ((match = importRe.exec(content)) !== null) {
      const spec = match[1];
      const allowed = spec.startsWith('node:') || spec.startsWith('./') || spec.startsWith('../');
      assert.equal(
        allowed,
        true,
        `禁止匯入外部套件 "${spec}"（位於 ${path.relative(PROJECT_ROOT, file)}）`,
      );
    }
  }
});

test('開源完整性：必備文件、跨平台腳本與 CI 工作流皆須存在', () => {
  const required = [
    'LICENSE',
    'SECURITY.md',
    'CONTRIBUTING.md',
    'README.md',
    'docs/translations/README.zh-TW.md',
    'docs/assets/logo.svg',
    'docs/assets/architecture.png',
    'docs/assets/smart-routing.png',
    'docs/assets/security-comparison.png',
    'scripts/start-worker-chrome.ps1',
    'scripts/start-worker-chrome.sh',
    'skill/SKILL.md',
    '.github/workflows/ci.yml',
  ];
  for (const rel of required) {
    assert.equal(fs.existsSync(path.join(PROJECT_ROOT, rel)), true, `缺少開源必要檔案：${rel}`);
  }
});

test('開源衛生檢查：專案檔案不得殘留真實個人家目錄路徑或密鑰特徵', () => {
  const allowedPlaceholders = new Set(['demo', 'example', 'user', '<user>', '<your-user>']);
  const homePathRe = /[A-Za-z]:\\Users\\([^\\/\s"'`]+)|\/(?:Users|home)\/([^\\/\s"'`]+)/gi;
  const secretRe = /\b(?:AIza[0-9A-Za-z_-]{10,}|ghp_[0-9A-Za-z]{20,}|github_pat_[0-9A-Za-z_]{20,}|sk-proj-[0-9A-Za-z_-]{10,})\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;

  const scanRoots = ['src', 'tests', 'config', 'scripts', 'skill', 'specs', '.github'];
  const filesToScan: string[] = [
    path.join(PROJECT_ROOT, 'README.md'),
    path.join(PROJECT_ROOT, 'docs', 'translations', 'README.zh-TW.md'),
    path.join(PROJECT_ROOT, 'SECURITY.md'),
    path.join(PROJECT_ROOT, 'CONTRIBUTING.md'),
    path.join(PROJECT_ROOT, 'package.json'),
  ];

  function walkAll(dir: string): void {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walkAll(full);
      else filesToScan.push(full);
    }
  }
  for (const r of scanRoots) walkAll(path.join(PROJECT_ROOT, r));

  for (const file of filesToScan) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(PROJECT_ROOT, file);

    assert.equal(
      secretRe.test(content),
      false,
      `偵測到疑似密鑰或私鑰特徵（位於 ${rel}）`,
    );

    homePathRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = homePathRe.exec(content)) !== null) {
      const userSeg = (m[1] || m[2] || '').toLowerCase();
      assert.equal(
        allowedPlaceholders.has(userSeg),
        true,
        `偵測到非範例個人家目錄路徑 "${m[0]}"（位於 ${rel}）`,
      );
    }
  }
});
