#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PLUGIN_DIR = path.join(ROOT, 'plugin');

function copyDirClean(srcRel, dstRel) {
  const src = path.join(ROOT, srcRel);
  const dst = path.join(PLUGIN_DIR, dstRel);
  if (!fs.existsSync(src)) {
    throw new Error(`Missing source directory: ${srcRel}`);
  }
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true });
}

function copyFileClean(srcRel, dstRel) {
  const src = path.join(ROOT, srcRel);
  const dst = path.join(PLUGIN_DIR, dstRel);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
}

// Assemble self-contained zero-dependency Antigravity plugin runtime inside ./plugin
copyDirClean('src', 'src');
copyDirClean('generated', 'generated');
copyDirClean('config', 'config');
copyDirClean('scripts', 'scripts');
copyFileClean('package.json', 'package.json');

// Remove build-plugin.mjs from runtime plugin/scripts to keep bundle lean
const bundledBuildScript = path.join(PLUGIN_DIR, 'scripts', 'build-plugin.mjs');
if (fs.existsSync(bundledBuildScript)) {
  fs.rmSync(bundledBuildScript, { force: true });
}

// Keep top-level skill/SKILL.md synchronized with plugin skill
const pluginSkill = path.join(PLUGIN_DIR, 'skills', 'gemcast', 'SKILL.md');
const topSkill = path.join(ROOT, 'skill', 'SKILL.md');
if (fs.existsSync(pluginSkill)) {
  fs.copyFileSync(pluginSkill, topSkill);
}

console.log(`Built self-contained Gemcast Antigravity plugin at ${PLUGIN_DIR}`);
