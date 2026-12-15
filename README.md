<div align="center">

<img src="docs/assets/logo.svg" alt="gemini-cdp-chrome-mcp Logo" width="180" />

<h1>gemini-cdp-chrome-mcp</h1>

<p><b>Zero-dependency local Gemini Web worker for AI agents — isolated Chrome CDP, 0 browser reasoning tokens, and Z3-verified A-Lang guards.</b></p>

<p>
  <a href="#get-started-30-seconds"><b>Quickstart</b></a> ·
  <a href="#see-it-in-action">Architecture</a> ·
  <a href="#mcp--cli-integration">MCP &amp; CLI</a> ·
  <b>English</b> ·
  <a href="docs/translations/README.zh-TW.md">繁體中文</a>
</p>

<p>
  <a href="package.json"><img src="https://img.shields.io/badge/Node-%3E%3D24-339933?logo=node.js&logoColor=white" alt="Node >= 24"/></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Deps-0%20npm-0b7285" alt="Zero npm Dependencies"/></a>
  <a href="src/mcp_server.ts"><img src="https://img.shields.io/badge/Transport-MCP%20Stdio%20%2B%20CLI-blue" alt="Transport: MCP Stdio + CLI"/></a>
  <a href="https://github.com/Lin830326/alang"><img src="https://img.shields.io/badge/Specs-A--Lang%20%CE%A9-118d4f" alt="Specs: A-Lang Omega"/></a>
  <a href="https://github.com/Lin830326/gemini-cdp-chrome-mcp/actions/workflows/ci.yml"><img src="https://github.com/Lin830326/gemini-cdp-chrome-mcp/actions/workflows/ci.yml/badge.svg" alt="CI"/></a>
</p>

</div>

---

