#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { check_worker_policy } from '../generated/worker_guard.ts';
import { createRedactedBundle, verifyBundleManifest } from './bundler.ts';
import {
  GeminiWorker,
  type GeminiAskRequest,
  type GeminiMode,
  type GeminiModelTier,
  type GeminiSurface,
  type GeminiThinkingLevel,
} from './gemini_adapter.ts';
import { launchCleanLoginChrome, launchIsolatedChrome } from './launcher.ts';
import { loadPolicy, resolveDefaultProfileDir } from './policy.ts';
import { projectReviewReports, type ReviewSeverity } from './projector.ts';

interface ParsedArgs {
  command: string;
  flags: Record<string, string | boolean | string[]>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const command = argv[0] ?? 'help';
  const flags: Record<string, string | boolean | string[]> = {};

  for (let i = 1; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--') || token === '--') continue;
    const eqIdx = token.indexOf('=');
    const rawKey = eqIdx > 2 ? token.slice(2, eqIdx) : token.slice(2);
    const inlineVal = eqIdx > 2 ? token.slice(eqIdx + 1) : undefined;
    const key = rawKey === 'in' ? 'input' : rawKey;

    if (key === 'attach' || key === 'file' || key === 'input') {
      const existing = flags[key];
      const list = Array.isArray(existing) ? existing : [];
      if (inlineVal !== undefined) {
        if (inlineVal.length > 0) list.push(inlineVal);
        flags[key] = list;
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) continue;
      let j = i + 1;
      while (j < argv.length && !argv[j].startsWith('--')) {
        list.push(argv[j]);
        j += 1;
      }
      flags[key] = list;
      i = j - 1;
      continue;
    }

    if (inlineVal !== undefined) {
      flags[key] = inlineVal;
      continue;
    }

    const next = argv[i + 1];
    const hasValue = next !== undefined && !next.startsWith('--');
    if (hasValue) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }

  return { command, flags };
}

function emitJson(obj: unknown, compact: boolean): void {
  process.stdout.write(JSON.stringify(obj, null, compact ? undefined : 2) + '\n');
}

function printHelp(): void {
  const lines = [
    'gemcast CLI — Zero-dep Gemini Web CDP Bridge (Node.js 24 + A-Lang 2.2.1)',
    '',
    '用法：',
    '  node src/cli.ts login [--profile-dir path] [--chrome-path path] [--compact]',
    '  node src/cli.ts launch [--port N] [--profile-dir path] [--chrome-path path] [--compact]',
    '  node src/cli.ts doctor [--compact]',
    '  node src/cli.ts health [--auto-launch] [--compact]',
    '  node src/cli.ts probe [--compact]',
    '  node src/cli.ts policy-check [--compact]',
    '  node src/cli.ts ask (--prompt "..." | --prompt-file path) [--session-key key] [--surface chat|task] [--mode chat|deep_research|image|canvas] [--model default|auto|fast|thinking|pro] [--thinking-level default|low|medium|high] [--attach file ...] [--out dir] [--workspace dir] [--new-chat] [--auto-confirm-research] [--timeout-ms N] [--compact]',
    '  node src/cli.ts batch --file tasks.json [--concurrency 1..3] [--compact]',
    '  node src/cli.ts export [--scope latest|all] [--session-key key] [--out dir] [--workspace dir] [--compact]',
    '  node src/cli.ts bundle --root dir --out bundle.md --file path [path ...] [--allow-untracked] [--max-bytes N] [--title "..."] [--compact]',
    '  node src/cli.ts bundle-verify --manifest bundle.md.manifest.json [--compact]',
    '  node src/cli.ts project (--input|--in) report.md [report2.md ...] [--out triage.json] [--min-severity CRITICAL|HIGH|MEDIUM|LOW|INFO] [--max-items N] [--max-bytes N] [--compact]',
  ];
  process.stdout.write(lines.join('\n') + '\n');
}

