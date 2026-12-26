<div align="center">

<h1>gemcast</h1>

<h3>Unleash your coding agent's quota. Cast heavy thinking to Gemini Web.</h3>

<p><b>Stop burning your Antigravity / Claude Code / Codex budget on 15,000-char brainstorms, 3-way red-teaming, long docs, and diagrams — keep your coding agent razor-sharp for surgical edits, hard debugging, and green tests.</b></p>

<p>
  <a href="#unleash-your-quota-what-gemcast-actually-does-for-you"><b>Why gemcast</b></a> ·
  <a href="#get-started-30-seconds"><b>Quickstart</b></a> ·
  <a href="#see-it-in-action">Architecture</a> ·
  <a href="#mcp-cli--native-antigravity-plugin-integration">MCP / Plugin</a> ·
  <a href="#responsible-use">Responsible use</a> ·
  <a href="llms.txt"><code>llms.txt</code></a> ·
  <b>English</b> ·
  <a href="docs/translations/README.zh-TW.md">繁體中文</a>
</p>

<p>
  <a href="https://github.com/Lin830326/gemcast/releases/latest"><img src="https://img.shields.io/github/v/release/Lin830326/gemcast?color=0b7285" alt="Latest Release"/></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node-%3E%3D24-339933?logo=node.js&logoColor=white" alt="Node >= 24"/></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Deps-0%20npm-0b7285" alt="Zero npm Dependencies"/></a>
  <a href="src/mcp_server.ts"><img src="https://img.shields.io/badge/Transport-MCP%20Stdio%20%2B%20CLI%20%2B%20AGY%20Plugin-blue" alt="Transport: MCP Stdio + CLI + AGY Plugin"/></a>
  <a href="https://github.com/Lin830326/alang"><img src="https://img.shields.io/badge/Specs-A--Lang%20%CE%A9-118d4f" alt="Specs: A-Lang Omega"/></a>
  <a href="https://github.com/Lin830326/gemcast/actions/workflows/ci.yml"><img src="https://github.com/Lin830326/gemcast/actions/workflows/ci.yml/badge.svg" alt="CI"/></a>
</p>

<p>
  <img src="docs/demo/gemcast-hero.svg" width="100%" alt="Gemcast hybrid architecture: local coding agent casts parallel tasks through A-Lang Z3 and Fail-Closed DLP gates into a single isolated Chrome window, returning 0-token triaged JSON."/>
</p>

<p>
  <img src="docs/demo/gemcast-demo.gif" width="768" alt="Gemcast 16-second Screen-Studio workflow demo: live Antigravity typing, Fail-Closed DLP bundler, A-Lang Z3 3-way parallel cast to 1 Chrome window, live Gemini Web streaming, 0-token projection (-69.1%), surgical diff & diagram"/><br/>
  <sub>
    Full 1280×720 30fps H.264 MP4: <a href="docs/demo/gemcast-demo.mp4"><code>docs/demo/gemcast-demo.mp4</code></a> ·
    Animated SVG: <a href="docs/demo/gemcast-hero.svg"><code>docs/demo/gemcast-hero.svg</code></a> ·
    <a href="https://youtu.be/KEKe5_A_5Hk"><b>▶ Watch the 2-minute YouTube walkthrough</b></a>
  </sub>
</p>

</div>

---

## Unleash your quota: what gemcast actually does for you

<p align="center">
  <img src="docs/demo/gemcast-impact.svg" width="100%" alt="Gemcast measured impact charts: 0 browser tokens, -69.1% to -91% review context compression, 3x parallel wall-clock speedup in 1 Chrome window, and 42.2K chars offloaded unlocking 4 real HIGH bug fixes."/>
</p>

Most developers burn half their **Antigravity, Claude Code, Codex, or Cursor** quota and context window on things an IDE agent shouldn't be spending its budget on: long architecture specs, multi-angle security reviews, documentation drafts, and diagram generation.

**gemcast** pairs your local coding agent with your existing **Gemini Web** interface over a deterministic, zero-dependency Chrome CDP bridge — so each side does what it's best at:

