# gemini-worker

**English** | [繁體中文](./README.zh-TW.md)

**Let your coding agent orchestrate; let Gemini Web do the heavy lifting — at 0 browser reasoning tokens and zero npm dependencies.**

`gemini-worker` is a minimal, security-hardened local **MCP Stdio Server + CLI** built on **Node.js 24 native TypeScript** and **A-Lang Z3 formal safety guards**. It delegates long-form research, Deep Research, image generation, or drafting tasks to a **physically isolated Chrome profile** logged in to `gemini.google.com`, saving clean Markdown (`.md`) and downloaded images straight to disk.

---

## Why `gemini-worker`?

Driving a browser step-by-step from a high-end coding agent via a generic browser MCP burns tens of thousands of tokens on DOM snapshots and screenshots — and attaching a third-party browser extension to your **daily Chrome profile** exposes every logged-in tab, cookie, and intranet session.

| Aspect | Third-Party Chrome Extension MCP | Generic Browser MCP (Step-by-Step) | `gemini-worker` |
| :--- | :--- | :--- | :--- |
| **Browser Profile** | Attaches to daily Chrome (high blast radius) | Shared or fresh profile | **Physically isolated profile** (hard-blocks daily Chrome/Edge/Brave) |
| **Dependencies** | Third-party extension + npm packages | Playwright / Puppeteer + npm tree | **Zero external npm dependencies** (`node:*` + Node 24 `fetch` / `WebSocket`) |
| **Orchestrator Token Cost** | Medium–High | High (multi-turn DOM/screenshot loops) | **Minimal (1 tool call; 0 browser LLM tokens)** |
| **Safety Enforcement** | Best-effort prompts | Best-effort prompts | **Z3-verified A-Lang rules + lifecycle state machine** |
| **Prompt Injection Defense** | Usually none | Usually none | **Sanitized `.md` + YAML `untrusted_external_reference` + preview envelope** |

---

## Architecture

```mermaid
flowchart LR
    Agent["Coding Agent (Antigravity / Claude Code / Cursor / Gemini CLI)"]
    MCP["gemini-worker MCP / CLI (Zero npm deps)"]
    Guard["A-Lang Z3 Guard (dispatch_guard + output_guard + worker_lifecycle)"]
    CDP["Deterministic CDP Client (127.0.0.1 loopback only)"]
    Chrome["Isolated Chrome Profile (GeminiWorkerChrome -> gemini.google.com)"]
    Out["Sanitized Artifacts (.md + images)"]

    Agent -->|"1 tool call: gemini_ask"| MCP
    MCP --> Guard
    Guard -->|"PASS"| CDP
    CDP --> Chrome
    Chrome -->|"Markdown + allowlisted images"| MCP
    MCP -->|"sanitize + output_guard"| Out
    Out -->|"mdPath + untrusted preview"| Agent
```

### Built-In Security Guarantees
- **Zero External Dependencies**: `package.json` has `"dependencies": {}` and `"devDependencies": {}` (enforced by `tests/architecture.test.ts`).
- **Physical Profile Isolation**: Refuses default Chrome/Chromium/Edge/Brave user data directories across Windows, macOS, and Linux (`E_SHARED_CHROME_PROFILE`).
- **Loopback-Only & Strict Origin Allowlist**: CDP is locked to `127.0.0.1` / `localhost`, and navigation is restricted to `https://gemini.google.com`.
- **Credential & Secret Path Blocking**: Automatically blocks `.ssh`, `.aws`, `.gnupg`, `.azure`, `.kube`, `.gemini/config`, `.env`, `.env.*`, `.pem`, `.key`, `.p12`, `.pfx`, `id_rsa`, `id_ed25519`, `credentials.json`, and `secrets.json` (including symlink escapes).
- **Human-in-the-Loop Auth / CAPTCHA**: Never attempts to automate Google sign-in or bypass CAPTCHAs. Transitions to `NEED_HUMAN_AUTH` (`awaiting_human_auth`) so you sign in manually once.
- **Anti-Indirect Prompt Injection**: Strips `<script>`, `<iframe>`, control chars, and zero-width/bidi characters; wraps returned previews in `[UNTRUSTED_GEMINI_WEB_OUTPUT]`.

See [SECURITY.md](./SECURITY.md) for the full threat model.

---

## Quick Start

### Prerequisites
- **Node.js `>= 24`** (no `npm install` needed!)
- **Google Chrome** (or Chromium)

### 1. Clone the repository

```bash
git clone https://github.com/Lin830326/gemini-worker.git
cd gemini-worker
npm test
```

### 2. Launch the Isolated Chrome Profile

**Windows (PowerShell):**
```powershell
.\scripts\start-worker-chrome.ps1
```

**macOS / Linux (Bash):**
```bash
chmod +x ./scripts/start-worker-chrome.sh
./scripts/start-worker-chrome.sh
```

On first launch, sign in to your Google account manually in the opened isolated Chrome window (session cookies stay isolated in `GeminiWorkerChrome`).

### 3. Verify Readiness & Run Your First Task

```bash
node src/cli.ts policy-check
node src/cli.ts health
node src/cli.ts probe

# Dispatch a prompt and save Markdown (+ any generated images) to ./out
node src/cli.ts ask --prompt "Summarize Node.js 24 native TypeScript type-stripping gotchas" --out ./out

# Or harvest an existing Gemini Web tab (e.g., after running Deep Research manually)
node src/cli.ts export --scope latest --out ./out
```

---

## Connecting to MCP Clients

`gemini-worker` exposes only **4 compact tools** to keep your agent's context window lean:
- `gemini_health` — Check isolated Chrome, login status, and hourly quota remaining.
- `gemini_ask` — Send a prompt (`chat` / `deep_research` / `image`) with optional attachments and save `.md` + images to `outDir`.
- `gemini_export_current` — Export the currently open `gemini.google.com` tab (`latest` or `all`) without sending a new prompt.
- `gemini_probe` — Read-only diagnostic checking `config/selectors.json` against the live tab.

### Google Antigravity (`~/.gemini/config/mcp_config.json`)

```json
{
  "mcpServers": {
    "gemini-worker": {
      "command": "node",
      "args": [
        "/path/to/gemini-worker/src/mcp_server.ts"
      ]
    }
  }
}
```

### Claude Code / Gemini CLI / Cursor

Add the same stdio entry to your client's MCP configuration (`~/.claude.json`, `~/.gemini/settings.json`, or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "gemini-worker": {
      "command": "node",
      "args": [
        "/path/to/gemini-worker/src/mcp_server.ts"
      ]
    }
  }
}
```

*(On Windows JSON files, escape backslashes, e.g. `"C:\\path\\to\\gemini-worker\\src\\mcp_server.ts"`.)*

### Optional: Install the Agent Skill

Copy [`skill/SKILL.md`](./skill/SKILL.md) to your global skills directory (for Antigravity: `~/.gemini/config/skills/gemini-worker/SKILL.md`) to teach your orchestrator when to delegate tasks and how to handle `NEED_HUMAN_AUTH` and untrusted outputs.

---

## Maintenance & Troubleshooting

- **Gemini Web UI changed?** Run `node src/cli.ts probe` and update the fallback selectors in [`config/selectors.json`](./config/selectors.json) — no core code edits needed.
- **Rate limits & Terms of Service**: `gemini-worker` enforces a default rolling limit of 30 dispatches/hour (defined in [`specs/worker_guard.alang`](./specs/worker_guard.alang)). For unattended, high-volume production pipelines, prefer the official Gemini API.

---

## License

[MIT](./LICENSE)
