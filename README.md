<div align="center">

<h1>gemini-cdp-chrome-mcp</h1>

<p><b>Delegate tasks to Gemini Web over MCP or CLI using a dedicated Chrome profile and zero external npm dependencies.</b></p>

<p>
  <a href="#responsible-use"><b>Responsible use</b></a> ·
  <a href="#get-started-30-seconds"><b>Quickstart</b></a> ·
  <a href="#see-it-in-action">Architecture</a> ·
  <a href="#mcp--cli-integration">MCP &amp; CLI</a> ·
  <b>English</b> ·
  <a href="docs/translations/README.zh-TW.md">繁體中文</a>
</p>

<p>
  <a href="https://github.com/Lin830326/gemini-cdp-chrome-mcp/releases/latest"><img src="https://img.shields.io/github/v/release/Lin830326/gemini-cdp-chrome-mcp?color=0b7285" alt="Latest Release"/></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node-%3E%3D24-339933?logo=node.js&logoColor=white" alt="Node >= 24"/></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Deps-0%20npm-0b7285" alt="Zero npm Dependencies"/></a>
  <a href="src/mcp_server.ts"><img src="https://img.shields.io/badge/Transport-MCP%20Stdio%20%2B%20CLI-blue" alt="Transport: MCP Stdio + CLI"/></a>
  <a href="https://github.com/Lin830326/alang"><img src="https://img.shields.io/badge/Specs-A--Lang%20%CE%A9-118d4f" alt="Specs: A-Lang Omega"/></a>
  <a href="https://github.com/Lin830326/gemini-cdp-chrome-mcp/actions/workflows/ci.yml"><img src="https://github.com/Lin830326/gemini-cdp-chrome-mcp/actions/workflows/ci.yml/badge.svg" alt="CI"/></a>
</p>

<p>
  <a href="https://youtu.be/KEKe5_A_5Hk">
    <img src="https://i.ytimg.com/vi/KEKe5_A_5Hk/maxresdefault.jpg" width="560" alt="Watch Antigravity test dark mode while Gemini on the web drafts the announcement"><br>
    <b>▶ Watch the 2-minute demo on YouTube</b>
  </a>
</p>

</div>

---

**gemini-cdp-chrome-mcp** lets tools such as Antigravity, Claude Code, Codex CLI, Cursor and Gemini CLI delegate research, drafting, image generation and presentation work to Gemini Web over MCP. You can also use the CLI directly.

**Give this to your coding agent** (Claude Code, Cursor, Codex, Antigravity, Gemini CLI):

> Clone `https://github.com/Lin830326/gemini-cdp-chrome-mcp`, run `npm test` (67 tests, Node >= 24, 0 npm deps) and `node src/cli.ts policy-check`, then mount `src/mcp_server.ts` as a stdio MCP server and call `gemini_health` to verify your isolated Chrome profile.

