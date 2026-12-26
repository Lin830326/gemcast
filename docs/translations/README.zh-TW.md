<div align="center">

<h1>gemcast</h1>

<h3>解放你的 Coding Agent 額度！把燒腦思考與長文投射給網頁版 Gemini。</h3>

<p><b>別再拿寶貴的 Antigravity / Claude Code / Codex 額度去燒萬字架構發想、三路紅隊審查、長篇文件與架構圖 — 把省下來的 Token 與乾淨上下文，全部留給最硬核的精準改碼、跨檔除錯與跑通測試。</b></p>

<p>
  <a href="#解放你的用量裝完之後實際能幹嘛"><b>核心效益與實測</b></a> ·
  <a href="#30-秒快速上手"><b>快速上手</b></a> ·
  <a href="#運作流程與視覺圖解">架構圖解</a> ·
  <a href="#mcpcli-與原生-antigravity-plugin-整合">MCP / Plugin</a> ·
  <a href="#使用準則">使用準則</a> ·
  <a href="../../llms.txt"><code>llms.txt</code></a> ·
  <a href="../../README.md">English</a> ·
  <b>繁體中文</b>
</p>

<p>
  <a href="https://github.com/Lin830326/gemcast/releases/latest"><img src="https://img.shields.io/github/v/release/Lin830326/gemcast?color=0b7285" alt="Latest Release"/></a>
  <a href="../../package.json"><img src="https://img.shields.io/badge/Node-%3E%3D24-339933?logo=node.js&logoColor=white" alt="Node >= 24"/></a>
  <a href="../../package.json"><img src="https://img.shields.io/badge/Deps-0%20npm-0b7285" alt="Zero npm Dependencies"/></a>
  <a href="../../src/mcp_server.ts"><img src="https://img.shields.io/badge/Transport-MCP%20Stdio%20%2B%20CLI%20%2B%20AGY%20Plugin-blue" alt="Transport: MCP Stdio + CLI + AGY Plugin"/></a>
  <a href="https://github.com/Lin830326/alang"><img src="https://img.shields.io/badge/Specs-A--Lang%20%CE%A9-118d4f" alt="Specs: A-Lang Omega"/></a>
  <a href="https://github.com/Lin830326/gemcast/actions/workflows/ci.yml"><img src="https://github.com/Lin830326/gemcast/actions/workflows/ci.yml/badge.svg" alt="CI"/></a>
</p>

<p>
  <img src="../../docs/demo/gemcast-hero.svg" width="100%" alt="Gemcast 混合開發架構：本機 Coding Agent 透過 A-Lang Z3 與 Fail-Closed DLP 閘門，在單一隔離 Chrome 視窗內平行派工網頁版 Gemini，並以 0-Token 投影取回結構化審查報告。"/>
</p>

<p>
  <img src="../../docs/demo/gemcast-demo.gif" width="768" alt="Gemcast 16 秒實況運鏡示範：Antigravity 即時打字、Fail-Closed DLP 脫敏打包、A-Lang Z3 單視窗 3 分頁流光派工、Gemini 網頁版即時串流、0-Token 報告投影 (-69.1%) 與本機 Diff 修復驗證"/><br/>
  <sub>
    完整 1280×720 30fps H.264 MP4：<a href="../../docs/demo/gemcast-demo.mp4"><code>docs/demo/gemcast-demo.mp4</code></a> ·
    動態向量橫幅：<a href="../../docs/demo/gemcast-hero.svg"><code>docs/demo/gemcast-hero.svg</code></a> ·
    <a href="https://youtu.be/LRex-T8WcMQ"><b>▶ 在 YouTube 觀看兩分鐘中文示範</b></a>
  </sub>
</p>

</div>

---

## 解放你的用量：裝完之後實際能幹嘛？

<p align="center">
  <img src="../../docs/demo/gemcast-impact.svg" width="100%" alt="Gemcast 實測效益圖表：瀏覽器控制 0 Token、審查上下文壓縮 -69.1% 至 -91%、單一視窗 3 路平行約 3 倍加速，以及卸載 42.2K 字元並抓出修復 4 個真實 HIGH 漏洞。"/>
</p>

多數開發者有一半的 **Antigravity、Claude Code、Codex 或 Cursor** 額度與上下文視窗，都耗在「其實不需要 IDE Agent 親自硬扛」的工作上：萬字系統設計、多角度資安紅隊審查、長篇 README 文件、以及系統架構圖繪製。