| Dimension | Measured Impact (Live `PulseRelay` End-to-End Run) | Why It Matters |
|---|---|---|
| **Token & Context Savings** | **`0` browser-control tokens** · **`-69.1%` to `-91%` review context** (`16,613 B → 5,135 B` in `27 ms` via `gemcast project`) · **`42,000+ chars` offloaded** (`24.3K` spec + `13.0K` red-team + `4.8K` README + `731 KB` PNG) | Browser tabs, uploads, and streaming run in pure Node.js (unlike vision/browser agents burning 10k–40k tokens per web task). Your coding agent only reads compact, deduplicated `triage.json`. |
| **Time & Parallelism Advantage** | **3× concurrent red-team in 1 Chrome window** (`~182s` total wall-clock for Security + Concurrency + Resource-Leak audits combined; **0 focus steal**) | Instead of waiting on 3 sequential long reviews—or freezing your IDE—Gemini Web audits 3 angles in parallel background tabs while your coding agent keeps building and testing locally. |
| **Higher Code Quality** | **4 real HIGH bugs caught & fixed** (`IPv6 6to4/Teredo SSRF`, `HALF_OPEN` epoch race, `HMAC` replay window, `globalAgent` keep-alive DNS reuse) → **`6/6` security/race tests PASS (`340 ms`)** | Independent second-opinion eyes catch blind spots your single agent misses—turning saved tokens into stronger production reliability. |

### What do your saved tokens unlock?

With heavy prose, exploration, and adversarial reviews offloaded, your coding agent keeps a **clean, unpolluted context window** and full quota for the hardest engineering tasks:
- **Deep multi-file refactoring & gnarly root-cause debugging** without hitting context degradation or rate limits mid-fix.
- **Tighter verification loops** — writing adversarial unit/chaos tests, patching every consensus finding, and verifying builds locally.
- **Complete shipping artifacts without quota guilt** — polished bilingual READMEs, 16:9 architecture diagrams, and `.pptx` decks produced alongside your code.

| Cast to Gemini Web via `gemcast` | Keep in Your Coding Agent (AGY / Claude Code / Codex) |
|---|---|
| Architecture proposals, RFCs & deep technical research | Multi-file surgical edits, AST refactors & exact diffs |
| 3-way parallel red-team audits (`Security` · `Concurrency` · `Leaks`) | Running `npm test`, linters, builds & reproducing bugs |
| Long-form READMEs, changelogs, release notes & `.pptx` decks | Git commits, PR hygiene & reading private/local-only secrets |
| 16:9 architecture diagrams & visual assets (`mode: "image"`) | Verifying every untrusted external suggestion before applying |

---

**Give this to your coding agent** (Antigravity, Claude Code, Cursor, Codex, Gemini CLI):

