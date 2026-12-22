import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Duplex } from 'node:stream';
import { test } from 'node:test';
import { CdpClient } from '../src/cdp.ts';

function encodeWsTextFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function decodeWsClientFrames(buf: Buffer): { messages: string[]; closed: boolean; rest: Buffer } {
  const messages: string[] = [];
  let closed = false;
  let offset = 0;

  while (offset + 2 <= buf.length) {
    const opcode = buf[offset] & 0x0f;
    const masked = (buf[offset + 1] & 0x80) !== 0;
    let payloadLen = buf[offset + 1] & 0x7f;
    let cursor = offset + 2;

    if (payloadLen === 126) {
      if (cursor + 2 > buf.length) break;
      payloadLen = buf.readUInt16BE(cursor);
      cursor += 2;
    } else if (payloadLen === 127) {
      break;
    }

    const maskLen = masked ? 4 : 0;
    if (cursor + maskLen + payloadLen > buf.length) break;

    const maskKey = masked ? buf.subarray(cursor, cursor + 4) : null;
    cursor += maskLen;
    const payload = Buffer.from(buf.subarray(cursor, cursor + payloadLen));
    if (maskKey) {
      for (let i = 0; i < payload.length; i += 1) {
        payload[i] ^= maskKey[i % 4];
      }
    }

    if (opcode === 0x01) {
      messages.push(payload.toString('utf8'));
    } else if (opcode === 0x08) {
      closed = true;
    }
    offset = cursor + payloadLen;
  }

  return { messages, closed, rest: buf.subarray(offset) };
}

test('CdpClient：拒絕非 loopback 主機', () => {
  assert.throws(() => new CdpClient('0.0.0.0', 9222), /E_NON_LOOPBACK_CDP/);
  assert.throws(() => new CdpClient('192.168.0.5', 9222), /E_NON_LOOPBACK_CDP/);
});

test('CdpClient 與 CdpSession：本機 HTTP + RFC6455 WebSocket 端對端驗證與 URL 白名單攔截', async () => {
  const receivedMethods: string[] = [];
  const createTargetCalls: Array<Record<string, unknown>> = [];
  const upgradedSockets = new Set<Duplex>();
  let port = 0;

  const server = http.createServer((req, res) => {
    if (req.url === '/json/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          Browser: 'Chrome/144.0.0.0-mock',
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/browser/mock-guid-1234`,
        }),
      );
      return;
    }
    if (req.url === '/json/list') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            id: 'tab-1',
            type: 'page',
            title: 'Gemini',
            url: 'https://gemini.google.com/app',
            webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/tab-1`,
          },
        ]),
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  server.on('upgrade', (req, socket) => {
    upgradedSockets.add(socket);
    socket.on('close', () => {
      upgradedSockets.delete(socket);
    });
    const key = req.headers['sec-websocket-key'];
    const accept = crypto
      .createHash('sha1')
      .update(`${String(key)}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`)
      .digest('base64');

    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n'),
    );

    let acc = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      acc = Buffer.concat([acc, chunk]);
      const { messages, closed, rest } = decodeWsClientFrames(acc);
      acc = rest;
      for (const raw of messages) {
        const msg = JSON.parse(raw) as { id: number; method: string; params?: Record<string, unknown> };
        receivedMethods.push(msg.method);
        if (msg.method === 'Runtime.evaluate') {
          socket.write(
            encodeWsTextFrame(
              JSON.stringify({
                id: msg.id,
                result: { result: { value: { ok: true, answer: 42 } } },
              }),
            ),
          );
        } else if (msg.method === 'Target.createTarget') {
          createTargetCalls.push(msg.params ?? {});
          socket.write(
            encodeWsTextFrame(
              JSON.stringify({
                id: msg.id,
                result: { targetId: 'tab-1' },
              }),
            ),
          );
        } else {
          socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: {} })));
        }
      }
      if (closed) {
        socket.write(Buffer.from([0x88, 0x00]));
        socket.end();
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  port = (server.address() as AddressInfo).port;

  try {
    const client = new CdpClient('127.0.0.1', port, 5000);
    const ver = await client.getVersion();
    assert.equal(ver.Browser, 'Chrome/144.0.0.0-mock');

    const targets = await client.listTargets();
    assert.equal(targets.length, 1);
    assert.equal(targets[0].url, 'https://gemini.google.com/app');

    // newTab 必須攔截非白名單 URL
    await assert.rejects(
      () => client.newTab('https://evil.example.com', ['https://gemini.google.com']),
      /E_DISALLOWED_ORIGIN/,
    );

    // newTab 預設於單一視窗內開背景分頁（newWindow: false, background: true），不彈出多個 Chrome 視窗
    const createdDefault = await client.newTab('https://gemini.google.com/app', ['https://gemini.google.com']);
    assert.equal(createdDefault.id, 'tab-1');
    assert.equal(createTargetCalls.length, 1);
    assert.equal(createTargetCalls[0]?.newWindow, false);
    assert.equal(createTargetCalls[0]?.background, true);

    // 顯式指定 newWindow: true 才開啟獨立背景視窗
    await client.newTab('https://gemini.google.com/app', ['https://gemini.google.com'], 5000, { newWindow: true });
    assert.equal(createTargetCalls.length, 2);
    assert.equal(createTargetCalls[1]?.newWindow, true);

    const session = await client.connectTarget(
      targets[0].webSocketDebuggerUrl!,
      ['https://gemini.google.com'],
      5000,
    );
    try {
      const val = await session.evaluate<{ ok: boolean; answer: number }>('({ ok: true, answer: 42 })');
      assert.deepEqual(val, { ok: true, answer: 42 });

      // navigate 必須攔截非白名單網域，放行白名單網域
      await assert.rejects(
        () => session.navigate('https://evil.example.com'),
        /E_DISALLOWED_ORIGIN/,
      );
      await session.navigate('https://gemini.google.com/app');
      assert.ok(receivedMethods.includes('Page.navigate'));
    } finally {
      await session.close();
    }
  } finally {
    for (const sock of upgradedSockets) {
      sock.destroy();
    }
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