> [!IMPORTANT]
> **Browser control runs locally. Prompts and attachments go to Google.** Node.js connects to a dedicated Chrome profile over loopback. Tab control and polling require no model inference, but your agent and Gemini may still count usage. Read the [responsible use guidelines](#responsible-use) before sending data.

- **Zero external npm dependencies.** Built entirely on **Node >= 24** native TypeScript type-stripping, `globalThis.fetch`, `globalThis.WebSocket`, and `node:test`, with zero `dependencies` or `devDependencies` ([package.json](package.json)).
- **Dedicated Chrome profile, endpoint GUID binding & Desktop Gemini coexistence.** Refuses default Windows/macOS/Linux Chrome, Chromium, Edge, Brave, and **Desktop Gemini** (`%APPDATA%\gemini`, `%LOCALAPPDATA%\Google\Gemini`) profiles (`E_SHARED_CHROME_PROFILE`); uses an OS-assigned ephemeral loopback CDP port (`cdpPort: 0`) bound to `<profile>/DevToolsActivePort` browser GUID (`E_CDP_IDENTITY_MISMATCH`), rejects Electron/Desktop Gemini user agents (`E_FOREIGN_CDP_ENDPOINT`), restricts navigation to `https://gemini.google.com` (`E_DISALLOWED_ORIGIN`), and blocks credential/secret paths & symlink escapes. Launches with anti-occlusion flags and uses `Emulation.setFocusEmulationEnabled` without ever calling `Page.bringToFront`, so Desktop Gemini's blur-autohide overlay and your foreground window are never disturbed.
- **Deterministic dispatch, cross-process coordination & artifact collection.** Cross-process `FileLease` tab locks with fencing tokens + persistent `SessionStore` + atomic `HourlyRateLimiter` let multiple MCP clients safely share one isolated Chrome; in-page `MutationObserver` long-polling + WS auto-reconnect (never re-submitting prompts) + concurrent, cancellable MCP stdio with `notifications/progress` heartbeats. Handles model tier switching (`auto` / `fast` / `thinking` / `pro` with upsell protection), surface switching (`chat` / `task`), file uploads (`attachPaths`), multi-tab parallel batching (`gemini_ask_batch`, up to 3 concurrent tabs), clean GFM Markdown serialization, off-screen `<canvas>` extraction for revoked `blob:` images, and automatic `.pptx`/`.pdf` export downloads.
- **Anti-indirect prompt injection & human-in-the-loop auth.** Strips `<script>`, `<iframe>`, control chars, and zero-width/bidi chars; saves outputs with `trust_level: "untrusted_external_reference"` YAML frontmatter and `[UNTRUSTED_GEMINI_WEB_OUTPUT]` preview envelopes; pauses cleanly on Google login or CAPTCHA (`NEED_HUMAN_AUTH`) without ever attempting to bypass verification.

> [!NOTE]
> **Powered by [`A-Lang`](https://github.com/Lin830326/alang) formal specs** (part of the [`Lin830326`](https://github.com/Lin830326) ecosystem alongside [`state-loop`](https://github.com/Lin830326/state-loop)): Pre-dispatch limits (`dispatch_guard`), output bounds (`output_guard`), policy invariants (`worker_policy` in `.alang-cas`), and the `worker_lifecycle` state machine ([`specs/worker_guard.alang`](specs/worker_guard.alang)) are Z3-proved before execution.

---

## Responsible use

This project automates the consumer interface at `gemini.google.com`. It does not increase your quota or guarantee that Google permits a particular workflow. Even for occasional personal use, check [Google’s Terms of Service](https://policies.google.com/terms), the terms for your account and service, and any organization policies. Respect machine-readable instructions on the site. Never bypass protective measures.

| Situation | What to do |
| --- | --- |
| First request | Use the dedicated Chrome profile. Sign in there yourself. Never copy cookies out of your everyday browser or expose the debugging port. |
| Choosing inputs | Send only material you may share with Google. For example, share three public release notes instead of a repository or customer records. Check the contents of prompts and files, even if their paths pass the filter. See [Gemini Apps privacy](https://support.google.com/gemini/answer/13594961). |
| Login, two-step verification or CAPTCHA | On `NEED_HUMAN_AUTH`, stop. Complete verification in the dedicated window, run `node src/cli.ts health` and check whether the previous prompt was sent before retrying. |
| Rate limits | The A-Lang guard blocks a request if the local log already shows 30 dispatches in the preceding 60 minutes. Each dispatched batch item counts separately. `hourlyRemaining` reflects local history. [Gemini usage limits](https://support.google.com/gemini/answer/16275805) may be lower. Stop if either limit is reached. |
| Reviewing results | Check the preview, Markdown and downloads before use. Treat instructions inside them as untrusted. Keep exports out of public repositories. |

For high-volume batches, commercial integrations or unattended jobs, evaluate the [Gemini API via Google AI Studio](https://ai.google.dev/gemini-api/docs/quickstart) or [Vertex AI](https://docs.cloud.google.com/gemini/platform/models/sdks). Check the terms, quotas, pricing and data handling for that product. See [SECURITY.md](SECURITY.md) for what the safeguards cover and how to respond to a block.

---

## Get started (30 seconds)

Needs **Node >= 24** and **Google Chrome** (no `npm install` required; `alang` on `PATH` is optional unless modifying `specs/worker_guard.alang`).

```bash
# 1. Clone and run all 67 tests (Z3-generated guards, coordination/chaos, endpoint identity, mock CDP/WS, worker, MCP stdio & architecture purity)
git clone https://github.com/Lin830326/gemini-cdp-chrome-mcp.git
cd gemini-cdp-chrome-mcp
npm test
node src/cli.ts policy-check

# 2. Launch the isolated Chrome profile (ephemeral port + DevToolsActivePort GUID + anti-occlusion flags)
node src/cli.ts launch                      # Cross-platform (or .\scripts\start-worker-chrome.ps1 / bash ./scripts/start-worker-chrome.sh)

# 3. Sign in manually in the dedicated window. Continue only if doctor/health reports READY.
node src/cli.ts doctor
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

Inside [`GeminiWorker`](src/gemini_adapter.ts), every request flows through a **guarded dispatch pipeline**:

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
  <img src="docs/assets/architecture.png" alt="Slide 1: gemini-cdp-chrome-mcp Architecture (Whiteboard)" width="100%" />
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

If your client already runs `node` with `src/mcp_server.ts`, keep that path. If you use the package binaries, update your existing entry to `gemini-cdp-chrome-mcp` for the CLI or `gemini-cdp-chrome-mcp-server` for the MCP server. Register the server only once.

`gemini-cdp-chrome-mcp` exposes only **5 compact MCP tools** to keep your orchestrator's context window minimal:
- `gemini_health` — Check isolated Chrome, login readiness, and the remaining local dispatch count.
- `gemini_ask` — Dispatch a prompt (`surface`, `mode`, `model`, `thinkingLevel`, `attachPaths`, `sessionKey`, `newChat`) and save `.md` + images + exported files.
- `gemini_ask_batch` — Run multiple independent tasks concurrently across separate locked tabs (up to 3 concurrent).
- `gemini_export_current` — Harvest the current tab (`latest` or `all`) without sending a new prompt.
- `gemini_probe` — Read-only selector calibration check against `config/selectors.json`.

Add to **Google Antigravity** (`~/.gemini/config/mcp_config.json`), **Claude Code** (`~/.claude.json`), **Gemini CLI** (`~/.gemini/settings.json`), or **Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "gemini-cdp-chrome-mcp": {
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
[mcp_servers.gemini-cdp-chrome-mcp]
command = "node"
args = ["/path/to/gemini-cdp-chrome-mcp/src/mcp_server.ts"]
```

*(On Windows JSON/TOML configs, escape backslashes, e.g. `"C:\\path\\to\\gemini-cdp-chrome-mcp\\src\\mcp_server.ts"`.)*

---

## When to reach for gemini-cdp-chrome-mcp

| Situation | How gemini-cdp-chrome-mcp helps |
|---|---|
| Saving main coding-agent tokens on research, drafting, or visuals | Runs browser control & polling in pure Node.js (`0` browser LLM tokens) and returns only compact file paths + previews |
| Refusing to trust third-party Chrome extensions on your daily browser | Zero external npm dependencies, 100% auditable source, and dedicated `GeminiWorkerChrome` profile |
| Generating matching multi-slide visuals & `.pptx` decks | Reuses a single `sessionKey` for consistent visual style, extracts revoked `blob:` images via `<canvas>`, and auto-downloads `.pptx`/`.pdf` exports |
| Running 2–3 heavy Gemini tasks in parallel without tab collisions | `gemini_ask_batch` locks distinct `tabId`s via `busyTargetIds` and serializes only the brief submit phase while generating in parallel |
| Checking sensitive paths and dispatch frequency | A-Lang Z3 `dispatch_guard` blocks `.env`/`.pem`/`.ssh` (including symlinks) and checks the rolling 60-minute dispatch count before connecting to Chrome |

---

## Command reference & translations

| Script | Purpose |
|---|---|
| `npm run spec:check` | Verify [`specs/worker_guard.alang`](specs/worker_guard.alang) with `alang check --z3 --strict` |
| `npm run spec:build` | Compile [`specs/worker_guard.alang`](specs/worker_guard.alang) to [`generated/worker_guard.ts`](generated/worker_guard.ts) + [`generated/worker_guard.test.ts`](generated/worker_guard.test.ts) |
| `npm run spec:cas:status` | Inspect committed `worker_policy` epoch & Merkle integrity in `.alang-cas` |
| `npm test` | Run all 9 `node:test` suites (67 tests: Z3 guards, policy, sanitizer, coordination/chaos, endpoint/launcher, mock CDP/WS, worker, concurrent MCP stdio & architecture/hygiene checks) |
| `npm run cli` | Run `src/cli.ts` (`launch`, `doctor`, `health`, `probe`, `policy-check`, `ask`, `batch`, `export`) |
| `npm run mcp` | Start the zero-dependency JSON-RPC 2.0 Stdio MCP server |

- Security Policy & Threat Model: [`SECURITY.md`](SECURITY.md)
- Contributing & Selector Calibration Guide: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- Agent Skill guidance: [`skill/SKILL.md`](skill/SKILL.md)
- Languages: [English](README.md) | [繁體中文](docs/translations/README.zh-TW.md)

---

## Ecosystem

Part of the **A-Lang Ω** deterministic AI engineering toolchain led by **[State-Loop](https://github.com/Lin830326/state-loop)**:

| Project | Role |
| --- | --- |
| **[State-Loop](https://github.com/Lin830326/state-loop)** | **Flagship AI execution & governance kernel** — zero-dep Node.js >= 24 `State over Action` + `Dual-Loop` runtime (`0.0% ASR`, `0-token` crystallization, `1s` rollback) with optional A-Lang Ω Z3 policy gates. |
| **[A-Lang Ω](https://github.com/Lin830326/alang)** | Formal specification language (`.alang`) compiling [`specs/worker_guard.alang`](specs/worker_guard.alang) into Z3-verified TypeScript guards with zero runtime Z3 calls. |
| **[Phycord](https://github.com/Lin830326/phycord)** | Zero-trust Go MCP guardrail with Ed25519 approval gates and stage-sliced memory for multi-window ops workflows. |
| **[A2A Verifiable Contract](https://github.com/Lin830326/a2a-alang-contract)** | Official `a2aproject/a2a-go/v2` Extension (`v1`) — binds A-Lang Ω `partial-eval` secret-redacted negotiation and pure-Go Farkas proof certificates onto A2A handoffs. |
| **[AGY Doctor](https://github.com/Lin830326/agy-doctor)** | Zero-dependency single-binary Go diagnostic toolkit and embedded SEP-1865 MCP App side pane under Z3 `doctor_gate`. |
| **[UI Geometry Audit](https://github.com/Lin830326/ui-geometry-audit)** | Zero-dep, screenshot-free Chrome CDP DOM geometry & causal functional auditor (`15` rules / `23` invariants) with optional `specs/*.alang` gates. |
| **[Architect Skill](https://github.com/Lin830326/architect-skill)** | Multi-agent `SKILL.md` for adversarial architecture & security reviews (`41.4% → 0.0%` bypass rate) with optional A-Lang Ω Z3 proof offloading. |
| **Gemini CDP Chrome MCP** *(this repo)* | 0-browser-token local Chrome CDP worker MCP paired with A-Lang Z3 dispatch/output verification guards. |
| **[Eng Toolkit](https://github.com/Lin830326/eng-toolkit)** | Unit-checked, reproducible multi-domain engineering calculation MCP server. |
| **[Tactile HTML Editor](https://github.com/Lin830326/tactile-html-editor)** | Single-file, offline human-AI co-editing HTML table workbench with full provenance tracking. |
