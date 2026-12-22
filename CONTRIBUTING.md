# Contributing to `gemcast`

Thank you for your interest in contributing! `gemcast` (formerly `gemini-cdp-chrome-mcp`) prioritizes **minimalism, zero supply-chain bloat, and provable safety invariants**.

## Prerequisites

- **Node.js `>= 24`** (native TypeScript type-stripping, `fetch`, `WebSocket`, and `node:test`)
- **Optional**: [`alang` CLI `>= 2.2.1`](https://github.com/Lin830326/alang) if you modify `specs/worker_guard.alang`

## Development Workflow

```bash
# Run all tests (45+ tests including Z3-generated tests, mock CDP, MCP stdio, and architecture checks)
npm test

# Verify policy.json against A-Lang worker_policy invariants
node src/cli.ts policy-check
```

## Updating DOM Selectors (When Gemini Web UI Changes)

1. Start the isolated Chrome worker and sign in to `https://gemini.google.com/app`.
2. Run the read-only diagnostic probe:
   ```bash
   node src/cli.ts probe
   ```
3. Update the fallback selector lists in `config/selectors.json` (no core TypeScript changes required).
4. Re-run `npm test`.

## Modifying Security Limits (`specs/worker_guard.alang`)

If you change `specs/worker_guard.alang`, re-verify and regenerate the compiled TypeScript guard and tests:

```bash
npm run spec:check
npm run spec:build
npm test
```

## Pull Request Checklist

- [ ] `package.json` keeps `"dependencies": {}` and `"devDependencies": {}`.
- [ ] All imports in `src/` and `tests/` use only `node:*` or relative `.ts` paths.
- [ ] Code adheres to Node 24 native TypeScript type-stripping rules (`import type`, explicit `.ts` extensions, no `enum`, no `namespace`, no constructor parameter properties).
- [ ] No hardcoded personal paths, credentials, or machine-specific directories.
- [ ] All tests pass on both Windows and Linux (`npm test`).
