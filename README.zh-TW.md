# gemini-worker

[English](./README.md) | **繁體中文**

**讓 Coding Agent 當主控、讓網頁版 Gemini 當打工人——以 0 瀏覽器推理 Token、零外部 npm 依賴安全落盤 Markdown 與圖片。**

`gemini-worker` 是一套極簡、可審查的本機 **MCP Stdio Server ＋ CLI** 工具，以 **Node.js 24 原生 TypeScript** 與 **A-Lang Ω v2.2.1 Z3 形式化安全閘門**建置。它會透過**物理隔離的專屬 Chrome Profile** 連接 `gemini.google.com`，將長文調研、Deep Research、生圖或草稿任務外包給網頁版 Gemini，再將清理過的 `.md` 與圖片安全落盤到本機目錄。

---

## 為什麼需要 `gemini-worker`？

讓高階 Coding Agent 透過一般瀏覽器 MCP 一步一步截圖、讀 DOM、點按鈕，光是操作介面就會消耗數萬 Token；而安裝第三方 Chrome 擴充掛載到**日常主力 Chrome**，又會讓所有已登入的分頁、Cookie 與公司內網暴露在風險之中。

| 比較項目 | 第三方 Chrome 擴充 MCP | 一般瀏覽器 MCP（逐步操作） | `gemini-worker` |
| :--- | :--- | :--- | :--- |
| **瀏覽器 Profile** | 直接附掛日常 Chrome（風險面大） | 共用或臨時 Profile | **專屬物理隔離 Profile**（硬阻斷日常 Chrome/Edge/Brave） |
| **外部依賴** | 第三方擴充 ＋ 多層 npm 套件 | Playwright / Puppeteer | **零外部 npm 依賴**（僅用 Node 24 原生 `node:*` / `fetch` / `WebSocket`） |
| **主控 Token 消耗** | 中～高 | 高（每步都進 LLM 迴圈） | **極低（1 次工具呼叫、0 瀏覽器推理 Token）** |
| **安全邊界把關** | 僅靠提示詞約束 | 僅靠提示詞約束 | **A-Lang Z3 形式化規則 ＋ 不可自簽人工閘門狀態機** |
| **防間接提示詞注入** | 多半缺乏 | 多半缺乏 | **淨化 `.md` ＋ YAML `untrusted_external_reference` ＋ 預覽封套** |

---

## 系統架構

```mermaid
flowchart LR
    Agent["Coding Agent (Antigravity / Claude Code / Cursor / Gemini CLI)"]
    MCP["gemini-worker MCP / CLI (零外部依賴)"]
    Guard["A-Lang Z3 安全閘門 (dispatch_guard + output_guard + worker_lifecycle)"]
    CDP["確定性 CDP Client (僅限 127.0.0.1 本機迴路)"]
    Chrome["專屬隔離 Chrome Profile (GeminiWorkerChrome -> gemini.google.com)"]
    Out["淨化產物 (.md + 圖片)"]

    Agent -->|"單次呼叫 gemini_ask"| MCP
    MCP --> Guard
    Guard -->|"通過"| CDP
    CDP --> Chrome
    Chrome -->|"Markdown + 白名單圖片"| MCP
    MCP -->|"淨化 + output_guard"| Out
    Out -->|"mdPath + 不可信預覽封套"| Agent
```

