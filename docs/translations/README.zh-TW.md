<div align="center">

<img src="../../docs/assets/logo.svg" alt="gemini-cdp-chrome-mcp Logo" width="180" />

<h1>gemini-cdp-chrome-mcp</h1>

<p><b>零外部依賴的本機 Gemini 網頁版確定性派工 Worker — 物理隔離 Chrome CDP、0 瀏覽器推理 Token、A-Lang Z3 形式化安全閘門。</b></p>

<p>
  <a href="#30-秒快速上手"><b>快速上手</b></a> ·
  <a href="#運作流程與視覺圖解">架構圖解</a> ·
  <a href="#mcp-與-cli-整合">MCP / CLI</a> ·
  <a href="../../README.md">English</a> ·
  <b>繁體中文</b>
</p>

<p>
  <a href="../../package.json"><img src="https://img.shields.io/badge/Node-%3E%3D24-339933?logo=node.js&logoColor=white" alt="Node >= 24"/></a>
  <a href="../../package.json"><img src="https://img.shields.io/badge/Deps-0%20npm-0b7285" alt="Zero npm Dependencies"/></a>
  <a href="../../src/mcp_server.ts"><img src="https://img.shields.io/badge/Transport-MCP%20Stdio%20%2B%20CLI-blue" alt="Transport: MCP Stdio + CLI"/></a>
  <a href="https://github.com/Lin830326/alang"><img src="https://img.shields.io/badge/Specs-A--Lang%20%CE%A9-118d4f" alt="Specs: A-Lang Omega"/></a>
  <a href="https://github.com/Lin830326/gemini-cdp-chrome-mcp/actions/workflows/ci.yml"><img src="https://github.com/Lin830326/gemini-cdp-chrome-mcp/actions/workflows/ci.yml/badge.svg" alt="CI"/></a>
</p>

</div>

---