async function main(): Promise<void> {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const compact = flags.compact === true;

  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    process.exitCode = 0;
    return;
  }

  if (command === 'policy-check') {
    const policy = loadPolicy();
    const check = check_worker_policy(policy.limits);
    emitJson(
      {
        ok: check.ok,
        cdp: `${policy.cdpHost}:${policy.cdpPort}`,
        isolatedProfileDir: resolveDefaultProfileDir(policy),
        allowedOrigins: policy.allowedOrigins,
        limits: policy.limits,
        confidentialPathPatterns: policy.confidentialPathPatterns,
        confidentialFilePatterns: policy.confidentialFilePatterns,
      },
      compact,
    );
    process.exitCode = check.ok ? 0 : 1;
    return;
  }

  if (command === 'login') {
    const policy = loadPolicy();
    const profileDir =
      typeof flags['profile-dir'] === 'string'
        ? path.resolve(flags['profile-dir'])
        : resolveDefaultProfileDir(policy);
    const chromePath =
      typeof flags['chrome-path'] === 'string' ? flags['chrome-path'] : undefined;
    const res = await launchCleanLoginChrome({
      policy,
      profileDir,
      chromePath,
    });
    emitJson(res, compact);
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  if (command === 'launch') {
    const policy = loadPolicy();
    const profileDir =
      typeof flags['profile-dir'] === 'string'
        ? path.resolve(flags['profile-dir'])
        : resolveDefaultProfileDir(policy);
    let port = policy.cdpPort;
    if (flags.port !== undefined) {
      const parsedPort = typeof flags.port === 'string' ? Number(flags.port) : NaN;
      if (!Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65535) {
        emitJson(
          {
            ok: false,
            status: 'BLOCKED',
            code: 'E_POLICY_INVALID_PORT',
            details: `--port 必須為 0（自動臨時埠）或 1..65535 的整數（收到：${String(flags.port)}）`,
          },
          compact,
        );
        process.exitCode = 1;
        return;
      }
      port = parsedPort;
    }
    const chromePath =
      typeof flags['chrome-path'] === 'string' ? flags['chrome-path'] : undefined;
    const res = await launchIsolatedChrome({
      policy,
      profileDir,
      port,
      chromePath,
    });
    emitJson(res, compact);
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  if (command === 'bundle') {
    const rootDir = typeof flags.root === 'string' ? flags.root : process.cwd();
    const outFile = typeof flags.out === 'string' ? flags.out : '';
    const files = Array.isArray(flags.file)
      ? flags.file
      : typeof flags.file === 'string'
        ? [flags.file]
        : [];
    const maxBytes =
      typeof flags['max-bytes'] === 'string' && Number.isFinite(Number(flags['max-bytes']))
        ? Number(flags['max-bytes'])
        : undefined;
    const res = createRedactedBundle({
      rootDir,
      files,
      outFile,
      manifestFile: typeof flags.manifest === 'string' ? flags.manifest : undefined,
      gitTrackedOnly: flags['allow-untracked'] !== true,
      maxBytes,
      title: typeof flags.title === 'string' ? flags.title : undefined,
    });
    emitJson(res, compact);
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  if (command === 'bundle-verify') {
    const manifestPath = typeof flags.manifest === 'string' ? flags.manifest : '';
    const res = verifyBundleManifest(manifestPath);
    emitJson(res, compact);
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  if (command === 'project') {
    const inputFiles = Array.isArray(flags.input)
      ? flags.input
      : typeof flags.input === 'string'
        ? [flags.input]
        : [];
    const rawMin = typeof flags['min-severity'] === 'string' ? flags['min-severity'].toUpperCase() : 'HIGH';
    const minSeverity: ReviewSeverity =
      rawMin === 'CRITICAL' || rawMin === 'HIGH' || rawMin === 'MEDIUM' || rawMin === 'LOW' || rawMin === 'INFO'
        ? rawMin
        : 'HIGH';
    const maxItems =
      typeof flags['max-items'] === 'string' && Number.isFinite(Number(flags['max-items']))
        ? Number(flags['max-items'])
        : undefined;
    const maxOutputBytes =
      typeof flags['max-bytes'] === 'string' && Number.isFinite(Number(flags['max-bytes']))
        ? Number(flags['max-bytes'])
        : undefined;
    const res = projectReviewReports({
      inputFiles,
      outFile: typeof flags.out === 'string' ? flags.out : undefined,
      minSeverity,
      maxItems,
      maxOutputBytes,
    });
    emitJson(res, compact);
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  const worker = new GeminiWorker();

  if (command === 'doctor') {
    const res = await worker.doctor();
    emitJson(res, compact);
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  if (command === 'health') {
    const res = await worker.checkHealth({ autoLaunch: flags['auto-launch'] === true });
    emitJson(res, compact);
    if (res.status === 'READY') process.exitCode = 0;
    else if (res.status === 'NEED_HUMAN_AUTH') process.exitCode = 2;
    else process.exitCode = 1;
    return;
  }

  if (command === 'probe') {
    const res = await worker.probeSelectors();
    emitJson(res, compact);
    process.exitCode = res.ok ? 0 : 1;
    return;
  }

  if (command === 'ask') {
    let prompt = typeof flags.prompt === 'string' ? flags.prompt : '';
    if (!prompt && typeof flags['prompt-file'] === 'string') {
      prompt = fs.readFileSync(path.resolve(flags['prompt-file']), 'utf8');
    }
    if (!prompt) {
      emitJson({ status: 'ERROR', error: '請提供 --prompt 或 --prompt-file' }, compact);
      process.exitCode = 1;
      return;
    }

    const rawMode = typeof flags.mode === 'string' ? flags.mode : 'chat';
    const mode: GeminiMode =
      rawMode === 'deep_research' || rawMode === 'image' || rawMode === 'canvas'
        ? rawMode
        : 'chat';
    const surface: GeminiSurface | undefined =
      flags.surface === 'chat' || flags.surface === 'task' ? flags.surface : undefined;
    const model: GeminiModelTier | undefined =
      flags.model === 'default' ||
      flags.model === 'auto' ||
      flags.model === 'fast' ||
      flags.model === 'thinking' ||
      flags.model === 'pro'
        ? flags.model
        : undefined;
    const thinkingLevel: GeminiThinkingLevel | undefined =
      flags['thinking-level'] === 'default' ||
      flags['thinking-level'] === 'low' ||
      flags['thinking-level'] === 'medium' ||
      flags['thinking-level'] === 'high'
        ? flags['thinking-level']
        : undefined;
    const attachPaths = Array.isArray(flags.attach) ? flags.attach : [];
    const timeoutMs =
      typeof flags['timeout-ms'] === 'string' ? Number(flags['timeout-ms']) : undefined;

    const res = await worker.ask({
      prompt,
      sessionKey: typeof flags['session-key'] === 'string' ? flags['session-key'] : undefined,
      surface,
      mode,
      model,
      thinkingLevel,
      attachPaths,
      outDir: typeof flags.out === 'string' ? flags.out : undefined,
      workspacePath: typeof flags.workspace === 'string' ? flags.workspace : undefined,
      newChat: flags['new-chat'] === true,
      autoConfirmResearchPlan: flags['auto-confirm-research'] === true,
      timeoutMs: typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) ? timeoutMs : undefined,
    });
    emitJson(res, compact);
    if (res.status === 'COMPLETED') process.exitCode = 0;
    else if (res.status === 'NEED_HUMAN_AUTH' || res.status === 'AWAITING_PLAN_CONFIRMATION') {
      process.exitCode = 2;
    } else {
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'batch') {
    const batchFile = Array.isArray(flags.file) ? flags.file[0] : flags.file;
    if (typeof batchFile !== 'string') {
      emitJson({ status: 'ERROR', error: '請提供 --file tasks.json（JSON 陣列）' }, compact);
      process.exitCode = 1;
      return;
    }
    const rawTasks = JSON.parse(
      fs.readFileSync(path.resolve(batchFile), 'utf8').replace(/^\uFEFF/, ''),
    ) as GeminiAskRequest[];
    if (!Array.isArray(rawTasks) || rawTasks.length === 0) {
      emitJson({ status: 'ERROR', error: 'tasks.json 必須為非空陣列' }, compact);
      process.exitCode = 1;
      return;
    }
    const concurrency =
      typeof flags.concurrency === 'string' ? Number(flags.concurrency) : 3;
    const res = await worker.askBatch(
      rawTasks,
      Number.isFinite(concurrency) ? concurrency : 3,
    );
    emitJson(res, compact);
    process.exitCode = res.status === 'COMPLETED' ? 0 : 1;
    return;
  }

  if (command === 'export') {
    const scope = flags.scope === 'all' ? 'all' : 'latest';
    const res = await worker.exportCurrent({
      scope,
      sessionKey: typeof flags['session-key'] === 'string' ? flags['session-key'] : undefined,
      outDir: typeof flags.out === 'string' ? flags.out : undefined,
      workspacePath: typeof flags.workspace === 'string' ? flags.workspace : undefined,
    });
    emitJson(res, compact);
    if (res.status === 'COMPLETED') process.exitCode = 0;
    else if (res.status === 'NEED_HUMAN_AUTH') process.exitCode = 2;
    else process.exitCode = 1;
    return;
  }

  emitJson({ status: 'ERROR', error: `未知子命令：${command}` }, compact);
  process.exitCode = 1;
}

main().catch((err) => {
  process.stderr.write(`[gemcast cli] ${String(err)}\n`);
  process.exit(1);
});
