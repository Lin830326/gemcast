import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { GeminiWorker, type GeminiAskRequest, type GeminiAskResult } from '../src/gemini_adapter.ts';
import { MCP_TOOLS, handleMcpMessage, serveStdio } from '../src/mcp_server.ts';
import { PROJECT_ROOT } from '../src/policy.ts';

test('MCP in-process：initialize、tools/list（5 工具）與機密路徑 tools/call 攔截', async () => {
  const worker = new GeminiWorker();

  const init = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' }, worker);
  assert.equal(init?.id, 1);
  assert.equal((init?.result as { serverInfo?: { name?: string } })?.serverInfo?.name, 'gemini-cdp-chrome-mcp');

  const list = await handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }, worker);
  const tools = (list?.result as { tools: typeof MCP_TOOLS }).tools;
  assert.equal(tools.length, 5);
  assert.deepEqual(
    tools.map((t) => t.name),
    ['gemini_health', 'gemini_ask', 'gemini_ask_batch', 'gemini_export_current', 'gemini_probe'],
  );

  const blocked = await handleMcpMessage(
    {
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'gemini_ask',
        arguments: {
          prompt: 'hello',
          workspacePath: 'C:\\Users\\Demo\\.ssh',
        },
      },
    },
    worker,
  );
  const resObj = blocked?.result as { isError: boolean; content: Array<{ text: string }> };
  assert.equal(resObj.isError, true);
  const parsedBody = JSON.parse(resObj.content[0].text) as { status: string; ruleErrors?: string[] };
  assert.equal(parsedBody.status, 'BLOCKED');
  assert.ok(parsedBody.ruleErrors?.includes('E_CONFIDENTIAL_WORKSPACE'));

  const unknown = await handleMcpMessage({ jsonrpc: '2.0', id: 4, method: 'unknown/method' }, worker);
  assert.equal(unknown?.error?.code, -32601);
});

test('MCP Stdio 子程序：純淨 JSON-RPC 2.0 輸出且零 stdout 雜訊', async () => {
  const serverPath = path.join(PROJECT_ROOT, 'src', 'mcp_server.ts');
  const child = spawn(process.execPath, [serverPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  const lines: string[] = [];
  let stderrBuf = '';

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderrBuf += chunk;
  });

  const done = new Promise<void>((resolve, reject) => {
    let acc = '';
    const timer = setTimeout(
      () => reject(new Error(`MCP stdio timeout; got ${lines.length} lines, stderr=${stderrBuf}`)),
      8000,
    );
    child.stdout.on('data', (chunk: string) => {
      acc += chunk;
      const parts = acc.split('\n');
      acc = parts.pop() ?? '';
      for (const p of parts) {
        if (p.trim()) lines.push(p.trim());
      }
      if (lines.length >= 3) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'initialize' }) + '\n');
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'tools/list' }) + '\n');
  child.stdin.write('{bad json\n');
  child.stdin.end();

  await done;
  child.kill();

  assert.equal(lines.length, 3);
  const r1 = JSON.parse(lines[0]) as { id: number; result?: { protocolVersion?: string } };
  const r2 = JSON.parse(lines[1]) as { id: number; result?: { tools?: unknown[] } };
  const r3 = JSON.parse(lines[2]) as { error?: { code?: number } };

  assert.equal(r1.id, 10);
  assert.equal(r1.result?.protocolVersion, '2024-11-05');
  assert.equal(r2.id, 11);
  assert.equal(r2.result?.tools?.length, 5);
  assert.equal(r3.error?.code, -32700);
});

test('MCP Stdio 併發、進度心跳與 notifications/cancelled：長任務不阻塞 ping 且可即時取消', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const received: Array<Record<string, unknown>> = [];
  let buf = '';
  output.setEncoding('utf8');
  output.on('data', (chunk: string) => {
    buf += chunk;
    const parts = buf.split('\n');
    buf = parts.pop() ?? '';
    for (const p of parts) {
      if (p.trim()) received.push(JSON.parse(p) as Record<string, unknown>);
    }
  });

  let abortedObserved = false;
  const fakeWorker = {
    async ask(req: GeminiAskRequest): Promise<GeminiAskResult> {
      req.onProgress?.({ progress: 1, message: 'starting' });
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 5000);
        req.signal?.addEventListener(
          'abort',
          () => {
            abortedObserved = true;
            clearTimeout(t);
            resolve();
          },
          { once: true },
        );
      });
      return { status: 'ERROR', lifecycle: 'idle', error: 'E_ABORTED' };
    },
  } as unknown as GeminiWorker;

  const servePromise = serveStdio(fakeWorker, { input, output, heartbeatMs: 40 });

  // 1. Start a slow gemini_ask with progressToken
  input.write(
    JSON.stringify({
      jsonrpc: '2.0',
      id: 100,
      method: 'tools/call',
      params: {
        name: 'gemini_ask',
        arguments: { prompt: 'slow task' },
        _meta: { progressToken: 'tok-1' },
      },
    }) + '\n',
  );

  // 2. Immediately send ping — must be answered rapidly while id=100 is still running
  const pingStart = Date.now();
  input.write(JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'ping' }) + '\n');

  await new Promise<void>((resolve, reject) => {
    const deadline = Date.now() + 1000;
    const check = setInterval(() => {
      if (received.some((m) => m.id === 101)) {
        clearInterval(check);
        resolve();
      } else if (Date.now() > deadline) {
        clearInterval(check);
        reject(new Error('ping blocked behind slow gemini_ask'));
      }
    }, 10);
  });
  assert.ok(Date.now() - pingStart < 500, 'ping 必須於 500ms 內回應');

  // 3. Wait briefly for progress notification, then cancel id=100
  await new Promise((r) => setTimeout(r, 80));
  input.write(
    JSON.stringify({
      jsonrpc: '2.0',
      method: 'notifications/cancelled',
      params: { requestId: 100 },
    }) + '\n',
  );
  input.end();

  await servePromise;

  assert.equal(abortedObserved, true, 'notifications/cancelled 必須中止對應 AbortSignal');
  assert.equal(
    received.some((m) => m.method === 'notifications/progress'),
    true,
    '必須送出 notifications/progress',
  );
  assert.equal(
    received.some((m) => m.id === 100),
    false,
    '已取消的請求不得再回傳 JSON-RPC result',
  );
});