> **100% local · Zero telemetry · Zero npm dependencies.** Runs natively on **Node >= 24** (`node:*`, `fetch`, `WebSocket`) and connects exclusively over `127.0.0.1` loopback CDP to a **physically isolated Chrome profile** — backed by Z3-verified [`A-Lang Ω`](https://github.com/Lin830326/alang) guards, multi-tab slot locking, and untrusted output quarantine ([full architecture below](#core-architecture)).

Instead of attaching third-party browser extensions to your daily Chrome profile or burning tens of thousands of orchestrator tokens on step-by-step DOM screenshots, **gemini-cdp-chrome-mcp** lets any MCP-capable coding agent (**Claude Code, OpenAI Codex CLI, Cursor, Google Antigravity, Gemini CLI**) delegate heavy research, drafting, image generation, and `.pptx`/`.pdf` sandbox exports to Gemini Web in **1 deterministic tool call (0 browser LLM tokens)**.

- **Zero external npm dependencies.** Built entirely on **Node >= 24** native TypeScript type-stripping, `globalThis.fetch`, `globalThis.WebSocket`, and `node:test`, with zero `dependencies` or `devDependencies` ([package.json](package.json)).
- **Physical Chrome profile isolation & hard security boundaries.** Refuses default Windows/macOS/Linux Chrome, Chromium, Edge, and Brave profiles (`E_SHARED_CHROME_PROFILE`), locks CDP to `127.0.0.1` (`E_NON_LOOPBACK_CDP`), restricts navigation to `https://gemini.google.com` (`E_DISALLOWED_ORIGIN`), and blocks credential/secret paths & symlink escapes (`.env`, `.pem`, `.key`, `.ssh`, `.aws`, etc.).
- **0-token deterministic dispatch & rich artifact harvesting.** Handles model tier switching (`auto` / `fast` / `thinking` / `pro` with upsell protection), surface switching (`chat` / `task`), file uploads (`attachPaths`), same-session continuity, multi-tab parallel batching (`gemini_ask_batch`, up to 3 concurrent tabs), clean GFM Markdown serialization, off-screen `<canvas>` extraction for revoked `blob:` images, and automatic `.pptx`/`.pdf` export downloads.
- **Anti-indirect prompt injection & human-in-the-loop auth.** Strips `<script>`, `<iframe>`, control chars, and zero-width/bidi chars; saves outputs with `trust_level: "untrusted_external_reference"` YAML frontmatter and `[UNTRUSTED_GEMINI_WEB_OUTPUT]` preview envelopes; pauses cleanly on Google login or CAPTCHA (`NEED_HUMAN_AUTH`) without ever attempting to bypass verification.

> [!NOTE]
> **Powered by [`A-Lang`](https://github.com/Lin830326/alang) formal specs** (part of the [`Lin830326`](https://github.com/Lin830326) ecosystem alongside [`state-loop`](https://github.com/Lin830326/state-loop)): Pre-dispatch limits (`dispatch_guard`), output bounds (`output_guard`), policy invariants (`worker_policy` in `.alang-cas`), and the `worker_lifecycle` state machine ([`specs/worker_guard.alang`](specs/worker_guard.alang)) are Z3-proved before execution.

---

## Get started (30 seconds)

Needs **Node >= 24** and **Google Chrome** (no `npm install` required; `alang` on `PATH` is optional unless modifying `specs/worker_guard.alang`).

```bash
# 1. Clone and run all 49 tests (Z3-generated guards, mock CDP/WS, worker, MCP stdio & architecture purity)
git clone https://github.com/Lin830326/gemini-cdp-chrome-mcp.git
cd gemini-cdp-chrome-mcp
npm test

# 2. Launch the isolated Chrome profile (Windows PowerShell or macOS/Linux Bash)
.\scripts\start-worker-chrome.ps1          # Windows
# ./scripts/start-worker-chrome.sh         # macOS / Linux

# 3. Sign in once in the isolated Chrome window, then verify & dispatch
node src/cli.ts health
node src/cli.ts probe
node src/cli.ts ask --prompt "Summarize Node.js 24 native TypeScript gotchas" --out ./out
```

Generate images, attach files, switch models, or run parallel batches across isolated tabs:

```bash
# Attach a local file for Gemini Web to analyze
node src/cli.ts ask --attach ./README.md --prompt "List the top 3 architectural highlights" --out ./out

# Switch model tier or generate high-res visuals (saved automatically as .md + .png)
node src/cli.ts ask --surface chat --model thinking --mode image --prompt "Draw a 16:9 architecture diagram..." --out ./out

# Run 2–3 independent tasks concurrently on separate locked tabs
node src/cli.ts batch --file tasks.json --concurrency 2

# Harvest an existing Gemini Web tab (Markdown + images + generated .pptx/.pdf exports)
node src/cli.ts export --scope latest --out ./out
```

---

## See it in action

Inside [`GeminiWorker`](src/gemini_adapter.ts), every request flows through a **0-Token Deterministic Guarded Pipeline**:

```text
  Agent Call ─▶ A-Lang Z3 Precheck (dispatch_guard: loopback, isolated profile, origin, secrets, rate limit)
                    │
                    ├─[blocked]──────────────▶ BLOCKED (zero CDP traffic)
                    ├─[login / CAPTCHA]──────▶ NEED_HUMAN_AUTH (awaiting_human_auth gate)
                    │
                    └─[pass]──▶ Tab Slot Lock (sessionKey / busyTargetIds) + Short Submit Mutex
                                      │
                                      ▼
                       Deterministic CDP Control (Model / Surface / Upload / Poll @ 0 LLM Tokens)
                                      │
                                      ▼
                       Extract GFM Markdown + Canvas Image Fallback + Exported .pptx/.pdf Download
                                      │
                                      ▼
                       Sanitizer + A-Lang output_guard (<= 10 MiB) ─▶ Local ./out/ Artifacts + Untrusted Preview
```

<p align="center">
  <img src="docs/assets/architecture.png" alt="Slide 1: gemini-worker Architecture (Whiteboard)" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/smart-routing.png" alt="Slide 2: Smart Routing to Unlock Gemini Value (Whiteboard)" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/security-comparison.png" alt="Slide 3: Safe Isolation &amp; 3-Step Quick Start (Whiteboard)" width="100%" />
</p>

---

## Core architecture

| Layer | Key Modules | Responsibility |
|---|---|---|
| **[A-Lang Ω v2.2.1](https://github.com/Lin830326/alang) Z3 Guard & CAS** | [`worker_guard.alang`](specs/worker_guard.alang) / [`worker_guard.ts`](generated/worker_guard.ts) / `.alang-cas` | Z3-verified `dispatch_guard`, `output_guard`, `worker_policy` memory invariants (epoch 1), and principal-bound `worker_lifecycle` (`human_auth` gate) |
| **Security Policy & Rate Limiter** | [`policy.ts`](src/policy.ts) / [`policy.json`](config/policy.json) | Loopback & origin checks, cross-platform daily-browser rejection, symlink-safe credential blocking (`.env`/`.pem`/`.key`/`.ssh`/`.aws`), and rolling 30/hr persistent throttle |
| **Zero-Dependency CDP Client** | [`cdp.ts`](src/cdp.ts) | Native Node 24 `fetch` + `WebSocket` Chrome DevTools Protocol client with loopback enforcement, allowlisted `navigate()`, `DOM.setFileInputFiles`, and clean WS shutdown |
| **Deterministic Gemini Adapter** | [`gemini_adapter.ts`](src/gemini_adapter.ts) / [`selectors.json`](config/selectors.json) | Multi-tab `sessionKey` / `busyTargetIds` locking, `submitChain` mutex, `askBatch` (max 3 concurrent), model/surface/tool switching, GFM DOM serializer, `<canvas>` blob image extractor, and `Page.setDownloadBehavior` `.pptx`/`.pdf` harvester |
| **Output Quarantine & Sanitizer** | [`sanitizer.ts`](src/sanitizer.ts) | Strips `<script>`, `<iframe>`, control & zero-width/bidi chars; writes `untrusted_external_reference` YAML frontmatter and `[UNTRUSTED_GEMINI_WEB_OUTPUT]` envelopes validated by `output_guard` |
| **Dual Entrypoints (MCP + CLI)** | [`mcp_server.ts`](src/mcp_server.ts) / [`cli.ts`](src/cli.ts) | Zero-dep JSON-RPC 2.0 Stdio MCP server exposing 5 lean tools (`gemini_health`, `gemini_ask`, `gemini_ask_batch`, `gemini_export_current`, `gemini_probe`) + matching CLI |
| **Isolated Launchers & Skill** | [`start-worker-chrome.ps1`](scripts/start-worker-chrome.ps1) / [`start-worker-chrome.sh`](scripts/start-worker-chrome.sh) / [`SKILL.md`](skill/SKILL.md) | Cross-platform isolated Chrome launchers (hard-blocking daily profiles) + progressive-disclosure Agent Skill with auto-routing rules |

---

## MCP & CLI integration

`gemini-worker` exposes only **5 compact MCP tools** to keep your orchestrator's context window minimal:
- `gemini_health` — Check isolated Chrome, login readiness, and remaining hourly budget.
- `gemini_ask` — Dispatch a prompt (`surface`, `mode`, `model`, `thinkingLevel`, `attachPaths`, `sessionKey`, `newChat`) and save `.md` + images + exported files.
- `gemini_ask_batch` — Run multiple independent tasks concurrently across separate locked tabs (up to 3 concurrent).
- `gemini_export_current` — Harvest the current tab (`latest` or `all`) without sending a new prompt.
- `gemini_probe` — Read-only selector calibration check against `config/selectors.json`.

Add to **Google Antigravity** (`~/.gemini/config/mcp_config.json`), **Claude Code** (`~/.claude.json`), **Gemini CLI** (`~/.gemini/settings.json`), or **Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "gemini-worker": {
      "command": "node",
      "args": [
        "/path/to/gemini-cdp-chrome-mcp/src/mcp_server.ts"
      ]
    }
  }
}
```

For **OpenAI Codex CLI** (`~/.codex/config.toml`):

```toml
[mcp_servers.gemini-worker]
command = "node"
args = ["/path/to/gemini-cdp-chrome-mcp/src/mcp_server.ts"]
```

*(On Windows JSON/TOML configs, escape backslashes, e.g. `"C:\\path\\to\\gemini-cdp-chrome-mcp\\src\\mcp_server.ts"`.)*

---

## When to reach for Gemini-Worker

| Situation | How Gemini-Worker helps |
|---|---|
| Saving main coding-agent tokens on research, drafting, or visuals | Runs browser control & polling in pure Node.js (`0` browser LLM tokens) and returns only compact file paths + previews |
| Refusing to trust third-party Chrome extensions on your daily browser | Zero external npm dependencies, 100% auditable source, and physically isolated `GeminiWorkerChrome` profile |
| Generating matching multi-slide visuals & `.pptx` decks | Reuses a single `sessionKey` for consistent visual style, extracts revoked `blob:` images via `<canvas>`, and auto-downloads `.pptx`/`.pdf` exports |
| Running 2–3 heavy Gemini tasks in parallel without tab collisions | `gemini_ask_batch` locks distinct `tabId`s via `busyTargetIds` and serializes only the brief submit phase while generating in parallel |
| Enforcing hard credential & rate-limit boundaries | A-Lang Z3 `dispatch_guard` blocks `.env`/`.pem`/`.ssh` (including symlinks) and caps dispatches at 30/hr before touching CDP |

> **Terms of Service note:** Consumer `gemini.google.com` is intended for interactive human use; respect Google's ToS and rate limits. For unattended, high-volume production pipelines, use the official Gemini API. See [SECURITY.md](SECURITY.md) for the complete security model.

---

## Command reference & translations

| Script | Purpose |
|---|---|
| `npm run spec:check` | Verify [`specs/worker_guard.alang`](specs/worker_guard.alang) with `alang check --z3 --strict` |
| `npm run spec:build` | Compile [`specs/worker_guard.alang`](specs/worker_guard.alang) to [`generated/worker_guard.ts`](generated/worker_guard.ts) + [`generated/worker_guard.test.ts`](generated/worker_guard.test.ts) |
| `npm run spec:cas:status` | Inspect committed `worker_policy` epoch & Merkle integrity in `.alang-cas` |
| `npm test` | Run all 7 `node:test` suites (49 tests: Z3 guards, policy, sanitizer, mock CDP/WS, worker, batch, MCP stdio & architecture/hygiene checks) |
| `npm run cli` | Run `src/cli.ts` (`health`, `probe`, `policy-check`, `ask`, `batch`, `export`) |
| `npm run mcp` | Start the zero-dependency JSON-RPC 2.0 Stdio MCP server |

- Security Policy & Threat Model: [`SECURITY.md`](SECURITY.md)
- Contributing & Selector Calibration Guide: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- Agent Skill guidance: [`skill/SKILL.md`](skill/SKILL.md)
- Languages: [English](README.md) | [繁體中文](docs/translations/README.zh-TW.md)