> **100% 本機執行 · 零遙測 · 零外部 npm 依賴。** 原生運行於 **Node >= 24**（`node:*`、`fetch`、`WebSocket`），僅透過 `127.0.0.1` 本機迴路 CDP 連線至**物理隔離的專屬 Chrome Profile**，並由 Z3 驗證的 [`A-Lang Ω`](https://github.com/Lin830326/alang) 安全閘門、多分頁槽位鎖定與不可信輸出隔離保護（[完整架構見下方](#核心架構)）。

與其把來路不明的第三方 Chrome 擴充附掛在你的日常瀏覽器上，或是讓高階 Coding Agent 透過一般瀏覽器 MCP 一步一步截圖燒掉數萬 Token，**gemini-cdp-chrome-mcp** 讓任意支援 MCP 的主控代理（**Claude Code、OpenAI Codex CLI、Cursor、Antigravity、Gemini CLI**）只花 **1 次確定性工具呼叫（0 瀏覽器推理 Token）**，就把深度研究、長文草稿、高畫質生圖與雲端沙盒 `.pptx`/`.pdf` 產出安全委派給網頁版 Gemini 並自動落盤。

- **零外部 npm 依賴。** 全程採用 **Node >= 24** 原生 TypeScript type-stripping、`globalThis.fetch`、`globalThis.WebSocket` 與 `node:test`，`dependencies` 與 `devDependencies` 皆為 `{}`（[package.json](../../package.json)）。
- **物理隔離 Chrome Profile 與硬性安全邊界。** 跨 Windows / macOS / Linux 硬阻斷日常 Chrome、Chromium、Edge、Brave Profile（`E_SHARED_CHROME_PROFILE`），CDP 鎖死 `127.0.0.1`（`E_NON_LOOPBACK_CDP`），導航僅放行 `https://gemini.google.com`（`E_DISALLOWED_ORIGIN`），並攔截 `.env`、`.pem`、`.key`、`.ssh`、`.aws` 等憑證路徑與符號連結逃逸。
- **0-Token 確定性派工與全類型產物收割。** 支援模型切換（`auto` / `fast` / `thinking` / `pro`，自動略過付費升級鎖定項）、對話／任務切換（`chat` / `task`）、本機檔案上傳（`attachPaths`）、同 Session 續聊防重複送出、多分頁平行派工（`gemini_ask_batch`，上限 3 併發）、GFM Markdown 轉換、離屏 `<canvas>` 擷取已註銷 `blob:` 原圖，以及自動點擊匯出下載 `.pptx`/`.pdf`。
- **防間接提示詞注入與人工驗證閘門。** 自動清除 `<script>`、`<iframe>`、控制字元與零寬／雙向字元，寫入 `trust_level: "untrusted_external_reference"` YAML Frontmatter 與 `[UNTRUSTED_GEMINI_WEB_OUTPUT]` 封套；遇登入頁或 CAPTCHA 強制暫停回傳 `NEED_HUMAN_AUTH`，絕不繞過驗證。

> [!NOTE]
> **由 [`A-Lang`](https://github.com/Lin830326/alang) 形式化規格驅動**（與 [`state-loop`](https://github.com/Lin830326/state-loop) 同屬 [`Lin830326`](https://github.com/Lin830326) 開源生態）：前置派工閘門（`dispatch_guard`）、輸出上限（`output_guard`）、政策結晶記憶（`.alang-cas` `worker_policy`）與 `worker_lifecycle` 狀態機（[`specs/worker_guard.alang`](../../specs/worker_guard.alang)）皆經 Z3 `--strict` 證明。

---

## 30 秒快速上手

僅需 **Node >= 24** 與 **Google Chrome**（免執行 `npm install`；僅在修改 `specs/worker_guard.alang` 時才需安裝 `alang` CLI）。

```bash
# 1. 取得專案並執行全部 49 項測試（Z3 規格測試、本機 CDP/WS、Worker、平行批處理、MCP Stdio 與架構純淨度）
git clone https://github.com/Lin830326/gemini-cdp-chrome-mcp.git
cd gemini-cdp-chrome-mcp
npm test

# 2. 啟動專屬隔離 Chrome（Windows PowerShell 或 macOS / Linux Bash）
.\scripts\start-worker-chrome.ps1          # Windows
# ./scripts/start-worker-chrome.sh         # macOS / Linux

# 3. 首次在隔離 Chrome 視窗手動登入一次 Google 帳號，接著驗證並派單
node src/cli.ts health
node src/cli.ts probe
node src/cli.ts ask --prompt "請用繁體中文整理 Node.js 24 原生 TypeScript 注意事項" --out ./out
```

上傳檔案、切換模型生圖、多分頁平行派工或一鍵收割既有分頁：

```bash
# 上傳本機檔案讓網頁版 Gemini 閱讀分析
node src/cli.ts ask --attach ./README.md --prompt "請整理這份 README 的 3 大核心亮點" --out ./out

# 切換模型並生圖（自動落盤 .md + 高畫質 .png）
node src/cli.ts ask --surface chat --model thinking --mode image --prompt "畫一張 16:9 技術架構圖..." --out ./out

# 多分頁平行派工（上限 3 併發，自動鎖定各自 tabId 互不串台）
node src/cli.ts batch --file tasks.json --concurrency 2

# 一鍵收割目前分頁的 Markdown、圖片與雲端沙盒產出的 .pptx/.pdf
node src/cli.ts export --scope latest --out ./out
```

---

## 運作流程與視覺圖解

在 [`GeminiWorker`](../../src/gemini_adapter.ts) 內部，每一次請求皆依循 **0-Token 確定性受控管線**：

```text
  主控呼叫 ─▶ A-Lang Z3 前置閘門 (dispatch_guard：本機迴路、隔離 Profile、網域白名單、憑證阻斷、每小時限流)
                    │
                    ├─[攔截]─────────────────▶ BLOCKED（零 CDP 流量）
                    ├─[需登入 / CAPTCHA]──────▶ NEED_HUMAN_AUTH（強制人工驗證閘門）
                    │
                    └─[放行]──▶ 分頁槽位鎖定 (sessionKey / busyTargetIds) + 短暫送出互斥鎖
                                      │
                                      ▼
                       確定性 CDP 控制（切模型 / 切對話任務 / 上傳檔案 / 輪詢等待，0 LLM Token）
                                      │
                                      ▼
                       擷取 GFM Markdown + 離屏 Canvas 抓圖 + 自動下載匯出 .pptx/.pdf
                                      │
                                      ▼
                       淨化器 + A-Lang output_guard (<= 10 MiB) ─▶ 本機 ./out/ 產物 + 不可信預覽封套
```

<p align="center">
  <img src="../../docs/assets/architecture.png" alt="Slide 1：架構總覽（白板手繪風）" width="100%" />
</p>

<p align="center">
  <img src="../../docs/assets/smart-routing.png" alt="Slide 2：自動路由解放 Gemini 價值（白板手繪風）" width="100%" />
</p>

<p align="center">
  <img src="../../docs/assets/security-comparison.png" alt="Slide 3：安全隔離與 3 步快速上手（白板手繪風）" width="100%" />
</p>

---

## 核心架構

| 層級 | 核心模組 | 職責說明 |
|---|---|---|
| **[A-Lang Ω v2.2.1](https://github.com/Lin830326/alang) Z3 閘門與帳本** | [`worker_guard.alang`](../../specs/worker_guard.alang) / [`worker_guard.ts`](../../generated/worker_guard.ts) / `.alang-cas` | Z3 證明的 `dispatch_guard`、`output_guard`、`worker_policy` 結晶記憶（epoch 1）與含 `human_auth` 閘門的 `worker_lifecycle` |
| **安全政策與限流器** | [`policy.ts`](../../src/policy.ts) / [`policy.json`](../../config/policy.json) | 迴路與網域檢查、跨平台日常瀏覽器封鎖、防符號連結逃逸的憑證路徑攔截（`.env`/`.pem`/`.key`/`.ssh`/`.aws`）與每小時 30 次滾動限流 |
| **零依賴 CDP 用戶端** | [`cdp.ts`](../../src/cdp.ts) | Node 24 原生 `fetch` ＋ `WebSocket` 實作的 Chrome DevTools Protocol 用戶端，內建白名單導航、檔案上傳與乾淨關閉 |
| **確定性 Gemini 配接器** | [`gemini_adapter.ts`](../../src/gemini_adapter.ts) / [`selectors.json`](../../config/selectors.json) | 多分頁 `sessionKey` / `busyTargetIds` 槽位鎖定、`submitChain` 互斥鎖、`askBatch`（上限 3 併發）、模型／任務／工具切換、GFM 序列化、離屏 `<canvas>` 抓圖與 `.pptx`/`.pdf` 自動下載 |
| **輸出淨化與隔離** | [`sanitizer.ts`](../../src/sanitizer.ts) | 清除 `<script>`、`<iframe>`、控制字元與零寬／雙向字元；寫入 `untrusted_external_reference` Frontmatter 與 `[UNTRUSTED_GEMINI_WEB_OUTPUT]` 封套 |
| **雙入口（MCP + CLI）** | [`mcp_server.ts`](../../src/mcp_server.ts) / [`cli.ts`](../../src/cli.ts) | 零依賴 JSON-RPC 2.0 Stdio MCP Server（僅暴露 5 個精簡工具）與共用核心 CLI |
| **跨平台啟動腳本與 Skill** | [`start-worker-chrome.ps1`](../../scripts/start-worker-chrome.ps1) / [`start-worker-chrome.sh`](../../scripts/start-worker-chrome.sh) / [`SKILL.md`](../../skill/SKILL.md) | Windows / macOS / Linux 隔離 Chrome 啟動腳本（硬阻斷日常 Profile）與漸進式揭露 Agent Skill |

---

## MCP 與 CLI 整合

`gemini-worker` 僅暴露 **5 個精簡 MCP 工具**，極致節省主控上下文：
- `gemini_health`：檢查隔離 Chrome、登入狀態與本小時剩餘派工額度。
- `gemini_ask`：派單（支援 `surface`、`mode`、`model`、`thinkingLevel`、`attachPaths`、`sessionKey`、`newChat`）並自動落盤 `.md`、圖片與匯出檔。
- `gemini_ask_batch`：於多個獨立分頁平行執行批次任務（上限 3 併發，互不串台）。
- `gemini_export_current`：不送出新提示詞，直接收割目前分頁（`latest` 或 `all`）。
- `gemini_probe`：唯讀診斷 `config/selectors.json` 命中狀態。

加入 **Google Antigravity**（`~/.gemini/config/mcp_config.json`）、**Claude Code**（`~/.claude.json`）、**Gemini CLI**（`~/.gemini/settings.json`）或 **Cursor**（`.cursor/mcp.json`）：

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

**OpenAI Codex CLI**（`~/.codex/config.toml`）：

```toml
[mcp_servers.gemini-worker]
command = "node"
args = ["/path/to/gemini-cdp-chrome-mcp/src/mcp_server.ts"]
```

*（Windows JSON / TOML 設定檔請使用雙反斜線，例如 `"C:\\path\\to\\gemini-cdp-chrome-mcp\\src\\mcp_server.ts"`。）*

---

## 適用場景

| 場景 | Gemini-Worker 的解決方式 |
|---|---|
| 調研、草稿、生圖想省下主控 Coding Agent Token | 瀏覽器控制與等待全程由純 Node.js 執行（`0` 瀏覽器推理 Token），主控只收精簡路徑與預覽 |
| 不願把第三方 Chrome 擴充掛在日常主力瀏覽器 | 零外部 npm 依賴、原始碼透明可審查，並強制實體隔離於 `GeminiWorkerChrome` Profile |
| 同系列簡報視覺圖與 `.pptx` 一條龍產出 | 複用同一個 `sessionKey` 維持視覺風格一致、`<canvas>` 抓原尺寸 PNG，並自動點擊匯出下載 `.pptx`/`.pdf` |
| 同時跑 2～3 個獨立重型任務不想互相干擾 | `gemini_ask_batch` 以 `busyTargetIds` 鎖定不同分頁，僅序列化極短送出階段、生成全程平行 |
| 嚴格防範憑證外洩與超額派工 | A-Lang Z3 `dispatch_guard` 阻斷 `.env`/`.pem`/`.ssh`（含符號連結）並鎖定每小時 30 次上限 |

> **使用條款提醒**：消費型網頁版 `gemini.google.com` 原本設計供人類互動使用，請遵守 Google 服務條款與速率限制。若是無人值守的高頻正式管線，請改用官方 Gemini API。完整安全模型請見 [SECURITY.md](../../SECURITY.md)。

---

## 指令速查與文件

| 指令 | 用途 |
|---|---|
| `npm run spec:check` | 以 `alang check --z3 --strict` 驗證 [`specs/worker_guard.alang`](../../specs/worker_guard.alang) |
| `npm run spec:build` | 編譯規格至 [`generated/worker_guard.ts`](../../generated/worker_guard.ts) 與 [`generated/worker_guard.test.ts`](../../generated/worker_guard.test.ts) |
| `npm run spec:cas:status` | 檢視 `.alang-cas` 內的 `worker_policy` Epoch 與 Merkle 完整性 |
| `npm test` | 執行全部 7 份 `node:test` 套件（49 項測試：Z3 閘門、政策、淨化、本機 CDP/WS、Worker、平行批處理、MCP Stdio 與架構／隱私衛生檢查） |
| `npm run cli` | 執行 `src/cli.ts`（`health`、`probe`、`policy-check`、`ask`、`batch`、`export`） |
| `npm run mcp` | 啟動零依賴 JSON-RPC 2.0 Stdio MCP Server |

- 安全政策與威脅模型：[`SECURITY.md`](../../SECURITY.md)
- 貢獻與 Selector 校正指南：[`CONTRIBUTING.md`](../../CONTRIBUTING.md)
- Agent Skill 指引：[`skill/SKILL.md`](../../skill/SKILL.md)
- 語言版本：[English](../../README.md) | [繁體中文](README.zh-TW.md)