**gemcast** 透過零依賴、確定性的本機 Chrome CDP 橋接器，把你的主力 Coding Agent 與既有的 **網頁版 Gemini** 組成雙核混編戰隊，讓兩邊各自發揮最強戰力：

| 維度 | 真實端到端實測數據（`PulseRelay` 專案實戰） | 實際帶來的開發優勢 |
|---|---|---|
| **Token 與上下文省量** | **瀏覽器控制 `0` Token** · **審查上下文精簡 `-69.1%`～`-91%`**（`gemcast project` 以 `27 ms` 本機將 `16,613 B → 5,135 B`）· **單專案卸載 `42,000+` 字元**（`24.3K` 規格＋`13.0K` 三路紅隊＋`4.8K` 文件＋`731 KB` 16:9 架構圖） | 分頁操作、上傳、等待串流全由純 Node.js 執行（相較視覺瀏覽器 Agent 每趟燒掉 1～4 萬 Token）；主控 Agent 只讀精簡去重後的 `triage.json`。 |
| **時間與併發優勢** | **單一 Chrome 視窗 3 路平行紅隊**（資安＋併發＋資源洩漏三份深度審查合計約 `182 秒` 同步完成；**零搶前景焦點**） | 不用排隊等 3 輪串行審查、也不會彈一堆視窗打斷工作；網頁版在背景 3 分頁同時算，本機 Coding Agent 可以同步寫碼或跑測試。 |
| **開發品質超越單打獨鬥** | **真實抓出 4 個 HIGH 等級漏洞並全數修復**（IPv6 6to4/Teredo SSRF、`HALF_OPEN` epoch 競態、HMAC 重放視窗、`globalAgent` keep-alive DNS 繞過）→ **`6/6` 安全與競態測試 `340 ms` 全過** | 透過異質第二雙眼做對抗式審查，避開單一代理的思考盲區，讓成品可靠度直接超過單獨使用 Coding Agent。 |

### 省下來的額度與上下文，可以拿去做什麼更困難的任務？

當冗長調研、草稿與多視角審查不再塞爆主控上下文，你的 Coding Agent 就能把完整的額度與最銳利的推理狀態，全部投入**只有本機 IDE Agent 做得到的高難度任務**：
- **更大型的跨檔重構與深層根因除錯（Root-Cause Debugging）** — 上下文保持乾淨，不再改到一半就撞上限或注意力渙散。
- **更嚴格的對抗式驗證迴圈** — 針對紅隊抓出的競態條件與安全邊界，專心補齊混沌測試、壓測與精準修補。
- **無額度焦慮的完整交付物** — 寫完程式同時把中英文 README、16:9 技術架構圖與 `.pptx` 簡報一併交付，完全不用省著寫文件。

| 透過 `gemcast` 投射給網頁版 Gemini | 留在主力 Coding Agent（AGY / Claude Code / Codex） |
|---|---|
| 系統架構發想、技術調研、RFC 規格比較 | 跨檔精準改碼、型別重構與最小化 Diff |
| 3 路平行紅隊審查（`資安` · `併發狀態機` · `連線／洩漏`） | 執行 `npm test`、編譯建置、本地除錯與重現 Bug |
| 長篇 README、上線公告、教學文件與 `.pptx` 簡報 | Git 控管、CI 檢查與涉及本機私密設定的操作 |
| 16:9 系統架構圖與技術配圖（`mode: "image"`） | 逐項驗證外部審查建議後再安全套用至專案 |

---

**把這段指令直接貼給你的 Coding Agent**（Antigravity、Claude Code、Cursor、Codex、Gemini CLI）：

> Clone `https://github.com/Lin830326/gemcast`，執行 `npm test`（90 項測試，Node >= 24 零依賴）與 `node src/cli.ts policy-check`，接著打包安裝原生 Antigravity Plugin（`npm run plugin:build` ＋ `agy plugin install ./plugin`）或將 `src/mcp_server.ts` 掛載為 stdio MCP Server 並呼叫 `gemini_health` 驗證隔離 Chrome 設定檔。

