# GemNeko - Gemini娘配额助手

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4f46e5.svg)](manifest.json)
[![Edge Add-ons](https://img.shields.io/badge/Edge%20Add--ons-Install-0078d7.svg)](https://microsoftedge.microsoft.com/addons/detail/gemneko-gemini%E5%A8%98%E9%85%8D%E9%A2%9D%E5%8A%A9%E6%89%8B/akbfcfmljgjapnkkfhongionodjcjnnp)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)

在 **Gemini 网页版（`gemini.google.com`）** 实时追踪 5 小时与每周计算配额，并提供可交互的 Q 版 **Gemini娘** 悬浮陪伴挂件（Chrome / Edge Manifest V3 扩展）。

> **免责声明**：本项目为第三方开源辅助工具，与 Google 或 Gemini 官方无任何关联。

---

## 界面预览

| 实际挂件效果 | 功能与气泡示意图 |
| :---: | :---: |
| <img src="docs/screenshot-widget.png" width="240" alt="GemNeko 实际挂件效果" /> | <img src="docs/preview.svg" width="560" alt="GemNeko 功能与气泡预览" /> |

### Gemini娘 9 种情绪状态

| 待机 (`idle`) | 按压/拖拽 (`pressed`) | 干活中 (`working`) |
| :---: | :---: | :---: |
| <img src="assets/mascots/idle.png" width="96" alt="idle" /> | <img src="assets/mascots/pressed.png" width="96" alt="pressed" /> | <img src="assets/mascots/working.png" width="96" alt="working" /> |
| **开心 (`happy`)** | **预警 (`warning`)** | **低配额 (`low_quota`)** |
| <img src="assets/mascots/happy.png" width="96" alt="happy" /> | <img src="assets/mascots/warning.png" width="96" alt="warning" /> | <img src="assets/mascots/low_quota.png" width="96" alt="low_quota" /> |
| **得意/语录 (`smug`)** | **震惊/耗尽 (`shocked`)** | **休眠 (`sleepy`)** |
| <img src="assets/mascots/smug.png" width="96" alt="smug" /> | <img src="assets/mascots/shocked.png" width="96" alt="shocked" /> | <img src="assets/mascots/sleepy.png" width="96" alt="sleepy" /> |

---

## 核心功能

* **按需配额追踪（防风控设计）**
  * 默认**关闭后台定时轮询**，仅在**对话生成开始**与**生成结束**时自动查询配额余量，并结合页面被动嗅探（零额外请求）同步最新状态。
  * 支持在挂件气泡、本轮总结气泡及扩展弹窗中查看**最后更新时间**，可按需开启“左键点击Gemini娘自动刷新”或使用气泡内的 `↻ 刷新` 按钮手动更新。
  * 支持在设置页按需启用后台定时轮询（1–60 分钟）。
* **单轮消耗总结 & 耗尽预测**
  * 每轮对话结束后自动计算本轮 **5 小时 / 每周配额消耗增量**，并在气泡中展示当前对话轮次。
  * 结合历史采样速率，在满足条件时预测当前窗口预计耗尽时间。
* **Q 版 Gemini娘悬浮挂件**
  * Shadow DOM 样式隔离，支持 **9 种情绪状态**（待机、按压、干活中、开心、低配额、预警、得意、震惊、以及连续 5 分钟无操作且无对话或未登录时的休眠状态）。
  * 支持自由拖拽并吸附屏幕左右边缘（自动镜像翻转）、底部迷你剩余胶囊、原创合成手势音效、点击随机语录彩蛋（可在设置页自定义）以及阈值/满血回满桌面通知。

---

## 安装方式

### 1. 浏览器商店安装（推荐）

* **Microsoft Edge**：前往 [Edge 外接程序商店](https://microsoftedge.microsoft.com/addons/detail/gemneko-gemini%E5%A8%98%E9%85%8D%E9%A2%9D%E5%8A%A9%E6%89%8B/akbfcfmljgjapnkkfhongionodjcjnnp) 点击“获取”即可一键安装。

### 2. 本地安装（Release 下载 / 开发者模式）

1. 前往 [GitHub Releases](https://github.com/xyz4445/GemNeko/releases) 下载最新版本的压缩包（例如 `GemNeko-v0.1.0.zip`）并解压（或直接克隆本仓库代码）。
2. 打开 Chrome 或 Microsoft Edge，在地址栏访问：
   * Chrome：`chrome://extensions/`
   * Edge：`edge://extensions/`
3. 打开右上角 **“开发人员模式”**。
4. 点击 **“加载解压缩的扩展程序”**，选择解压后的文件夹（或本仓库根目录，即包含 `manifest.json` 的目录）即可。

---

## 隐私与开源协议

* **隐私政策**：所有数据均在本地处理与存储，不上传任何服务器，详见 [PRIVACY.md](PRIVACY.md)。
* **开源协议**：本项目全部代码以及 `assets/` 中的立绘、图标、合成音效均为本项目原创或自生成资源，整体采用 [MIT License](LICENSE) 开源。

---

## 致谢

本项目在桌面陪伴交互与配额追踪思路上致敬并参考了以下优秀开源项目：

* **[DesktopGeminiGirl](https://github.com/LYW199911/DesktopGeminiGirl)** — 桌面级 Gemini 陪伴挂件交互灵感
* **[Gemini-Usage-Meter](https://github.com/SelectorsHub/Gemini-Usage-Meter)** — Gemini 网页版配额读取与用量展示思路