### 核心安全保證
- **零外部 npm 依賴**：`package.json` 的 `dependencies` 與 `devDependencies` 皆為 `{}`（由 `tests/architecture.test.ts` 強制檢查）。
- **Profile 物理隔離**：在 Windows、macOS 與 Linux 上皆硬性拒絕日常 Chrome／Chromium／Edge／Brave Profile（`E_SHARED_CHROME_PROFILE`）。
- **本機迴路 ＋ 網域白名單**：CDP 鎖死 `127.0.0.1` / `localhost`，導航僅放行 `https://gemini.google.com`。
- **資安憑證與金鑰硬阻斷**：自動封鎖 `.ssh`、`.aws`、`.gnupg`、`.azure`、`.kube`、`.gemini/config` 及 `.env`、`.env.*`、`.pem`、`.key`、`.p12`、`.pfx`、`id_rsa`、`id_ed25519`、`credentials.json`、`secrets.json`（並防符號連結逃逸）。
- **人工介入驗證（絕不繞過）**：遇到 Google 登入頁或驗證碼時，強制轉入 `NEED_HUMAN_AUTH`（`awaiting_human_auth`），交由你在隔離視窗手動操作。
- **防 Indirect Prompt Injection**：清除 `<script>`、`<iframe>`、控制字元與零寬／雙向字元，並將回傳預覽包覆於 `[UNTRUSTED_GEMINI_WEB_OUTPUT]`。

完整威脅模型請見 [SECURITY.md](./SECURITY.md)。

---

## 快速開始

### 環境需求
- **Node.js `>= 24`**（免執行 `npm install`！）
- **Google Chrome**（或 Chromium）

### 1. 取得專案並驗證測試

```bash
git clone https://github.com/Lin830326/gemini-worker.git
cd gemini-worker
npm test
```

### 2. 啟動專屬隔離 Chrome

**Windows（PowerShell）：**
```powershell
.\scripts\start-worker-chrome.ps1
```

**macOS / Linux（Bash）：**
```bash
chmod +x ./scripts/start-worker-chrome.sh
./scripts/start-worker-chrome.sh
```

首次啟動請在跳出的獨立視窗中手動登入 Google 帳號（僅需登入一次，Cookie 會獨立保存在 `GeminiWorkerChrome`）。

### 3. 驗證狀態與 CLI 測試

```bash
node src/cli.ts policy-check
node src/cli.ts health
node src/cli.ts probe

# 派發任務並將 Markdown（與生成圖片）落盤至 ./out
node src/cli.ts ask --prompt "請用繁體中文整理 Node.js 24 原生 TypeScript type-stripping 的實務注意事項" --out ./out

# 收割目前分頁既有結果（例如手動跑完 Deep Research 後一鍵匯出）
node src/cli.ts export --scope latest --out ./out
```

---

## 掛載到各大 MCP 客戶端

`gemini-worker` 僅暴露 **4 個精簡工具**，極致節省主控上下文：
- `gemini_health`：檢查隔離 Chrome、登入狀態與本小時剩餘派工額度。
- `gemini_ask`：派單（`chat` / `deep_research` / `image`），可選上傳附件並將 `.md` 與圖片寫入 `outDir`。
- `gemini_export_current`：不送新提示詞，直接收割目前 `gemini.google.com` 分頁回覆（`latest` 或 `all`）與圖片。
- `gemini_probe`：唯讀診斷 `config/selectors.json` 命中狀態。

### Google Antigravity（`~/.gemini/config/mcp_config.json`）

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

將相同設定加入對應的 MCP 設定檔（`~/.claude.json`、`~/.gemini/settings.json` 或 `.cursor/mcp.json`）；Windows JSON 路徑請使用雙反斜線，例如 `"C:\\path\\to\\gemini-worker\\src\\mcp_server.ts"`。

### 選配：安裝 Agent Skill

將 [`skill/SKILL.md`](./skill/SKILL.md) 複製至你的全域技能目錄（Antigravity 為 `~/.gemini/config/skills/gemini-worker/SKILL.md`），即可引導主控何時派工及遵守安全紅線。

---

## 維護與注意事項

- **Gemini 網頁版改版？** 執行 `node src/cli.ts probe` 查看未命中的元素，只需更新 [`config/selectors.json`](./config/selectors.json)，無須改動核心程式碼。
- **速率限制與使用條款**：預設於 [`specs/worker_guard.alang`](./specs/worker_guard.alang) 鎖定每小時上限 30 次派工。若是無人值守的高頻正式管線，建議改用官方 Gemini API。

---

## 授權條款

[MIT](./LICENSE)
