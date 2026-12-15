# Security Policy

`gemini-worker` is designed as a **zero-dependency, defense-in-depth** alternative to third-party Chrome extension MCP bridges that attach to a user's daily browser profile.

## Security Architecture & Invariants

1. **Zero External Runtime Dependencies**:
   - `package.json` enforces `"dependencies": {}` and `"devDependencies": {}` (verified by `tests/architecture.test.ts`).
   - Only Node.js 24 built-in modules (`node:*`, `globalThis.fetch`, `globalThis.WebSocket`) are used.
2. **Physical Chrome Profile Isolation**:
   - The launcher scripts (`scripts/start-worker-chrome.ps1` / `scripts/start-worker-chrome.sh`) and `src/policy.ts` refuse default daily Chrome, Chromium, Edge, and Brave profile paths on Windows, macOS, and Linux.
   - `verifySessionMarker` requires a dedicated `GeminiWorkerChrome` directory containing `worker-session.json` matching the configured loopback port.
3. **Loopback-Only CDP & Strict Origin Allowlist**:
   - CDP connections are restricted to `127.0.0.1` / `localhost`.
   - Navigation is restricted to `https://gemini.google.com` (`E_DISALLOWED_ORIGIN`).
4. **Formal A-Lang Z3 Guards (`specs/worker_guard.alang`)**:
   - Pre-dispatch rule `dispatch_guard` and post-sanitize rule `output_guard` are Z3-verified (`alang check --z3 --strict`) and compiled to zero-dependency TypeScript (`generated/worker_guard.ts`).
   - `loadPolicy()` validates `config/policy.json` against `worker_policy` invariants at startup so config edits cannot silently loosen hard safety limits.
5. **Credential & Secret Path Blocking**:
   - Paths and symlink targets matching `.ssh`, `.aws`, `.gnupg`, `.azure`, `.kube`, `.gemini/config`, `.env`, `.env.*`, `.pem`, `.key`, `.p12`, `.pfx`, `id_rsa`, `id_ed25519`, `credentials.json`, or `secrets.json` are blocked prior to any CDP call (`E_CONFIDENTIAL_WORKSPACE`).
6. **Untrusted Output Quarantine (Anti-Indirect Prompt Injection)**:
   - Returned Markdown is sanitized (`<script>`, `<iframe>`, control chars, zero-width/bidi chars stripped), saved with `trust_level: "untrusted_external_reference"` YAML frontmatter, and wrapped in an explicit `[UNTRUSTED_GEMINI_WEB_OUTPUT]` preview envelope.
7. **Human-in-the-Loop Authentication & CAPTCHA Policy**:
   - `gemini-worker` **never** automates Google login or attempts to solve/bypass CAPTCHAs or anti-bot challenges.
   - Whenever login or verification is detected, the A-Lang lifecycle transitions to `awaiting_human_auth` (`NEED_HUMAN_AUTH`) and asks the user to act manually in the Chrome window.

## Out-of-Scope / User Responsibilities

- Do not log in to unrelated sensitive accounts (banking, corporate intranet, password managers) inside the dedicated `GeminiWorkerChrome` profile.
- Do not submit sensitive secrets, private keys, or regulated data to consumer web AI interfaces.
- Respect Google's Terms of Service and rate limits.

## Reporting a Vulnerability

If you discover a security issue (for example, a path-traversal bypass, origin-allowlist bypass, or symlink escape), please open a private security advisory on GitHub or report it responsibly without publishing exploit payloads publicly first.
