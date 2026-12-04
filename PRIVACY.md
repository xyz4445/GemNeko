# Privacy Policy / 隐私政策

**Last Updated / 最后更新日期**: 2026-12-03

## English

**GemNeko** ("the Extension") is a local browser extension designed to help users monitor their Google Gemini web quota. We respect your privacy and are committed to protecting it.

### 1. Data Collection & Storage
- **No Remote Collection**: GemNeko does **not** collect, transmit, sell, or share any personal information, Google account credentials, chat contents, or usage statistics to any developer-controlled or third-party servers.
- **Local-Only Processing**: All quota percentages, reset timestamps, depletion forecasts, and user preferences (such as widget position, scale, alert thresholds, and custom quotes) are processed and stored **strictly locally** in your browser via `chrome.storage.local`.

### 2. Network Requests
- Network requests are sent **only** to `https://gemini.google.com/*` using your existing browser session, solely to retrieve your account's quota status when triggered (at conversation turn start/end, manual refresh, or optional user-enabled polling).

### 3. Permissions Justification
- `storage`: Persists user settings, cached quota state, and local forecast history.
- `alarms`: Used only when the user explicitly enables periodic background polling in Options (disabled by default).
- `notifications`: Displays local desktop alerts when usage crosses configured thresholds, depletion is imminent, or quota resets to 100%.
- `tabs`: Locates open `gemini.google.com` tabs to fetch quota via the active page context and synchronize UI state across tabs.
- `declarativeNetRequestWithHostAccess`: Applies `Origin` and `Referer` headers on `gemini.google.com` requests when background fallback fetching is needed.
- `host_permissions` (`https://gemini.google.com/*`): Injects the floating Gemini娘 widget and reads page model/quota context on Gemini web pages.

---

## 简体中文

**GemNeko** 是一款用于本地追踪 Google Gemini 网页版配额的浏览器扩展。我们高度重视您的隐私：

### 1. 数据收集与存储
- **不收集、不上传任何数据**：本扩展**不会**将您的个人身份信息、Google 账号凭据、对话内容或配额统计数据上传至开发者或任何第三方服务器。
- **纯本地存储**：所有配额缓存、重置时间、消耗预测样本以及用户设置（挂件位置、缩放比例、阈值、自定义语录等）均**仅保存在您本地浏览器的 `chrome.storage.local` 中**。

### 2. 网络请求说明
- 扩展仅在会话开始/结束、您手动点击刷新、或您主动开启后台轮询时，向 `https://gemini.google.com/*` 发起请求以获取当前已登录账号的配额余量，不连接任何其他外部接口。

### 3. 权限用途说明
- `storage`：保存扩展设置与本地配额缓存。
- `alarms`：仅在设置中手动开启定时轮询时使用（默认关闭）。
- `notifications`：在达到用量阈值、即将耗尽或额度回满时发送本地桌面通知。
- `tabs`：查找已打开的 `gemini.google.com` 标签页以读取配额并同步挂件状态。
- `declarativeNetRequestWithHostAccess`：在无标签页进行后台兜底拉取时修正 `Origin` / `Referer` 请求头。
- `host_permissions`（`https://gemini.google.com/*`）：在 Gemini 网页端挂载悬浮挂件并获取当前模型与配额信息。
