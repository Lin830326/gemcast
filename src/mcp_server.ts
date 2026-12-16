#!/usr/bin/env node
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import {
  GeminiWorker,
  type GeminiAskRequest,
  type GeminiExportRequest,
  type GeminiMode,
  type GeminiModelTier,
  type GeminiProgressInfo,
  type GeminiSurface,
  type GeminiThinkingLevel,
} from './gemini_adapter.ts';

export const MCP_SERVER_NAME = 'gemini-cdp-chrome-mcp';
export const MCP_SERVER_VERSION = '0.2.0';
export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;

export const MCP_TOOLS = [
  {
    name: 'gemini_health',
    description:
      '檢查專屬隔離 Chrome Profile、CDP 端點 GUID 身分驗證、與桌面版 Gemini 隔離狀態、gemini.google.com 分頁是否就緒，以及本機最近 60 分鐘的剩餘派工次數。此數字不代表 Google 帳戶額度。',
    inputSchema: {
      type: 'object',
      properties: {
        autoLaunch: {
          type: 'boolean',
          description: '選填：隔離 Chrome 離線時是否自動啟動（預設 false）',
        },
      },
    },
  },
  {
    name: 'gemini_ask',
    description:
      '透過本機 CDP 將提示詞與指定附件送到隔離 Chrome 中的 Gemini 網頁版（經 A-Lang Z3 安全閘門把關，禁止外送 .env/.pem/.key/.ssh 等資安敏感路徑與憑證檔案），將回覆 Markdown 與生成圖片落盤至 outDir 並回傳檔案路徑與精簡預覽。',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: '派發給網頁版 Gemini 的提示詞（1~32000 字元）',
        },
        sessionKey: {
          type: 'string',
          description: '選填：具名分頁槽位鍵（同鍵會複用同一個 Gemini 分頁，不同鍵自動分配獨立分頁互不干擾）',
        },
        surface: {
          type: 'string',
          enum: ['chat', 'task'],
          description: '選填：切換網頁版「對話（chat）」或「任務（task）」分頁模式',
        },
        mode: {
          type: 'string',
          enum: ['chat', 'deep_research', 'image', 'canvas'],
          description: '工具模式（預設 chat）',
        },
        model: {
          type: 'string',
          enum: ['default', 'auto', 'fast', 'thinking', 'pro'],
          description: '選填：切換網頁版模型（default=沿用目前、auto=自動、fast=Hydrogen/快速、thinking=Neon/深入分析、pro=Carbon/複雜任務）',
        },
        thinkingLevel: {
          type: 'string',
          enum: ['default', 'low', 'medium', 'high'],
          description: '選填：思考程度（default / low / medium / high）',
        },
        attachPaths: {
          type: 'array',
          items: { type: 'string' },
          description: '選填：欲上傳的本機檔案路徑清單（最多 5 個，單檔 <= 10 MB；自動封鎖 .env/.pem/.key 等憑證檔）',
        },
        outDir: {
          type: 'string',
          description: '選填：產出 .md 與圖片的目錄（預設 ./out）',
        },
        workspacePath: {
          type: 'string',
          description: '選填：來源工作區路徑，用於 A-Lang 資安敏感路徑與憑證檔案檢查',
        },
        newChat: {
          type: 'boolean',
          description: '選填：派工前是否開新對話（預設 false）',
        },
        autoConfirmResearchPlan: {
          type: 'boolean',
          description: '選填：deep_research 模式下是否自動點擊開始研究按鈕（預設 false）',
        },
        timeoutMs: {
          type: 'integer',
          description: '選填：等待生成完成的逾時毫秒數',
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'gemini_ask_batch',
    description:
      '在多個獨立 Gemini 分頁上平行執行多個派工任務（硬上限 3 併發、自動分頁槽位鎖定互不串台），全部落盤至 outDir 並一次回傳結果陣列。',
    inputSchema: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          description: '欲平行派工的任務清單（每筆結構同 gemini_ask 參數）',
          items: {
            type: 'object',
            properties: {
              prompt: { type: 'string' },
              sessionKey: { type: 'string' },
              surface: { type: 'string', enum: ['chat', 'task'] },
              mode: { type: 'string', enum: ['chat', 'deep_research', 'image', 'canvas'] },
              model: { type: 'string', enum: ['default', 'auto', 'fast', 'thinking', 'pro'] },
              thinkingLevel: { type: 'string', enum: ['default', 'low', 'medium', 'high'] },
              attachPaths: { type: 'array', items: { type: 'string' } },
              outDir: { type: 'string' },
              workspacePath: { type: 'string' },
              newChat: { type: 'boolean' },
              timeoutMs: { type: 'integer' },
            },
            required: ['prompt'],
          },
        },
        maxConcurrency: {
          type: 'integer',
          minimum: 1,
          maximum: 3,
          description: '最大併發分頁數（1~3，預設 3）',
        },
      },
      required: ['tasks'],
    },
  },
  {
    name: 'gemini_export_current',
    description:
      '不送出新提示詞，直接收割目前隔離 Chrome 的 gemini.google.com 分頁回覆（latest 或 all）與圖片至本機 .md 檔案。',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['latest', 'all'],
          description: '擷取最新一則回覆（latest）或整段對話（all），預設 latest',
        },
        sessionKey: {
          type: 'string',
          description: '選填：指定要收割的具名分頁槽位鍵',
        },
        outDir: {
          type: 'string',
          description: '選填：輸出目錄（預設 ./out）',
        },
        workspacePath: {
          type: 'string',
          description: '選填：來源工作區路徑，用於機密路徑檢查',
        },
      },
    },
  },
  {
    name: 'gemini_probe',
    description:
      '唯讀診斷目前 gemini.google.com 分頁與 config/selectors.json 的元素命中狀態，方便網頁改版後快速校正。',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface McpCallContext {
  signal?: AbortSignal;
  onProgress?: (info: GeminiProgressInfo) => void;
}

export async function handleMcpMessage(
  msg: JsonRpcRequest,
  worker: GeminiWorker,
  ctx: McpCallContext = {},
): Promise<JsonRpcResponse | null> {
  const method = typeof msg.method === 'string' ? msg.method : '';
  const reqId = msg.id ?? null;

  if (method === 'notifications/initialized' || method.startsWith('notifications/')) {
    return null;
  }

  if (method === 'initialize') {
    const requestedVersion =
      msg.params && typeof msg.params.protocolVersion === 'string'
        ? msg.params.protocolVersion
        : '';
    const negotiated = (SUPPORTED_MCP_PROTOCOL_VERSIONS as readonly string[]).includes(
      requestedVersion,
    )
      ? requestedVersion
      : MCP_PROTOCOL_VERSION;
    return {
      jsonrpc: '2.0',
      id: reqId,
      result: {
        protocolVersion: negotiated,
        capabilities: { tools: {} },
        serverInfo: {
          name: MCP_SERVER_NAME,
          version: MCP_SERVER_VERSION,
        },
      },
    };
  }

  if (method === 'ping') {
    return { jsonrpc: '2.0', id: reqId, result: {} };
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id: reqId,
      result: { tools: MCP_TOOLS },
    };
  }

  if (method === 'tools/call') {
    const params =
      msg.params && typeof msg.params === 'object' ? msg.params : {};
    const toolName = typeof params.name === 'string' ? params.name : '';
    const args =
      params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};

    try {
      let payload: unknown;
      let isError = false;

      if (toolName === 'gemini_health') {
        payload = await worker.checkHealth({ autoLaunch: args.autoLaunch === true });
      } else if (toolName === 'gemini_probe') {
        payload = await worker.probeSelectors();
      } else if (toolName === 'gemini_ask') {
        if (typeof args.prompt !== 'string') {
          return {
            jsonrpc: '2.0',
            id: reqId,
            error: { code: -32602, message: 'Invalid params: prompt must be a string' },
          };
        }
        const askReq: GeminiAskRequest = {
          prompt: args.prompt,
          sessionKey: typeof args.sessionKey === 'string' ? args.sessionKey : undefined,
          surface:
            args.surface === 'chat' || args.surface === 'task'
              ? (args.surface as GeminiSurface)
              : undefined,
          mode:
            args.mode === 'chat' ||
            args.mode === 'deep_research' ||
            args.mode === 'image' ||
            args.mode === 'canvas'
              ? (args.mode as GeminiMode)
              : undefined,
          model:
            args.model === 'default' ||
            args.model === 'auto' ||
            args.model === 'fast' ||
            args.model === 'thinking' ||
            args.model === 'pro'
              ? (args.model as GeminiModelTier)
              : undefined,
          thinkingLevel:
            args.thinkingLevel === 'default' ||
            args.thinkingLevel === 'low' ||
            args.thinkingLevel === 'medium' ||
            args.thinkingLevel === 'high'
              ? (args.thinkingLevel as GeminiThinkingLevel)
              : undefined,
          attachPaths: Array.isArray(args.attachPaths)
            ? args.attachPaths.map((x) => String(x))
            : undefined,
          outDir: typeof args.outDir === 'string' ? args.outDir : undefined,
          workspacePath: typeof args.workspacePath === 'string' ? args.workspacePath : undefined,
          newChat: typeof args.newChat === 'boolean' ? args.newChat : undefined,
          autoConfirmResearchPlan:
            typeof args.autoConfirmResearchPlan === 'boolean'
              ? args.autoConfirmResearchPlan
              : undefined,
          timeoutMs: typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined,
          signal: ctx.signal,
          onProgress: ctx.onProgress,
        };
        const res = await worker.ask(askReq);
        payload = res;
        isError = res.status === 'BLOCKED' || res.status === 'ERROR';
      } else if (toolName === 'gemini_ask_batch') {
        if (!Array.isArray(args.tasks) || args.tasks.length === 0) {
          return {
            jsonrpc: '2.0',
            id: reqId,
            error: { code: -32602, message: 'Invalid params: tasks must be a non-empty array' },
          };
        }
        const parsedTasks: GeminiAskRequest[] = [];
        for (const rawTask of args.tasks) {
          if (!rawTask || typeof rawTask !== 'object' || typeof (rawTask as Record<string, unknown>).prompt !== 'string') {
            return {
              jsonrpc: '2.0',
              id: reqId,
              error: { code: -32602, message: 'Invalid params: each task must have a string prompt' },
            };
          }
          const t = rawTask as Record<string, unknown>;
          parsedTasks.push({
            prompt: t.prompt as string,
            sessionKey: typeof t.sessionKey === 'string' ? t.sessionKey : undefined,
            surface: t.surface === 'chat' || t.surface === 'task' ? (t.surface as GeminiSurface) : undefined,
            mode:
              t.mode === 'chat' || t.mode === 'deep_research' || t.mode === 'image' || t.mode === 'canvas'
                ? (t.mode as GeminiMode)
                : undefined,
            model:
              t.model === 'default' || t.model === 'auto' || t.model === 'fast' || t.model === 'thinking' || t.model === 'pro'
                ? (t.model as GeminiModelTier)
                : undefined,
            thinkingLevel:
              t.thinkingLevel === 'default' || t.thinkingLevel === 'low' || t.thinkingLevel === 'medium' || t.thinkingLevel === 'high'
                ? (t.thinkingLevel as GeminiThinkingLevel)
                : undefined,
            attachPaths: Array.isArray(t.attachPaths) ? t.attachPaths.map((x) => String(x)) : undefined,
            outDir: typeof t.outDir === 'string' ? t.outDir : undefined,
            workspacePath: typeof t.workspacePath === 'string' ? t.workspacePath : undefined,
            newChat: typeof t.newChat === 'boolean' ? t.newChat : undefined,
            timeoutMs: typeof t.timeoutMs === 'number' ? t.timeoutMs : undefined,
          });
        }
        const maxConcurrency = typeof args.maxConcurrency === 'number' ? args.maxConcurrency : 3;
        const res = await worker.askBatch(parsedTasks, maxConcurrency, {
          signal: ctx.signal,
          onProgress: ctx.onProgress,
        });
        payload = res;
        isError = res.status === 'FAILED';
      } else if (toolName === 'gemini_export_current') {
        const exportReq: GeminiExportRequest = {
          scope: args.scope === 'all' ? 'all' : 'latest',
          sessionKey: typeof args.sessionKey === 'string' ? args.sessionKey : undefined,
          outDir: typeof args.outDir === 'string' ? args.outDir : undefined,
          workspacePath: typeof args.workspacePath === 'string' ? args.workspacePath : undefined,
        };
        const res = await worker.exportCurrent(exportReq);
        payload = res;
        isError = res.status === 'BLOCKED' || res.status === 'ERROR';
      } else {
        return {
          jsonrpc: '2.0',
          id: reqId,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ ok: false, error: `unknown_tool:${toolName}` }) }],
            isError: true,
          },
        };
      }

      return {
        jsonrpc: '2.0',
        id: reqId,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          isError,
        },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id: reqId,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify({ status: 'ERROR', error: String(err) }),
            },
          ],
          isError: true,
        },
      };
    }
  }

  if (msg.id === undefined) {
    return null;
  }

  return {
    jsonrpc: '2.0',
    id: reqId,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

export async function serveStdio(
  worker: GeminiWorker,
  opts: {
    input?: NodeJS.ReadableStream;
    output?: NodeJS.WritableStream;
    heartbeatMs?: number;
  } = {},
): Promise<void> {
  const input = opts.input ?? process.stdin;
  const output = opts.output ?? process.stdout;
  const heartbeatMs = opts.heartbeatMs ?? 3_000;

  const writeJsonLine = (obj: unknown): void => {
    output.write(JSON.stringify(obj) + '\n');
  };

  const inFlight = new Map<string, { controller: AbortController; promise: Promise<void> }>();

  const abortAll = (): void => {
    for (const entry of inFlight.values()) {
      entry.controller.abort();
    }
  };
  const onSignal = (): void => {
    abortAll();
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  const rl = readline.createInterface({
    input,
    crlfDelay: Infinity,
  });

  try {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let msg: JsonRpcRequest;
      try {
        msg = JSON.parse(trimmed) as JsonRpcRequest;
      } catch (err) {
        writeJsonLine({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32700, message: `Parse error: ${String(err)}` },
        });
        continue;
      }

      const method = typeof msg.method === 'string' ? msg.method : '';

      // Handle client cancellation immediately without waiting for any in-flight tool call
      if (method === 'notifications/cancelled') {
        const cancelId = msg.params?.requestId;
        if (cancelId !== undefined && cancelId !== null) {
          const entry = inFlight.get(String(cancelId));
          if (entry) {
            entry.controller.abort();
            inFlight.delete(String(cancelId));
          }
        }
        continue;
      }

      // Fast control-plane methods execute immediately and never wait behind long tool calls
      if (method !== 'tools/call') {
        try {
          const resp = await handleMcpMessage(msg, worker);
          if (resp !== null) {
            writeJsonLine(resp);
          }
        } catch (err) {
          process.stderr.write(`[gemini-cdp-chrome-mcp] unhandled error: ${String(err)}\n`);
          if (msg.id !== undefined) {
            writeJsonLine({
              jsonrpc: '2.0',
              id: msg.id ?? null,
              error: { code: -32603, message: `Internal error: ${String(err)}` },
            });
          }
        }
        continue;
      }

      // tools/call: dispatch concurrently with AbortController & optional progress heartbeats
      const controller = new AbortController();
      const key = msg.id !== undefined && msg.id !== null ? String(msg.id) : null;
      const meta =
        msg.params && typeof msg.params._meta === 'object' && msg.params._meta !== null
          ? (msg.params._meta as Record<string, unknown>)
          : undefined;
      const progressToken = meta?.progressToken;
      let progressSeq = 0;

      const emitProgress = (info: GeminiProgressInfo): void => {
        if (progressToken === undefined || controller.signal.aborted) return;
        progressSeq = Math.max(progressSeq + 1, info.progress);
        writeJsonLine({
          jsonrpc: '2.0',
          method: 'notifications/progress',
          params: {
            progressToken,
            progress: progressSeq,
            ...(typeof info.total === 'number' ? { total: info.total } : {}),
            message: info.message,
          },
        });
      };

      const heartbeatTimer =
        progressToken !== undefined
          ? setInterval(() => {
              emitProgress({ progress: progressSeq + 1, message: 'gemini-cdp-chrome-mcp 執行中...' });
            }, heartbeatMs)
          : null;
      heartbeatTimer?.unref?.();

      const taskPromise = (async () => {
        try {
          const resp = await handleMcpMessage(msg, worker, {
            signal: controller.signal,
            onProgress: progressToken !== undefined ? emitProgress : undefined,
          });
          if (resp !== null && !controller.signal.aborted) {
            writeJsonLine(resp);
          }
        } catch (err) {
          process.stderr.write(`[gemini-cdp-chrome-mcp] unhandled error: ${String(err)}\n`);
          if (msg.id !== undefined && !controller.signal.aborted) {
            writeJsonLine({
              jsonrpc: '2.0',
              id: msg.id ?? null,
              error: { code: -32603, message: `Internal error: ${String(err)}` },
            });
          }
        } finally {
          if (heartbeatTimer) clearInterval(heartbeatTimer);
          if (key !== null) inFlight.delete(key);
        }
      })();

      if (key !== null) {
        inFlight.set(key, { controller, promise: taskPromise });
      }
    }

    await Promise.allSettled(Array.from(inFlight.values(), (entry) => entry.promise));
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
  }
}

const isMain =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  try {
    const worker = new GeminiWorker();
    await serveStdio(worker);
  } catch (err) {
    process.stderr.write(`[gemini-cdp-chrome-mcp] startup failed: ${String(err)}\n`);
    process.exit(1);
  }
}
