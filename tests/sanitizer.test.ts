import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildArtifactMarkdown,
  buildUntrustedPreview,
  safeSlug,
  sanitizeMarkdown,
  sha256Hex,
  writeValidatedArtifact,
} from '../src/sanitizer.ts';
import { loadPolicy } from '../src/policy.ts';

test('sanitizeMarkdown：清除 script、iframe、零寬字元與控制字元並記錄 warning', () => {
  const dirty = 'Hello\u200B World\u0007\r\n<script>alert(1)</script><iframe src="x"></iframe>\nLine 2   ';
  const res = sanitizeMarkdown(dirty);
  assert.equal(res.cleanText, 'Hello World\n\nLine 2');
  assert.ok(res.warnings.includes('STRIPPED_SCRIPT_TAG'));
  assert.ok(res.warnings.includes('STRIPPED_IFRAME_TAG'));
  assert.ok(res.warnings.includes('STRIPPED_ZERO_WIDTH_OR_BIDI_CHARS'));
  assert.ok(res.warnings.includes('STRIPPED_CONTROL_CHARS'));
});

test('safeSlug：處理非 ASCII 與特殊字元', () => {
  assert.equal(safeSlug('Node.js 24 WebSocket Guide!!'), 'node-js-24-websocket-guide');
  assert.equal(safeSlug('純中文提示詞'), 'gemini-task');
});

test('buildArtifactMarkdown 與 buildUntrustedPreview：包含不可信資料標記與 YAML 安全跳脫', () => {
  const md = buildArtifactMarkdown(
    {
      capturedAt: '2026-12-15T05:00:00.000Z',
      mode: 'chat',
      pageUrl: 'https://gemini.google.com/app',
      promptSha256: sha256Hex('hi'),
      contentSha256: sha256Hex('body'),
      downloadedFiles: ['img_01.png'],
      warnings: ['STRIPPED_SCRIPT_TAG'],
    },
    '# Result\n\nBody text',
  );
  assert.ok(md.includes('trust_level: "untrusted_external_reference"'));
  assert.ok(md.includes('![img_01.png](./img_01.png)'));

  const preview = buildUntrustedPreview('A'.repeat(1500), 100);
  assert.ok(preview.startsWith('[UNTRUSTED_GEMINI_WEB_OUTPUT'));
  assert.ok(preview.includes('[truncated, see mdPath for full content]'));
  assert.ok(preview.endsWith('[/UNTRUSTED_GEMINI_WEB_OUTPUT]'));
});

test('writeValidatedArtifact：超過 10 MiB 被 A-Lang output_guard 攔截且不寫檔', () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gw-out-'));
  try {
    const policy = loadPolicy();
    const oversizedImage = new Uint8Array(10_485_761);
    const res = writeValidatedArtifact({
      policy,
      outDir,
      slugBase: 'too-big',
      mode: 'image',
      pageUrl: 'https://gemini.google.com/app',
      promptSha256: sha256Hex('big'),
      cleanMarkdown: 'hi',
      warnings: [],
      images: [{ ext: 'png', bytes: oversizedImage }],
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.ruleErrors?.includes('E_OUTPUT_TOO_LARGE'));
    }
    assert.equal(fs.readdirSync(outDir).length, 0);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
