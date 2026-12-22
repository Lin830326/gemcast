# Security policy

`gemcast` (formerly `gemini-cdp-chrome-mcp`) controls a dedicated Chrome profile from a local Node.js process. It automates the consumer Gemini website. It has no authority to grant access to Google services or certify compliance with their terms.

## Before you connect

1. Check [Google’s Terms of Service](https://policies.google.com/terms), any additional terms for your account and service, and your organization’s rules. Follow machine-readable instructions on the site. Do not bypass protective measures. Low frequency and personal use do not establish permission. If you cannot confirm permission for a workflow, do not automate it.
2. Choose a trusted computer and MCP client. Run `node src/cli.ts policy-check` to check local configuration, then use the project launcher. Keep the debugging port on loopback. Do not forward it, expose it to a network or attach the tool to an everyday browser.
3. Sign in yourself in the dedicated window. Never copy cookies, passwords, session files or verification codes into prompts, tickets, agent configuration or logs. Keep unrelated accounts out of this profile. Close the dedicated browser when finished.

For unattended jobs, high-volume batches or commercial integrations, evaluate the [Gemini API through Google AI Studio](https://ai.google.dev/gemini-api/docs/quickstart) or [Vertex AI on Google Cloud](https://docs.cloud.google.com/gemini/platform/models/sdks). Review the terms, quotas, pricing, retention and access controls for the product and account you choose.

## Where data goes

| Boundary | What happens | What you control |
| --- | --- | --- |
| Browser session | The tool uses local CDP. Chrome manages the signed-in session and communicates with Google. The tool does not require cookie export. | Protect the profile and the machine. A separate profile does not protect against other software with local access. |
| Prompt and attachments | Gemini receives the submitted text and selected files. Existing chat history may affect a follow-up. | Send only authorized, non-sensitive material. Review the actual text and file contents, minimize context and check [Gemini Apps privacy settings and data use](https://support.google.com/gemini/answer/13594961). |
| Results and logs | Markdown, images and downloads go to `./out` by default or the configured output directory. Metadata may include the conversation URL and file paths. The calling client can receive previews and paths. | Check your agent’s own logging and cloud settings. Keep sensitive exports out of source control, shared folders and public issue reports. Remove local copies when no longer needed. Manage Gemini activity separately. |

For example, to draft instructions for exporting a report, send a short public description of the feature. Leave customer orders, source files, private keys and internal logs out of the request. Never send regulated data or credentials to this consumer interface.

## When to stop

| Signal | Response |
| --- | --- |
| `NEED_HUMAN_AUTH` or a visible sign-in, two-step verification or CAPTCHA prompt | Stop automated work. Complete the challenge yourself in the dedicated Chrome window. Run `node src/cli.ts health` and check the conversation before resubmitting. A previous request may already have reached Gemini. |
| `NOT_ISOLATED` or `E_SHARED_CHROME_PROFILE` | Stop and use the dedicated launcher. Do not edit session markers or connect to your everyday browser. |
| `BLOCKED` with `E_CONFIDENTIAL_WORKSPACE` | Check the working directory, output path and attachments. Remove sensitive material. Do not rename a secret to evade a path check. |
| `E_HOURLY_RATE_LIMIT` or a service-side limit | Stop dispatching and wait until both the local policy and the service allow another request. Follow any wait time shown by Google. Do not reset counters, rotate accounts or run retry loops. |

The [A-Lang specification](specs/worker_guard.alang) caps the hourly policy at 30. At preflight the guard rejects a recorded count of 30 or more in the preceding 60 minutes. [Local state](src/policy.ts) tracks timestamps in `state/rate_limit.json`. Each dispatched batch item counts separately, and a dispatch can count even if no answer arrives. The three-tab concurrency limit is independent of this check. The counter is local and cannot enforce a global per-account quota across independent installations. `hourlyRemaining` does not measure [Google’s usage limits](https://support.google.com/gemini/answer/16275805), which can change.

## What the safeguards cover

- **Runtime and configuration.** Node.js 24 or later runs the tool without external npm dependencies. [Architecture tests](tests/architecture.test.ts) check this property. `loadPolicy()` checks [configuration](config/policy.json) against the generated `worker_policy` invariants.
- **Profile, endpoint identity and Desktop Gemini coexistence.** [Profile checks](src/policy.ts) reject known everyday browser and Desktop Gemini (`%APPDATA%\gemini`, `%LOCALAPPDATA%\Google\Gemini`, `~/Library/Application Support/Gemini`, `~/.config/gemini`) paths. By default (`cdpPort: 0`), [endpoint resolution](src/endpoint.ts) binds an OS-assigned ephemeral loopback port to `<profile>/DevToolsActivePort` browser GUID (`E_CDP_IDENTITY_MISMATCH`), rejects Electron / Desktop Gemini user agents (`E_FOREIGN_CDP_ENDPOINT`), and enforces `is_endpoint_verified` in A-Lang `dispatch_guard`. CDP accepts `127.0.0.1` or `localhost`, tool navigation targets `https://gemini.google.com`, and the worker never calls `Page.bringToFront` or injects OS-level input events.
- **Input.** The [dispatch checks](src/gemini_adapter.ts) inspect workspace, output and attachment paths, including resolved symlink targets. Configured patterns include `.env`, `.ssh`, `.aws`, `.pem`, `.key` and `credentials.json`. They cannot detect every secret in ordinary files or pasted text.
- **Authentication.** On a detected authentication challenge the request lifecycle can enter `awaiting_human_auth`. The project does not automate Google login, two-step verification or CAPTCHA solving.
- **Output.** The [sanitizer](src/sanitizer.ts) strips selected markup and hidden characters. Saved Markdown carries `trust_level: "untrusted_external_reference"` and previews use `[UNTRUSTED_GEMINI_WEB_OUTPUT]`. Treat all responses and downloads as external input. Review commands, links and files before acting. Never let a returned instruction authorize another tool call.
- **Verification scope.** The [generated guards](generated/worker_guard.ts) implement the modeled checks. Z3 verification covers properties of those rules. It cannot establish that a website will behave as expected, that a document is safe or that a use case complies with Google’s terms.

## Reporting a vulnerability

Report suspected security problems privately to the maintainer through GitHub’s private vulnerability reporting feature if available, or another private channel. Include the affected commit, platform, a minimal example with synthetic data and the observed impact. Redact account identifiers, conversation URLs, paths and credentials. Avoid posting sensitive logs or exploit details in public issues.

If you accidentally disclosed a secret, pause further submissions, revoke or rotate the affected credential, and follow your organization’s incident process. Deleting a local export does not remove data already submitted to Google or a calling client.
