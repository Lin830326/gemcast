import { isAllowedOrigin, isLoopbackHost } from './policy.ts';

export interface CdpVersion {
  Browser: string;
  'Protocol-Version'?: string;
  'User-Agent'?: string;
  webSocketDebuggerUrl?: string;
}

export interface CdpTarget {
  id: string;
  type: string;
  title: string;
  url: string;
  webSocketDebuggerUrl?: string;
}

export interface CdpSessionLike {
  send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs?: number,
    signal?: AbortSignal,
  ): Promise<T>;
  evaluate<T = unknown>(
    expression: string,
    opts?: { awaitPromise?: boolean; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T>;
  navigate(url: string, timeoutMs?: number): Promise<void>;
  setFileInputFiles(selector: string, files: string[]): Promise<void>;
  insertText(text: string): Promise<void>;
  isOpen?: () => boolean;
  close(): Promise<void>;
}

export interface CdpClientLike {
  getVersion(timeoutMs?: number): Promise<CdpVersion>;
  listTargets(timeoutMs?: number): Promise<CdpTarget[]>;
  newTab(
    url: string,
    allowedOrigins: string[],
    timeoutMs?: number,
    opts?: { newWindow?: boolean },
  ): Promise<CdpTarget>;
  connectTarget(
    wsUrl: string,
    allowedOrigins: string[],
    timeoutMs?: number,
  ): Promise<CdpSessionLike>;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class CdpSession implements CdpSessionLike {
  private readonly ws: WebSocket;
  private readonly allowedOrigins: string[];
  private readonly defaultTimeoutMs: number;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly eventListeners = new Map<string, Set<(params: unknown) => void>>();
  private closed = false;

  constructor(ws: WebSocket, allowedOrigins: string[], defaultTimeoutMs = 15_000) {
    this.ws = ws;
    this.allowedOrigins = allowedOrigins;
    this.defaultTimeoutMs = defaultTimeoutMs;

    this.ws.addEventListener('message', (event) => {
      const text = typeof event.data === 'string' ? event.data : String(event.data);
      let msg: {
        id?: number;
        result?: unknown;
        error?: { code?: number; message?: string };
        method?: string;
        params?: unknown;
      };
      try {
        msg = JSON.parse(text) as typeof msg;
      } catch {
        return;
      }

      if (typeof msg.id === 'number') {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        clearTimeout(entry.timer);
        if (msg.error) {
          entry.reject(
            new Error(`CDP error (${msg.error.code ?? 'unknown'}): ${msg.error.message ?? 'unknown'}`),
          );
        } else {
          entry.resolve(msg.result ?? {});
        }
        return;
      }

      if (typeof msg.method === 'string') {
        const listeners = this.eventListeners.get(msg.method);
        if (listeners) {
          for (const listener of listeners) {
            listener(msg.params);
          }
        }
      }
    });

    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('CDP WebSocket closed before response'));
        this.pending.delete(id);
      }
    });

    this.ws.addEventListener('error', () => {
      this.closed = true;
      for (const [id, entry] of this.pending.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error('CDP WebSocket error before response'));
        this.pending.delete(id);
      }
    });
  }

  isOpen(): boolean {
    return !this.closed && this.ws.readyState === WebSocket.OPEN;
  }

  on(method: string, handler: (params: unknown) => void): () => void {
    let set = this.eventListeners.get(method);
    if (!set) {
      set = new Set();
      this.eventListeners.set(method, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = this.defaultTimeoutMs,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(new Error('E_ABORTED: CDP request cancelled'));
    }
    if (this.closed || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('CDP WebSocket is not open'));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params: params ?? {} });

    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        clearTimeout(entry.timer);
        reject(new Error('E_ABORTED: CDP request cancelled'));
      };

      const cleanup = (): void => {
        signal?.removeEventListener('abort', onAbort);
      };

      const timer = setTimeout(() => {
        cleanup();
        this.pending.delete(id);
        reject(new Error(`CDP timeout after ${timeoutMs}ms for ${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (value) => {
          cleanup();
          resolve(value as T);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
        timer,
      });

      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        this.ws.send(payload);
      } catch (err) {
        cleanup();
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async evaluate<T = unknown>(
    expression: string,
    opts?: { awaitPromise?: boolean; timeoutMs?: number; signal?: AbortSignal },
  ): Promise<T> {
    const res = await this.send<{
      result?: { value?: T; description?: string };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>(
      'Runtime.evaluate',
      {
        expression,
        returnByValue: true,
        awaitPromise: opts?.awaitPromise ?? true,
        userGesture: true,
      },
      opts?.timeoutMs ?? this.defaultTimeoutMs,
      opts?.signal,
    );

    if (res.exceptionDetails) {
      const detail =
        res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        'Runtime.evaluate failed';
      throw new Error(`CDP evaluate exception: ${detail}`);
    }

    return res.result?.value as T;
  }

  async navigate(url: string, timeoutMs = this.defaultTimeoutMs): Promise<void> {
    if (!isAllowedOrigin(url, this.allowedOrigins)) {
      throw new Error(`E_DISALLOWED_ORIGIN: navigation blocked for ${url}`);
    }
    await this.send('Page.enable', {}, timeoutMs);
    await this.send('Page.navigate', { url }, timeoutMs);
  }

  async setFileInputFiles(selector: string, files: string[]): Promise<void> {
    await this.send('DOM.enable');
    const evalRes = await this.send<{
      result?: { objectId?: string };
    }>('Runtime.evaluate', {
      expression: `document.querySelector(${JSON.stringify(selector)})`,
      returnByValue: false,
    });

    const objectId = evalRes.result?.objectId;
    if (!objectId) {
      throw new Error(`E_FILE_INPUT_NOT_FOUND: ${selector}`);
    }

    const described = await this.send<{
      node?: { backendNodeId?: number };
    }>('DOM.describeNode', { objectId });

    const backendNodeId = described.node?.backendNodeId;
    if (typeof backendNodeId !== 'number') {
      throw new Error(`E_FILE_INPUT_NODE_UNAVAILABLE: ${selector}`);
    }

    await this.send('DOM.setFileInputFiles', {
      backendNodeId,
      files,
    });
  }

  async insertText(text: string): Promise<void> {
    await this.send('Input.insertText', { text });
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('CDP session closed'));
      this.pending.delete(id);
    }
    if (this.ws.readyState === WebSocket.CLOSED) {
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => resolve(), 250);
      this.ws.addEventListener(
        'close',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      try {
        this.ws.close();
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
}

export class CdpClient implements CdpClientLike {
  private readonly host: string;
  private readonly port: number;
  private readonly defaultTimeoutMs: number;

  constructor(host: string, port: number, defaultTimeoutMs = 15_000) {
    if (!isLoopbackHost(host)) {
      throw new Error(`E_NON_LOOPBACK_CDP: host must be 127.0.0.1 or localhost (got ${host})`);
    }
    this.host = host;
    this.port = port;
    this.defaultTimeoutMs = defaultTimeoutMs;
  }

  private baseUrl(): string {
    return `http://${this.host}:${this.port}`;
  }

  async getVersion(timeoutMs = 5_000): Promise<CdpVersion> {
    const res = await fetch(`${this.baseUrl()}/json/version`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`CDP /json/version HTTP ${res.status}`);
    }
    return (await res.json()) as CdpVersion;
  }

  async listTargets(timeoutMs = 5_000): Promise<CdpTarget[]> {
    const res = await fetch(`${this.baseUrl()}/json/list`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`CDP /json/list HTTP ${res.status}`);
    }
    return (await res.json()) as CdpTarget[];
  }

  async newTab(
    url: string,
    allowedOrigins: string[],
    timeoutMs = 5_000,
    opts?: { newWindow?: boolean },
  ): Promise<CdpTarget> {
    if (!isAllowedOrigin(url, allowedOrigins)) {
      throw new Error(`E_DISALLOWED_ORIGIN: newTab blocked for ${url}`);
    }

    // Preferred: browser-level Target.createTarget in a BACKGROUND TAB within the existing
    // isolated Chrome window (default newWindow: false, so the desktop never spawns multiple
    // browser windows). Anti-throttling flags + Emulation.setFocusEmulationEnabled keep
    // inactive tabs rendering at full speed; callers may opt into newWindow: true via policy.
    try {
      const created = await this.createBackgroundTarget(
        url,
        allowedOrigins,
        Math.max(timeoutMs, 5_000),
        opts?.newWindow === true,
      );
      if (created) return created;
    } catch {
      // fall back to the legacy HTTP endpoint below
    }

    const endpoint = `${this.baseUrl()}/json/new?${encodeURIComponent(url)}`;
    let res = await fetch(endpoint, {
      method: 'PUT',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status === 405) {
      res = await fetch(endpoint, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
    }
    if (!res.ok) {
      throw new Error(`CDP /json/new HTTP ${res.status}`);
    }
    return (await res.json()) as CdpTarget;
  }

  private async createBackgroundTarget(
    url: string,
    allowedOrigins: string[],
    timeoutMs: number,
    newWindow = false,
  ): Promise<CdpTarget | null> {
    const ver = await this.getVersion(timeoutMs);
    if (!ver.webSocketDebuggerUrl) return null;
    const browser = await this.connectTarget(ver.webSocketDebuggerUrl, allowedOrigins, timeoutMs);
    let targetId: string | undefined;
    try {
      try {
        const res = await browser.send<{ targetId?: string }>(
          'Target.createTarget',
          { url, newWindow, background: true },
          timeoutMs,
        );
        targetId = res.targetId;
      } catch {
        const res = await browser.send<{ targetId?: string }>(
          'Target.createTarget',
          { url, background: true },
          timeoutMs,
        );
        targetId = res.targetId;
      }
    } finally {
      await browser.close();
    }
    if (!targetId) return null;
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const targets = await this.listTargets(timeoutMs);
      const found = targets.find((t) => t.id === targetId);
      if (found?.webSocketDebuggerUrl) return found;
      await new Promise((r) => setTimeout(r, 150));
    }
    return null;
  }

  connectTarget(
    wsUrl: string,
    allowedOrigins: string[],
    timeoutMs = this.defaultTimeoutMs,
  ): Promise<CdpSessionLike> {
    let parsed: URL;
    try {
      parsed = new URL(wsUrl);
    } catch {
      return Promise.reject(new Error(`E_NON_LOOPBACK_CDP: invalid WebSocket URL ${wsUrl}`));
    }
    if (parsed.protocol !== 'ws:' || !isLoopbackHost(parsed.hostname)) {
      return Promise.reject(
        new Error(`E_NON_LOOPBACK_CDP: WebSocket URL must be ws://127.0.0.1 or ws://localhost`),
      );
    }

    return new Promise<CdpSessionLike>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error(`CDP WebSocket connect timeout after ${timeoutMs}ms`));
      }, timeoutMs);

      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new CdpSession(ws, allowedOrigins, this.defaultTimeoutMs));
      });

      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error(`CDP WebSocket connection failed for ${wsUrl}`));
      });
    });
  }
}
