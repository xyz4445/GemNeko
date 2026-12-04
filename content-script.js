// content-script.js — 桥接 page-injector.js、background.js 与 CatgirlWidget。
(() => {
  "use strict";
  if (window.__gemnekoContent) return;
  window.__gemnekoContent = true;

  const SRC_IN = "gemneko-injector";
  const SRC_OUT = "gemneko-cs";
  const pending = new Map();
  let reqSeq = 0;

  function askPage(type, timeoutMs) {
    return new Promise((resolve) => {
      const id = "q" + (++reqSeq) + "_" + Date.now();
      const t = setTimeout(() => { pending.delete(id); resolve({ error: "timeout" }); }, timeoutMs || 8000);
      pending.set(id, (d) => { clearTimeout(t); resolve(d); });
      window.postMessage({ source: SRC_OUT, type, id }, location.origin);
    });
  }

  function sendBg(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => { void chrome.runtime.lastError; resolve(r); });
      } catch (_) { resolve(null); }
    });
  }

  const widget = new window.GemNekoWidget({
    onRefresh: () => sendBg({ type: "refresh" }).then((st) => st && widget.setState(st)),
    onGenStartQuery: () => sendBg({ type: "gen_start" }).then((st) => { if (st) widget.setState(st); return st; }),
    onSaveSettings: (patch) => sendBg({ type: "save_settings", patch }).then((s) => s && sendBg({ type: "get_state" }).then((st) => st && widget.setState(st))),
    onTestNotify: () => sendBg({ type: "test_notification" }),
    onOpenOptions: () => sendBg({ type: "open_options" })
  });

  // ---- 页面上下文：账号、模型与对话轮次 ----------------------------------
  function authIndex() {
    const m = location.pathname.match(/^\/u\/(\d+)(?=\/|$)/);
    return m ? Number(m[1]) : 0;
  }

  function textOf(sel) {
    const el = document.querySelector(sel);
    return el ? (el.textContent || "").replace(/\s+/g, " ").trim() : "";
  }

  function readModel() {
    let t = textOf('[data-test-id="bard-mode-menu-button"] .picker-primary-text');
    if (!t) {
      const b = document.querySelector('[data-test-id="bard-mode-menu-button"]');
      if (b) t = (b.innerText || "").split("\n")[0].trim();
    }
    return t.slice(0, 40);
  }

  let pageInfo = { authuser: authIndex(), model: "" };
  let lastInfoKey = "";

  function reportPageInfo() {
    const info = {
      authuser: authIndex(),
      model: readModel() || pageInfo.model
    };
    pageInfo = info;
    const key = JSON.stringify(info);
    if (key !== lastInfoKey) {
      lastInfoKey = key;
      sendBg({ type: "page_info", info });
    }
  }

  function countChat() {
    const queries = document.querySelectorAll("user-query");
    widget.setChat({ turns: queries.length });
  }

  let chatTimer = null;
  function scheduleChatCount(ms) {
    clearTimeout(chatTimer);
    chatTimer = setTimeout(countChat, ms == null ? 800 : ms);
  }

  // ---- 流式生成监测（DOM + 网络双保险） ----------------------------------
  let netGenActive = false;
  let domGenActive = false;
  let wasGenerating = false;

  function isDomGenerating() {
    if (document.querySelector('button[aria-label*="停止"], button[aria-label*="Stop"], [data-test-id="stop-button"]')) {
      return true;
    }
    const icons = document.querySelectorAll("input-container mat-icon, .input-area mat-icon");
    for (const ic of icons) {
      const fi = ic.getAttribute("fonticon") || "";
      const txt = (ic.textContent || "").trim();
      if (fi === "stop" || txt === "stop") return true;
    }
    if (document.querySelector("model-response .avatar_spinner_animation, bard-avatar.streaming, model-response mat-progress-spinner")) {
      return true;
    }
    return false;
  }

  function syncGeneratingState() {
    const nowGenerating = netGenActive || domGenActive;
    if (nowGenerating === wasGenerating) return;
    wasGenerating = nowGenerating;
    if (nowGenerating) {
      widget.onGenStart();
    } else {
      widget.onGenDone();
      sendBg({ type: "gen_done" });
      scheduleChatCount(600);
    }
  }

  let domCheckTimer = null;
  function scheduleDomGenCheck() {
    clearTimeout(domCheckTimer);
    domCheckTimer = setTimeout(() => {
      domGenActive = isDomGenerating();
      syncGeneratingState();
    }, 80);
  }

  // ---- 消息通信 ------------------------------------------------------------
  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== SRC_IN) return;
    switch (d.type) {
      case "quota_result": {
        const fn = pending.get(d.id);
        if (fn) { pending.delete(d.id); fn(d); }
        break;
      }
      case "quota_sniffed":
        sendBg({ type: "quota_sniffed", rows: d.rows, authuser: d.authuser });
        break;
      case "gen_start":
        netGenActive = true;
        syncGeneratingState();
        break;
      case "gen_done":
        netGenActive = false;
        syncGeneratingState();
        scheduleChatCount(1200);
        break;
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return;
    if (msg.type === "fetch_quota") {
      askPage("fetch_quota", 8000).then((d) => {
        sendResponse({
          rows: d.rows || null,
          error: d.rows ? null : (d.error || "no_rows"),
          complete: !!d.complete,
          authuser: d.authuser
        });
      });
      return true;
    }
    if (msg.type === "state" && msg.state) {
      widget.setState(msg.state);
    }
  });

  // ---- 初始化与 DOM 观察 --------------------------------------------------
  const observer = new MutationObserver(() => {
    reportPageInfo();
    scheduleChatCount(1000);
    scheduleDomGenCheck();
  });
  observer.observe(document.body, { childList: true, subtree: true });

  reportPageInfo();
  countChat();
  sendBg({ type: "get_state" }).then((st) => {
    if (st) widget.setState(st);
    if (!st || !st.usage) {
      sendBg({ type: "refresh" }).then((fresh) => {
        if (fresh) widget.setState(fresh);
      });
    }
  });
})();