> [!IMPORTANT]
> **瀏覽器控制在本機執行。提示詞和附件會送到 Google。** Node.js 透過本機迴路連接專用 Chrome 設定檔。操作分頁和輪詢回覆不需要額外的模型推理，主控代理和 Gemini 仍可能計入用量。詳見[使用準則](#使用準則)。

- **零外部 npm 依賴。** 全程採用 **Node >= 24** 原生 TypeScript type-stripping、`globalThis.fetch`、`globalThis.WebSocket` 與 `node:test`，`dependencies` 與 `devDependencies` 皆為 `{}`（[package.json](../../package.json)）。
- **獨立 Chrome 設定檔、端點 GUID 身分綁定與桌面版 Gemini 零衝突。** 拒絕 Windows、macOS 和 Linux 上已知的 Chrome、Chromium、Edge、Brave 與 **桌面版 Gemini**（`%APPDATA%\gemini`、`%LOCALAPPDATA%\Google\Gemini`）設定檔路徑（`E_SHARED_CHROME_PROFILE`）；預設採用作業系統自動配發的臨時本機埠（`cdpPort: 0`）並以 `<profile>/DevToolsActivePort` 內隨機 browser GUID 做精確身分綁定（`E_CDP_IDENTITY_MISMATCH`），拒絕 Electron／桌面版除錯端點（`E_FOREIGN_CDP_ENDPOINT`），導航僅放行 `https://gemini.google.com`（`E_DISALLOWED_ORIGIN`），並攔截 `.env`、`.pem`、`.key`、`.ssh`、`.aws` 等憑證路徑與符號連結逃逸；啟動附帶反遮蔽／反節流旗標，且全程零 `Page.bringToFront`（改用 `Emulation.setFocusEmulationEnabled`），絕不搶奪前景焦點或觸發桌面版 Overlay 自動隱藏。
- **確定性派工、跨行程協調與檔案匯出。** 跨行程 `FileLease` 分頁租約（含 fencing token 與死 PID 自動接管）、持久化 `SessionStore` 與原子 `HourlyRateLimiter` 讓多個 MCP 用戶端可同時安全共用同一隔離 Chrome；頁內 `MutationObserver` 事件驅動長輪詢、WS 斷線自動重連（絕不重送 prompt），以及併發可取消的 MCP Stdio（支援 `notifications/cancelled` 與 `notifications/progress` 心跳）。支援模型切換、對話／任務切換、本機檔案上傳、多分頁平行派工、GFM Markdown 轉換、離屏 `<canvas>` 擷取已註銷 `blob:` 原圖與 `.pptx`/`.pdf` 自動下載。
- **防間接提示詞注入與人工驗證閘門。** 自動清除 `<script>`、`<iframe>`、控制字元與零寬／雙向字元，寫入 `trust_level: "untrusted_external_reference"` YAML Frontmatter 與 `[UNTRUSTED_GEMINI_WEB_OUTPUT]` 封套；遇登入頁或 CAPTCHA 強制暫停回傳 `NEED_HUMAN_AUTH`，絕不繞過驗證。

> [!NOTE]
> **由 [`A-Lang`](https://github.com/Lin830326/alang) 形式化規格驅動**（與 [`state-loop`](https://github.com/Lin830326/state-loop) 同屬 [`Lin830326`](https://github.com/Lin830326) 開源生態）：前置派工閘門（`dispatch_guard`）、輸出上限（`output_guard`）、政策結晶記憶（`.alang-cas` `worker_policy`）與 `worker_lifecycle` 狀態機（[`specs/worker_guard.alang`](../../specs/worker_guard.alang)）皆經 Z3 `--strict` 證明。

---

## 使用準則

本專案透過瀏覽器操作消費型網頁版 `gemini.google.com`。它無法增加帳戶額度，也無法保證特定自動化流程符合條款。即使只是偶爾整理公開文件，也請先確認 [Google 服務條款](https://policies.google.com/terms?hl=zh-TW)、帳戶適用的服務規則和組織政策。請遵守網頁上的機器可讀指示，切勿規避保護措施。

| 情境 | 建議做法 |
| --- | --- |
| 第一次使用 | 新設備／新網段請先執行 `node src/cli.ts login`（以無 `--remote-debugging-port` 的純原生 Chrome 開啟隔離 Profile 親手登入，避免觸發「不安全登入」），登入完關閉視窗後再跑 `launch`。不要從日常瀏覽器複製 Cookie，也不要對外開放偵錯連接埠。 |
| 準備提示詞和附件 | 只分享有權交給 Google 處理的資料。例如要寫客服教學，提供三行公開功能說明即可，無須上傳整個專案或客戶訂單。即使檔名通過檢查，也要先核對內容。詳見 [Gemini 隱私權說明](https://support.google.com/gemini/answer/13594961?hl=zh-Hant)。 |
| 登入、兩步驟驗證或 CAPTCHA | 收到 `NEED_HUMAN_AUTH` 時停止派工。在專用視窗親自完成驗證，執行 `node src/cli.ts health`，並先確認上一筆是否已送出，避免重複提交。 |
| 遇到限流 | A-Lang 在派工前檢查過去 60 分鐘的本機紀錄，上限為 30 次。批次中的各項任務分開計次。`hourlyRemaining` 只反映本機紀錄，[Gemini 用量限制](https://support.google.com/gemini/answer/16275805?hl=zh-Hant) 可能更早生效。任一方限流就暫停。 |
| 取得回覆 | 檢查預覽、Markdown 和下載檔，切勿直接執行回覆中的指令。避免把匯出內容提交到公開儲存庫。 |

高頻批次、商業整合或無人值守的工作，建議評估 [Gemini API（Google AI Studio）](https://ai.google.dev/gemini-api/docs/quickstart) 或 [Vertex AI](https://docs.cloud.google.com/gemini/platform/models/sdks)，並核對適用條款、額度、費用與資料處理政策。防護範圍及遭到阻擋後的處理方式詳見 [SECURITY.md](../../SECURITY.md)。

---

## 30 秒快速上手

僅需 **Node >= 24** 與 **Google Chrome**（免執行 `npm install`；僅在修改 `specs/worker_guard.alang` 時才需安裝 `alang` CLI）。

```bash
# 1. 取得專案並執行全部 90 項測試（Z3 規格、DLP 脫敏打包、0-Token 報告投影、跨行程協調／混沌測試、端點身分驗證、CDP/WS、Worker、併發 MCP Stdio 與架構純淨度）
git clone https://github.com/Lin830326/gemcast.git
cd gemcast
npm test
node src/cli.ts policy-check

# 2. 新設備／新網段首次登入（以純原生無除錯埠、無額外旗標的 Chrome 開啟隔離 Profile，避免 Google 顯示「這個瀏覽器或應用程式可能不安全」）
node src/cli.ts login
# 在專用視窗內親手完成 Google 登入並確認看到 Gemini 首頁後，關閉該視窗。

# 3. 啟動專屬隔離 Chrome 供 CDP 派工（自動臨時迴路埠 + DevToolsActivePort GUID + 反遮蔽旗標）
node src/cli.ts launch                      # 跨平台（或 .\scripts\start-worker-chrome.ps1 / bash ./scripts/start-worker-chrome.sh）

# 4. 確認 doctor / health 顯示 READY 後開始派工
node src/cli.ts doctor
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

# Fail-Closed 確定性脫敏打包＋SHA-256 防篡改檢驗
node src/cli.ts bundle --root ./my-app --file src/server.ts src/auth.ts --out ./out/bundle.md
node src/cli.ts bundle-verify --manifest ./out/bundle.md.manifest.json

# 單一視窗內 3 分頁平行紅隊派工（不彈多視窗、不搶前景焦點）
node src/cli.ts batch --file tasks.json --concurrency 3

# 0-Token 本機報告投影壓縮（共識去重＋間接注入隔離，精簡 69%～91% 上下文）
node src/cli.ts project --in ./out/redteam-a.md ./out/redteam-b.md ./out/redteam-c.md --out ./out/triage.json

# 一鍵收割目前分頁的 Markdown、圖片與雲端沙盒產出的 .pptx/.pdf
node src/cli.ts export --scope latest --out ./out
```

---

## 運作流程與視覺圖解

在 [`GeminiWorker`](../../src/gemini_adapter.ts) 內部，每一次請求皆依循 **派工與輸出檢查流程**：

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
| **Fail-Closed DLP 打包與 0-Token 投影** | [`bundler.ts`](../../src/bundler.ts) / [`projector.ts`](../../src/projector.ts) | `git ls-files` 白名單、密鑰與高熵 Fail-Closed 阻斷、私網 IP 與家目錄自動脫敏、SHA-256 防 TOCTOU 校驗，以及 0-Token 審查共識去重壓縮（精簡 69%～91%） |
| **三棲入口（MCP + CLI + 原生 AGY Plugin）** | [`mcp_server.ts`](../../src/mcp_server.ts) / [`cli.ts`](../../src/cli.ts) / [`build-plugin.mjs`](../../scripts/build-plugin.mjs) | 零依賴 JSON-RPC 2.0 Stdio MCP Server（僅暴露 5 個精簡工具）、共用核心 CLI 與原生 Antigravity 外掛打包腳本 |
| **跨平台啟動腳本與 Skill** | [`start-worker-chrome.ps1`](../../scripts/start-worker-chrome.ps1) / [`start-worker-chrome.sh`](../../scripts/start-worker-chrome.sh) / [`SKILL.md`](../../skill/SKILL.md) | Windows / macOS / Linux 隔離 Chrome 啟動腳本（硬阻斷日常 Profile）與漸進式揭露 Agent Skill |

---

## MCP、CLI 與原生 Antigravity Plugin 整合

若使用 **Google Antigravity**，可直接編譯安裝為原生外掛（內含 MCP Server、Skill 與 Rules）：

```bash
npm run plugin:build
agy plugin validate ./plugin --strict
agy plugin install ./plugin
```

若已用 `node` 直接啟動 `src/mcp_server.ts`，原有路徑可沿用。套件指令提供 `gemcast`（CLI）與 `gemcast-server`（MCP 伺服器），並保留舊別名 `gemini-cdp-chrome-mcp`／`gemini-cdp-chrome-mcp-server`。更新既有設定即可，不必重複註冊。

`gemcast` 僅暴露 **5 個精簡 MCP 工具**，極致節省主控上下文：
- `gemini_health`：檢查隔離 Chrome、登入狀態與依本機最近 60 分鐘紀錄計算的剩餘派工次數。
- `gemini_ask`：派單（支援 `surface`、`mode`、`model`、`thinkingLevel`、`attachPaths`、`sessionKey`、`newChat`）並自動落盤 `.md`、圖片與匯出檔。
- `gemini_ask_batch`：於單一 Chrome 視窗內的多個獨立分頁平行執行批次任務（上限 3 併發、`maxTabs: 6` 分頁池，互不串台）。
- `gemini_export_current`：不送出新提示詞，直接收割目前分頁（`latest` 或 `all`）。
- `gemini_probe`：唯讀診斷 `config/selectors.json` 命中狀態。

加入 **Claude Code**（`~/.claude.json`）、**Gemini CLI**（`~/.gemini/settings.json`）、**Cursor**（`.cursor/mcp.json`）或獨立設定 **Antigravity**（`~/.gemini/config/mcp_config.json`）：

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

**OpenAI Codex CLI**（`~/.codex/config.toml`）：

```toml
[mcp_servers.gemcast]
command = "node"
args = ["/path/to/gemcast/src/mcp_server.ts"]
```

*（Windows JSON / TOML 設定檔請使用雙反斜線，例如 `"C:\\path\\to\\gemcast\\src\\mcp_server.ts"`。）*

---

## 適用場景

| 場景 | gemcast 的解決方式 |
|---|---|
| 調研、草稿、生圖想省下主控 Coding Agent Token | 瀏覽器控制與等待全程由純 Node.js 執行（`0` 瀏覽器推理 Token），主控只收精簡路徑與預覽 |
| 不願把第三方 Chrome 擴充掛在日常主力瀏覽器 | 零外部 npm 依賴、原始碼透明可審查，並使用專屬的 `GeminiWorkerChrome` Profile |
| 同系列簡報視覺圖與 `.pptx` 一條龍產出 | 複用同一個 `sessionKey` 維持視覺風格一致、`<canvas>` 抓原尺寸 PNG，並自動點擊匯出下載 `.pptx`/`.pdf` |
| 同時跑 2～3 個獨立重型任務不想互相干擾 | `gemini_ask_batch` 以 `busyTargetIds` 鎖定不同分頁，僅序列化極短送出階段、生成全程平行 |
| 嚴格防範憑證外洩與超額派工 | A-Lang Z3 `dispatch_guard` 阻斷 `.env`/`.pem`/`.ssh`（含符號連結），並在派工前檢查最近 60 分鐘是否已達 30 次 |

---

## 指令速查與文件

| 指令 | 用途 |
|---|---|
| `npm run spec:check` | 以 `alang check --z3 --strict` 驗證 [`specs/worker_guard.alang`](../../specs/worker_guard.alang) |
| `npm run spec:build` | 編譯規格至 [`generated/worker_guard.ts`](../../generated/worker_guard.ts) 與 [`generated/worker_guard.test.ts`](../../generated/worker_guard.test.ts) |
| `npm run spec:cas:status` | 檢視 `.alang-cas` 內的 `worker_policy` Epoch 與 Merkle 完整性 |
| `npm test` | 執行全部 10 份 `node:test` 套件（90 項測試：Z3 閘門、DLP 打包、0-Token 投影、政策、淨化、跨行程協調／混沌測試、端點身分驗證、CDP/WS、Worker、併發 MCP Stdio 與架構／隱私衛生檢查） |
| `npm run cli` | 執行 `src/cli.ts`（`login`、`launch`、`doctor`、`health`、`probe`、`policy-check`、`bundle`、`bundle-verify`、`project`、`ask`、`batch`、`export`） |
| `npm run plugin:build` | 打包原生 Google Antigravity Plugin 至 `./plugin`（`gemcast` + `gemcast-cdp`） |
| `npm run mcp` | 啟動零依賴 JSON-RPC 2.0 Stdio MCP Server |

- 安全政策與威脅模型：[`SECURITY.md`](../../SECURITY.md)
- 版本更新日誌與修復紀錄：[`CHANGELOG.md`](../../CHANGELOG.md)
- 貢獻與 Selector 校正指南：[`CONTRIBUTING.md`](../../CONTRIBUTING.md)
- Agent Skill 指引：[`skill/SKILL.md`](../../skill/SKILL.md)
- 錯誤回報、網頁改版回饋與社群討論區：[GitHub Issues](https://github.com/Lin830326/gemcast/issues) · [GitHub Discussions](https://github.com/Lin830326/gemcast/discussions)
- 語言版本：[English](../../README.md) | [繁體中文](README.zh-TW.md)

---

## 生態系工具矩陣

屬於由 **[State-Loop](https://github.com/Lin830326/state-loop)** 領銜的 **A-Lang Ω** 確定性 AI 工程工具鏈：

| 專案 | 定位與核心能力 |
| --- | --- |
| **[State-Loop](https://github.com/Lin830326/state-loop)** | **主力 AI 執行與治理核心** — 零依賴 Node.js >= 24 `State over Action` + `Dual-Loop` 運行時（`0.0% ASR`、`0-token` 結晶快取、`1 秒`回滾），支援選配 A-Lang Ω Z3 策略閘門。 |
| **[A-Lang Ω](https://github.com/Lin830326/alang)** | Z3 形式驗證策略語言（`.alang`），將 [`specs/worker_guard.alang`](../../specs/worker_guard.alang) 編譯為零執行期 Z3 呼叫的確定性 TypeScript 守衛。 |
| **[Phycord](https://github.com/Lin830326/phycord)** | 零信任 Go MCP 治理閘門，為高風險跨視窗流程提供 Ed25519 簽章核准與階段切片記憶。 |
| **[A2A Verifiable Contract](https://github.com/Lin830326/a2a-alang-contract)** | 官方 `a2aproject/a2a-go/v2` 擴充規範（`v1`）— 結合 `partial-eval` 秘密遮罩協商與純 Go Farkas 證明憑證。 |
| **[AGY Doctor](https://github.com/Lin830326/agy-doctor)** | 零依賴單檔 Go 診斷工具與內嵌 SEP-1865 MCP App 側欄，於 Z3 `doctor_gate` 下安全稽核與修復配置。 |
| **[UI Geometry Audit](https://github.com/Lin830326/ui-geometry-audit)** | 無截圖零依賴 Chrome CDP DOM 幾何與對抗式功能稽核工具（`15` 規則 / `23` 不變量），支援選配 `specs/*.alang` 閘門。 |
| **[Architect Skill](https://github.com/Lin830326/architect-skill)** | 多代理對抗式架構與資安審查 `SKILL.md`（`41.4% → 0.0%` 繞過率），支援選配 A-Lang Ω Z3 證明卸載。 |
| **Gemcast** *（本倉庫，原 `gemini-cdp-chrome-mcp`）* | 零瀏覽器推理 Token 的單一視窗 Chrome CDP 投射 MCP 與原生 AGY 外掛，內建 Fail-Closed DLP 打包、0-Token 投影與 A-Lang Z3 閘門。 |
| **[Eng Toolkit](https://github.com/Lin830326/eng-toolkit)** | 單位校驗、可重現的多領域工程計算 MCP Server。 |
| **[Tactile HTML Editor](https://github.com/Lin830326/tactile-html-editor)** | 單檔離線人機共編 HTML 表格工作台，具備完整資料溯源鏈。 |
