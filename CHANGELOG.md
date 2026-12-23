# Changelog

All notable changes to `gemcast` are documented in this file.

## [0.2.0] - 2026-12-23

### Major Fixes & Live Gemini Web (Base-UI) Compatibility / 核心修復與新版網頁適配

- **Base-UI / StyleX DOM Migration (`config/selectors.json`, `src/gemini_adapter.ts`)**
  - Updated selectors for Gemini Web's Base-UI rollout: `section[data-test-id='model-response']`, `section[data-test-id='user-query']`, `button[data-test-id='send-button']`, `button[data-test-id='stop-button']`, `button[data-test-id='new-chat-button']`, `button[role='tab']` (Chat/Task surface switch), `button[aria-label*='開啟輸入選單']` / `Open input menu`, and `input[type='file'][multiple]` (avoiding the camera `accept="image/*"` input).
  - Updated `selectToolMode()` to navigate the new `更多工具 / More tools` submenu, query `role="menuitemcheckbox"`, and avoid unchecking already-enabled tools (`aria-checked="true"`).
  - Added `helium` / `氦` keywords to `fast` model tier switching and aligned `downloadExportedArtifacts()` with `selectors.responseContainer` and `[role="menu"]`.
  - Updated `waitForFreshGeminiReady()` to accept multi-account `/u/<n>/app` URLs.

- **Three-Tier Image Extraction & CORS/Tainted-Canvas Fix (`config/policy.json`, `src/gemini_adapter.ts`)**
  - Added `lh3.google.com`–`lh6.google.com` to `allowedImageHostSuffixes` for Gemini Web's new image CDN.
  - Added **Tier-2 CDP `Network.loadNetworkResource` + `IO.read` streaming** fallback when in-page `fetch()` fails due to CORS and `<canvas>.toDataURL()` throws `Tainted canvases` (zero cookie export, strict host allowlist, bounded by `max_output_bytes`).
  - Added `imageOverflowButton` (`button[data-test-id='image-overflow-menu-button']`, the `...` overlay on generated images) to polling & extraction as a reliable image-ready signal, plus **Tier-3 `... → Download` fallback** (`downloadImagesViaOverflowMenu()`) when Tier 1 & Tier 2 capture 0 images (cleanly staged, validated via A-Lang `output_guard`, temp folder auto-cleaned).
  - Prevented image-only responses from falling back to `root.innerText` and leaking button labels (`編輯` / `more_horiz`).

- **Streaming Detection & Clean Markdown Serialization (`src/gemini_adapter.ts`)**
  - Long-poll loop now checks `data-turn-status="streaming"` and `data-testid="chat-turn-thinking"` in addition to `stopButton`.
  - `IN_PAGE_MARKDOWN_SERIALIZER_FN` strips `role="toolbar"`, `data-testid="chat-thought-card"`, `data-stream-block*="FollowUp"`, and Base-UI's `data-hide-from-message-actions` list marker wrapper (eliminating duplicate `1. 1.` numbering), honors `<ol start="N">`, and preserves whitespace outside `**bold**` / `*italic*` next to inline `` `code` ``.
  - `export --scope all` now serializes `user-query` via `serializeNodeToMarkdown()` so copy/edit icon buttons do not pollute exported transcripts.

- **Startup Race, Endpoint Hardening & CLI Usability (`src/gemini_adapter.ts`, `src/endpoint.ts`, `src/cli.ts`)**
  - Fixed `checkHealth()`, `probeSelectors()`, and `ask()` falsely treating `about:blank` as `READY` immediately after `launch` before initial navigation completes (`waitForPageAuthReady()`).
  - Hardened `resolveEndpoint()` to validate `marker.browserWsPath` against `/^\/devtools\/browser\/[A-Za-z0-9-]{8,}$/` (rejecting malformed paths with `E_CDP_IDENTITY_UNVERIFIED`).
  - Enhanced `src/cli.ts`: added `--in` alias for `--input`, multi-value space-separated arguments (`--file a b`, `--in r1 r2`), `--key=value` syntax (`--session-key=arch`, `--port=0`), and strict `--port` range validation (`0..65535`).
  - Fixed `README.md` / `README.zh-TW.md` `bundle` & `bundle-verify` CLI examples.

- **Single-Tab Multi-Turn First & Ecosystem Upgrades (`plugin/`, `src/bundler.ts`, `src/projector.ts`, `src/launcher.ts`)**
  - Codified single-tab multi-turn conversation priority (`sessionKey` + `newChat: false`) in `SKILL.md` and `AGENTS.md`, reserving extra tabs / `gemini_ask_batch` for independent parallel reviews, unrelated topics, or isolated `mode: "image"`.
  - Added native Antigravity Plugin packaging (`npm run plugin:build`), clean undebugged `node src/cli.ts login` command for fresh devices/networks, Fail-Closed DLP `bundle` / `bundle-verify` (with Windows 8.3 short-path alignment via `realpathSync.native`), and 0-token `project` consensus triage.
  - Expanded automated test suite to **90 passing `node:test` cases** with zero external npm dependencies.

## [0.1.0] - 2026-12-19

- Initial release of zero-dependency Node.js >= 24 isolated Chrome CDP bridge, A-Lang Ω Z3 guards (`dispatch_guard`, `output_guard`, `worker_policy`, `worker_lifecycle`), cross-process `FileLease` + `SessionStore` + `HourlyRateLimiter`, and MCP Stdio + CLI dual entrypoints.