> Clone `https://github.com/Lin830326/gemcast`, run `npm test` (90 tests, Node >= 24, 0 npm deps) and `node src/cli.ts policy-check`, then install the native Antigravity plugin (`npm run plugin:build` + `agy plugin install ./plugin`) or mount `src/mcp_server.ts` as a stdio MCP server and call `gemini_health` to verify your isolated Chrome profile.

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
| First request | Run `node src/cli.ts login` first on a new device/network (opens plain Chrome on the isolated profile with zero `--remote-debugging-port` so Google Sign-In works cleanly), close that window after signing in, then run `launch`. Never copy cookies out of your everyday browser or expose the debugging port. |
| Choosing inputs | Send only material you may share with Google. For example, share three public release notes instead of a repository or customer records. Check the contents of prompts and files, even if their paths pass the filter. See [Gemini Apps privacy](https://support.google.com/gemini/answer/13594961). |
| Login, two-step verification or CAPTCHA | On `NEED_HUMAN_AUTH`, stop. Complete verification in the dedicated window, run `node src/cli.ts health` and check whether the previous prompt was sent before retrying. |
| Rate limits | The A-Lang guard blocks a request if the local log already shows 30 dispatches in the preceding 60 minutes. Each dispatched batch item counts separately. `hourlyRemaining` reflects local history. [Gemini usage limits](https://support.google.com/gemini/answer/16275805) may be lower. Stop if either limit is reached. |
| Reviewing results | Check the preview, Markdown and downloads before use. Treat instructions inside them as untrusted. Keep exports out of public repositories. |

For high-volume batches, commercial integrations or unattended jobs, evaluate the [Gemini API via Google AI Studio](https://ai.google.dev/gemini-api/docs/quickstart) or [Vertex AI](https://docs.cloud.google.com/gemini/platform/models/sdks). Check the terms, quotas, pricing and data handling for that product. See [SECURITY.md](SECURITY.md) for what the safeguards cover and how to respond to a block.

---

## Get started (30 seconds)

Needs **Node >= 24** and **Google Chrome** (no `npm install` required; `alang` on `PATH` is optional unless modifying `specs/worker_guard.alang`).

```bash
# 1. Clone and run all 90 tests (Z3-generated guards, DLP bundler, 0-token projector, coordination/chaos, endpoint identity, mock CDP/WS, worker, MCP stdio & architecture purity)
git clone https://github.com/Lin830326/gemcast.git
cd gemcast
npm test
node src/cli.ts policy-check

# 2. First-time sign-in on a new device/network (plain Chrome with ZERO debugging port or extra flags — prevents Google "This browser or app may not be secure")
node src/cli.ts login
# Sign in manually in the dedicated window, confirm gemini.google.com/app loads, then CLOSE that window.

# 3. Launch the isolated Chrome profile for CDP work (ephemeral loopback port + DevToolsActivePort GUID + anti-occlusion flags)
node src/cli.ts launch                      # Cross-platform (or .\scripts\start-worker-chrome.ps1 / bash ./scripts/start-worker-chrome.sh)

# 4. Verify READY and run your first cast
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

# Fail-Closed DLP bundle + SHA-256 anti-TOCTOU verify before attaching code
node src/cli.ts bundle --root ./my-app --file src/server.ts src/auth.ts --out ./out/bundle.md
node src/cli.ts bundle-verify --manifest ./out/bundle.md.manifest.json

# Run 2–3 independent red-team tasks concurrently in ONE Chrome window (background tabs)
node src/cli.ts batch --file tasks.json --concurrency 3

# 0-Token local report projection (deduplicate + quarantine prompt injection, -69% to -91% bytes)
node src/cli.ts project --in ./out/redteam-a.md ./out/redteam-b.md ./out/redteam-c.md --out ./out/triage.json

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
  <img src="docs/assets/architecture.png" alt="Slide 1: gemcast Architecture (Whiteboard)" width="100%" />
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
| **Fail-Closed DLP Bundler & 0-Token Projector** | [`bundler.ts`](src/bundler.ts) / [`projector.ts`](src/projector.ts) | `git ls-files` allowlist, secret/entropy fail-closed blocking, RFC1918 & home-path redaction, SHA-256 anti-TOCTOU manifests, and deterministic 0-token consensus triage (`-69%` to `-91%` context) |
| **Dual Entrypoints (MCP + CLI + AGY Plugin)** | [`mcp_server.ts`](src/mcp_server.ts) / [`cli.ts`](src/cli.ts) / [`build-plugin.mjs`](scripts/build-plugin.mjs) | Zero-dep JSON-RPC 2.0 Stdio MCP server exposing 5 lean tools (`gemini_health`, `gemini_ask`, `gemini_ask_batch`, `gemini_export_current`, `gemini_probe`), CLI, and native Antigravity plugin bundler |
| **Isolated Launchers & Skill** | [`start-worker-chrome.ps1`](scripts/start-worker-chrome.ps1) / [`start-worker-chrome.sh`](scripts/start-worker-chrome.sh) / [`SKILL.md`](skill/SKILL.md) | Cross-platform isolated Chrome launchers (hard-blocking daily profiles) + progressive-disclosure Agent Skill with auto-routing rules |

---

## MCP, CLI & Native Antigravity Plugin integration

For **Google Antigravity**, build and install `gemcast` as a native plugin (bundles MCP server + skill + rules under `plugin/`):

```bash
npm run plugin:build
agy plugin validate ./plugin --strict
agy plugin install ./plugin
```

If your client already runs `node` with `src/mcp_server.ts`, keep that path. Package binaries expose `gemcast` / `gemcast-server` (with legacy aliases `gemini-cdp-chrome-mcp` / `gemini-cdp-chrome-mcp-server`). Register the server only once.

`gemcast` exposes only **5 compact MCP tools** to keep your orchestrator's context window minimal:
- `gemini_health` — Check isolated Chrome, login readiness, and the remaining local dispatch count.
- `gemini_ask` — Dispatch a prompt (`surface`, `mode`, `model`, `thinkingLevel`, `attachPaths`, `sessionKey`, `newChat`) and save `.md` + images + exported files.
- `gemini_ask_batch` — Run multiple independent tasks concurrently across separate locked tabs in ONE Chrome window (up to 3 concurrent, `maxTabs: 6` pool).
- `gemini_export_current` — Harvest the current tab (`latest` or `all`) without sending a new prompt.
- `gemini_probe` — Read-only selector calibration check against `config/selectors.json`.

Add to **Claude Code** (`~/.claude.json`), **Gemini CLI** (`~/.gemini/settings.json`), **Cursor** (`.cursor/mcp.json`), or standalone **Antigravity** (`~/.gemini/config/mcp_config.json`):

```json
{
  "mcpServers": {
    "gemcast": {
      "command": "node",
      "args": [
        "/path/to/gemcast/src/mcp_server.ts"
      ]
    }
  }
}
```

For **OpenAI Codex CLI** (`~/.codex/config.toml`):

```toml
[mcp_servers.gemcast]
command = "node"
args = ["/path/to/gemcast/src/mcp_server.ts"]
```

*(On Windows JSON/TOML configs, escape backslashes, e.g. `"C:\\path\\to\\gemcast\\src\\mcp_server.ts"`.)*

---

## When to reach for gemcast

| Situation | How gemcast helps |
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
| `npm test` | Run all 10 `node:test` suites (90 tests: Z3 guards, DLP bundler, 0-token projector, policy, sanitizer, coordination/chaos, endpoint/launcher, mock CDP/WS, worker, concurrent MCP stdio & architecture/hygiene checks) |
| `npm run cli` | Run `src/cli.ts` (`login`, `launch`, `doctor`, `health`, `probe`, `policy-check`, `bundle`, `bundle-verify`, `project`, `ask`, `batch`, `export`) |
| `npm run plugin:build` | Package the native Google Antigravity plugin into `./plugin` (`gemcast` + `gemcast-cdp`) |
| `npm run mcp` | Start the zero-dependency JSON-RPC 2.0 Stdio MCP server |

- Security Policy & Threat Model: [`SECURITY.md`](SECURITY.md)
- Changelog & Recent Fixes: [`CHANGELOG.md`](CHANGELOG.md)
- Contributing & Selector Calibration Guide: [`CONTRIBUTING.md`](CONTRIBUTING.md)
- Agent Skill guidance: [`skill/SKILL.md`](skill/SKILL.md)
- Bug Reports, Selector Updates & Community Discussions: [GitHub Issues](https://github.com/Lin830326/gemcast/issues) · [GitHub Discussions](https://github.com/Lin830326/gemcast/discussions)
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
| **Gemcast** *(this repo, formerly `gemini-cdp-chrome-mcp`)* | 0-browser-token single-window Chrome CDP cast MCP & native AGY plugin with Fail-Closed DLP bundler, 0-token projector, and A-Lang Z3 guards. |
| **[Eng Toolkit](https://github.com/Lin830326/eng-toolkit)** | Unit-checked, reproducible multi-domain engineering calculation MCP server. |
| **[Tactile HTML Editor](https://github.com/Lin830326/tactile-html-editor)** | Single-file, offline human-AI co-editing HTML table workbench with full provenance tracking. |
