// widget/catgirl-widget.js — Shadow DOM Gemini娘悬浮挂件、9 状态机、拖拽吸附、矢量思考气泡与右键菜单。
(() => {
  "use strict";

  const BASE_SIZE = 104;
  const PILL_HEIGHT = 26;
  const LONG_PRESS_MS = 120;
  const DRAG_THRESHOLD_PX = 5;
  const BUBBLE_IDLE_MS = 5000;
  const QUOTE_WINDOW_MS = 1000;
  const HAPPY_FLASH_MS = 2600;
  const CLICK_ANIM_MS = 1000;
  const IDLE_SLEEP_MS = 5 * 60 * 1000;
  const LAYOUT_KEY = "widget_layout";

  const STATES = ["idle", "pressed", "working", "happy", "low_quota", "warning", "smug", "shocked", "sleepy"];

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    }[c]));
  }

  function fmtDur(ms) {
    if (ms == null) return "";
    if (ms <= 0) return "即将重置";
    const m = Math.max(1, Math.round(ms / 60000));
    if (m < 60) return m + "m";
    const h = Math.floor(m / 60), mm = m % 60;
    if (h < 24) return h + "h" + (mm ? " " + String(mm).padStart(2, "0") + "m" : "");
    const d = Math.floor(h / 24), hh = h % 24;
    return d + "d" + (hh ? " " + hh + "h" : "");
  }

  function fmtUpdatedAt(ts) {
    if (!ts) return "暂无";
    const d = new Date(ts);
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    if (d.toDateString() === now.toDateString()) return hm;
    return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${hm}`;
  }

  function remainingColor(remPct) {
    if (remPct < 15) return "#ef4444";   // 珊瑚红预警
    if (remPct <= 40) return "#f59e0b";  // 琥珀黄提醒
    return "#10b981";                    // 翡翠绿充足
  }

  function ringSvg(remPct) {
    const r = 11;
    const c = 2 * Math.PI * r;
    const ratio = Math.max(0, Math.min(100, remPct)) / 100;
    const offset = c * (1 - ratio);
    const color = remainingColor(remPct);
    return `<svg class="ring" viewBox="0 0 28 28" aria-hidden="true">
      <circle cx="14" cy="14" r="${r}" fill="none" stroke="rgba(148,163,184,0.28)" stroke-width="3.2"/>
      <circle cx="14" cy="14" r="${r}" fill="none" stroke="${color}" stroke-width="3.2"
        stroke-linecap="round" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"
        transform="rotate(-90 14 14)"/>
    </svg>`;
  }

  class CatgirlWidget {
    constructor(callbacks) {
      this.cb = callbacks || {};
      this.sound = new window.GemNekoSoundPlayer();
      this.quoteBook = new window.GemNekoQuoteBook();
      this.stateData = { usage: null, settings: {}, page: {}, lastError: null, refillEventAt: 0 };
      this.chat = { turns: 0 };
      this.layout = { edge: "right", bottom: 20 };
      this.sessionHidden = false;

      // 交互状态
      this.genActive = 0;
      this.happyUntil = 0;
      this.clickAnimUntil = 0;
      this.lastRefillAt = 0;
      this.pendingTurn = null;
      this.turnSummary = null;
      this.pressed = false;
      this.dragging = false;
      this.bubbleMode = null; // null | "quota" | "quote" | "summary"
      this.currentQuote = "";
      this.lastQuotaCloseAt = 0;
      this.bubbleHover = false;

      this.bubbleTimer = null;
      this.happyTimer = null;
      this.clickAnimTimer = null;
      this.pressTimer = null;
      this.sleepyTimer = null;
      this.longPressFired = false;
      this.lastActivityAt = Date.now();
      this.isIdleSleeping = false;

      this.urls = {};
      for (const s of STATES) {
        this.urls[s] = chrome.runtime.getURL(`assets/mascots/${s}.png`);
      }

      this.mount();
      this.preloadImages();
      this.loadLayout();
      this.scheduleIdleSleep();
    }

    preloadImages() {
      for (const src of Object.values(this.urls)) {
        const img = new Image();
        img.src = src;
      }
    }

    async loadLayout() {
      try {
        const o = await chrome.storage.local.get(LAYOUT_KEY);
        if (o && o[LAYOUT_KEY]) {
          this.layout = Object.assign({ edge: "right", bottom: 20 }, o[LAYOUT_KEY]);
        }
      } catch (_) {}
      this.applyLayout();
    }

    saveLayout() {
      try { chrome.storage.local.set({ [LAYOUT_KEY]: this.layout }); } catch (_) {}
    }

    mount() {
      this.host = document.createElement("div");
      this.host.id = "gemneko-root";
      this.host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483000;";
      this.shadow = this.host.attachShadow({ mode: "open" });

      const style = document.createElement("style");
      style.textContent = `
        :host { all: initial; font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
        * { box-sizing: border-box; user-select: none; }
        .wrap {
          position: fixed;
          pointer-events: auto;
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          transition: left 0.22s cubic-bezier(.2,.9,.3,1), top 0.22s cubic-bezier(.2,.9,.3,1);
        }
        .wrap.dragging { transition: none; }
        .wrap.hidden { display: none !important; }

        .mascot-box {
          position: relative;
          width: var(--sz, 104px);
          height: var(--sz, 104px);
          cursor: grab;
          touch-action: none;
          transform-origin: center bottom;
          transition: transform 0.14s cubic-bezier(.2,1.3,.4,1);
        }
        .wrap.dragging .mascot-box { cursor: grabbing; }
        .mascot-box.pressed {
          transform: scaleX(1.06) scaleY(0.84);
        }
        .mascot-box.bouncing {
          animation: gemneko-bounce 0.45s cubic-bezier(.25,1.5,.5,1);
        }
        .mascot-box.click-pop {
          animation: gemneko-click-pop 1s cubic-bezier(.22,1,.36,1);
        }
        .mascot-box.breathing img {
          animation: gemneko-breath 1.6s ease-in-out infinite;
        }
        .quota-pill {
          margin-top: 2px;
          align-self: center;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 3px 8px;
          border-radius: 999px;
          background: rgba(30, 27, 75, 0.88);
          border: 1.5px solid rgba(165, 180, 252, 0.55);
          color: #f8fafc;
          font-size: 10.5px;
          font-weight: 700;
          line-height: 1.2;
          white-space: nowrap;
          box-shadow: 0 3px 10px rgba(15, 23, 42, 0.24);
          cursor: pointer;
          backdrop-filter: blur(6px);
        }
        .quota-pill.hidden { display: none; }
        .quota-pill .qp-item { display: inline-flex; align-items: center; gap: 3px; }
        .quota-pill .qp-dot { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
        .quota-pill .qp-sep { opacity: 0.45; font-weight: 400; }
        .mascot-box img {
          width: 100%;
          height: 100%;
          object-fit: contain;
          display: block;
          pointer-events: none;
          filter: drop-shadow(0 4px 10px rgba(15, 23, 42, 0.22));
          transform-origin: center bottom;
        }
        .wrap.edge-left .mascot-box img {
          transform: scaleX(-1);
        }

        .work-badge {
          position: absolute;
          right: 4px;
          bottom: 4px;
          display: none;
          align-items: center;
          gap: 3px;
          padding: 3px 6px;
          border-radius: 999px;
          background: rgba(30, 27, 75, 0.88);
          border: 1.5px solid rgba(165, 180, 252, 0.7);
          box-shadow: 0 2px 6px rgba(0,0,0,0.25);
        }
        .wrap.edge-left .work-badge { right: auto; left: 4px; }
        .work-badge.active { display: flex; }
        .work-badge span {
          width: 4px; height: 4px; border-radius: 50%; background: #a5b4fc;
          animation: gemneko-dot 1s infinite ease-in-out;
        }
        .work-badge span:nth-child(2) { animation-delay: 0.18s; }
        .work-badge span:nth-child(3) { animation-delay: 0.36s; }

        /* 矢量思考气泡 */
        .bubble-wrap {
          position: absolute;
          bottom: calc(100% + 6px);
          right: 0;
          width: 248px;
          opacity: 0;
          pointer-events: none;
          transform: translateY(8px) scale(0.92);
          transform-origin: bottom right;
          transition: opacity 0.18s ease, transform 0.2s cubic-bezier(.2,1.25,.4,1);
        }
        .wrap.edge-left .bubble-wrap {
          right: auto;
          left: 0;
          transform-origin: bottom left;
        }
        .bubble-wrap.below {
          bottom: auto;
          top: calc(100% + 6px);
          transform-origin: top right;
        }
        .wrap.edge-left .bubble-wrap.below { transform-origin: top left; }
        .bubble-wrap.open {
          opacity: 1;
          pointer-events: auto;
          transform: translateY(0) scale(1);
        }

        .bubble {
          background: rgba(255, 255, 255, 0.97);
          color: #1e293b;
          border: 2.5px solid #1e1b4b;
          border-radius: 20px;
          padding: 12px 14px;
          box-shadow: 0 10px 26px rgba(15, 23, 42, 0.18);
          font-size: 12.5px;
          line-height: 1.45;
        }
        .tail-dots {
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          padding-right: 26px;
          gap: 3px;
          margin-top: 2px;
        }
        .wrap.edge-left .tail-dots {
          align-items: flex-start;
          padding-right: 0;
          padding-left: 26px;
        }
        .bubble-wrap.below .tail-dots {
          display: none;
        }
        .tail-dot-1 {
          width: 11px; height: 8px; border-radius: 50%;
          background: #fff; border: 2px solid #1e1b4b;
        }
        .tail-dot-2 {
          width: 7px; height: 5px; border-radius: 50%;
          background: #fff; border: 2px solid #1e1b4b;
          margin-right: 5px;
        }
        .wrap.edge-left .tail-dot-2 { margin-right: 0; margin-left: 5px; }

        .b-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 8px;
          padding-bottom: 6px;
          border-bottom: 1px solid rgba(30, 27, 75, 0.1);
        }
        .b-title {
          font-weight: 700;
          font-size: 13px;
          color: #1e1b4b;
          display: flex;
          align-items: center;
          gap: 5px;
        }
        .b-model {
          font-size: 11px;
          font-weight: 600;
          padding: 1px 7px;
          border-radius: 999px;
          background: #eef2ff;
          color: #4338ca;
        }

        .q-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 7px;
        }
        .q-row:last-child { margin-bottom: 0; }
        .q-info { flex: 1; min-width: 0; }
        .q-label { font-weight: 600; color: #0f172a; font-size: 12px; }
        .q-sub { font-size: 11px; color: #64748b; }
        .q-right { display: flex; align-items: center; gap: 6px; flex-shrink: 0; }
        .q-pct { font-weight: 700; font-size: 13px; min-width: 36px; text-align: right; }
        .ring { width: 26px; height: 26px; display: block; }

        .b-meta {
          margin-top: 8px;
          padding-top: 6px;
          border-top: 1px dashed rgba(30, 27, 75, 0.14);
          display: flex;
          justify-content: space-between;
          font-size: 11px;
          color: #475569;
        }
        .b-updated-row {
          margin-top: 5px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .b-updated {
          font-size: 10.5px;
          color: #64748b;
          margin-left: auto;
        }
        .b-refresh-btn {
          border: 1px solid #cbd5e1;
          background: #ffffff;
          color: #4f46e5;
          border-radius: 6px;
          padding: 2px 7px;
          font-size: 10.5px;
          font-weight: 600;
          cursor: pointer;
          line-height: 1.4;
        }
        .b-refresh-btn:hover { background: #eef2ff; border-color: #a5b4fc; }
        .b-refresh-btn:disabled { opacity: 0.6; cursor: default; }
        .quote-text {
          font-size: 13.5px;
          font-weight: 600;
          color: #1e1b4b;
          text-align: center;
          padding: 6px 4px;
        }

        /* 右键菜单 */
        .ctx-menu {
          position: fixed;
          z-index: 2147483002;
          min-width: 210px;
          background: rgba(255, 255, 255, 0.98);
          border: 1.5px solid #cbd5e1;
          border-radius: 12px;
          box-shadow: 0 12px 30px rgba(15, 23, 42, 0.22);
          padding: 6px;
          font-size: 12.5px;
          color: #1e293b;
          pointer-events: auto;
          display: none;
        }
        .ctx-menu.open { display: block; }
        .ctx-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 7px 10px;
          border-radius: 8px;
          cursor: pointer;
        }
        .ctx-item:hover { background: #eef2ff; color: #3730a3; }
        .ctx-sep { height: 1px; background: #e2e8f0; margin: 4px 6px; }
        .ctx-slider-row {
          padding: 6px 10px;
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .ctx-slider-row input[type="range"] { flex: 1; accent-color: #4f46e5; cursor: pointer; }

        @keyframes gemneko-breath {
          0%, 100% { transform: translateY(0) scale(1); }
          50% { transform: translateY(-4.5px) scale(1.035); }
        }
        @keyframes gemneko-bounce {
          0% { transform: translateY(0); }
          35% { transform: translateY(-12px) scale(1.03); }
          70% { transform: translateY(0) scale(0.97); }
          100% { transform: translateY(0) scale(1); }
        }
        @keyframes gemneko-click-pop {
          0%   { transform: scaleX(1.08) scaleY(0.82); }
          22%  { transform: scaleX(0.95) scaleY(1.09) translateY(-6px); }
          44%  { transform: scaleX(1.04) scaleY(0.93) translateY(0); }
          64%  { transform: scaleX(0.98) scaleY(1.04) translateY(-2px); }
          82%  { transform: scaleX(1.01) scaleY(0.98) translateY(0); }
          100% { transform: scaleX(1) scaleY(1) translateY(0); }
        }
        @keyframes gemneko-dot {
          0%, 80%, 100% { opacity: 0.35; transform: scale(0.85); }
          40% { opacity: 1; transform: scale(1.15); }
        }
      `;

      this.wrap = document.createElement("div");
      this.wrap.className = "wrap edge-right";
      this.wrap.innerHTML = `
        <div class="bubble-wrap" part="bubble-wrap">
          <div class="bubble" part="bubble"></div>
          <div class="tail-dots"><span class="tail-dot-1"></span><span class="tail-dot-2"></span></div>
        </div>
        <div class="mascot-box" title="左键查看配额 · 再点听语录 · 拖拽停靠 · 右键设置">
          <img alt="Gemini娘" draggable="false" />
          <div class="work-badge"><span></span><span></span><span></span></div>
        </div>
        <div class="quota-pill" title="点击查看详细配额"></div>
      `;

      this.ctxMenu = document.createElement("div");
      this.ctxMenu.className = "ctx-menu";

      this.shadow.append(style, this.wrap, this.ctxMenu);
      document.documentElement.appendChild(this.host);

      this.bubbleWrap = this.wrap.querySelector(".bubble-wrap");
      this.bubbleEl = this.wrap.querySelector(".bubble");
      this.mascotBox = this.wrap.querySelector(".mascot-box");
      this.imgEl = this.wrap.querySelector("img");
      this.workBadge = this.wrap.querySelector(".work-badge");
      this.pillEl = this.wrap.querySelector(".quota-pill");

      this.bindEvents();
      this.renderMascot();
      this.renderPill();
    }

    bindEvents() {
      let startX = 0, startY = 0, origLeft = 0, origTop = 0, dragLeft = 0, dragTop = 0;

      const onMove = (e) => {
        if (!this.pressed) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!this.dragging && Math.hypot(dx, dy) >= DRAG_THRESHOLD_PX) {
          this.dragging = true;
          this.wrap.classList.add("dragging");
          this.closeBubble(false);
          if (!this.longPressFired) {
            this.longPressFired = true;
            clearTimeout(this.pressTimer);
            this.sound.play("press");
          }
        }
        if (this.dragging) {
          const sz = this.pixelSize();
          dragLeft = Math.max(4, Math.min(window.innerWidth - sz - 4, origLeft + dx));
          dragTop = Math.max(4, Math.min(window.innerHeight - sz - 4, origTop + dy));
          this.wrap.style.left = dragLeft + "px";
          this.wrap.style.top = dragTop + "px";
        }
      };

      const onUp = () => {
        if (!this.pressed) return;
        clearTimeout(this.pressTimer);
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);

        const wasDragging = this.dragging;
        const wasLong = this.longPressFired;
        this.pressed = false;
        this.dragging = false;
        this.wrap.classList.remove("dragging");

        if (wasDragging) {
          const sz = this.pixelSize();
          const centerX = dragLeft + sz / 2;
          this.layout.edge = centerX < window.innerWidth / 2 ? "left" : "right";
          this.layout.bottom = Math.max(8, Math.min(window.innerHeight - sz - 8, window.innerHeight - (dragTop + sz)));
          this.saveLayout();
          this.applyLayout();
          this.sound.play("release");
        } else {
          if (wasLong) this.sound.play("release");
          else this.sound.play("tap");
          this.handleClick();
        }
        this.renderMascot();
      };

      this.mascotBox.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        this.closeContextMenu();
        this.sound.warmup();

        const rect = this.wrap.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        origLeft = rect.left;
        origTop = rect.top;
        dragLeft = origLeft;
        dragTop = origTop;

        this.pressed = true;
        this.dragging = false;
        this.longPressFired = false;
        clearTimeout(this.pressTimer);
        this.pressTimer = setTimeout(() => {
          if (this.pressed && !this.longPressFired) {
            this.longPressFired = true;
            this.sound.play("press");
          }
        }, LONG_PRESS_MS);

        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", onUp, true);
        window.addEventListener("pointercancel", onUp, true);
        this.renderMascot();
      });

      this.mascotBox.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.openContextMenu(e.clientX, e.clientY);
      });

      this.pillEl.addEventListener("click", (e) => {
        e.stopPropagation();
        this.sound.warmup();
        this.sound.play("tap");
        this.handleClick();
      });

      this.bubbleWrap.addEventListener("mouseenter", () => {
        this.bubbleHover = true;
        clearTimeout(this.bubbleTimer);
      });
      this.bubbleWrap.addEventListener("mouseleave", () => {
        this.bubbleHover = false;
        if (this.bubbleMode) this.scheduleBubbleAutoClose();
      });
      this.bubbleEl.addEventListener("click", (e) => {
        const btn = e.target && e.target.closest && e.target.closest('[data-act="refresh-quota"]');
        if (!btn) return;
        e.stopPropagation();
        this.scheduleBubbleAutoClose();
        if (this.cb.onRefresh && !btn.disabled) {
          btn.disabled = true;
          btn.textContent = "刷新中…";
          Promise.resolve(this.cb.onRefresh()).finally(() => {
            if (btn.isConnected) {
              btn.disabled = false;
              btn.textContent = "↻ 刷新";
            }
          });
        }
      });

      window.addEventListener("resize", () => this.applyLayout());
      window.addEventListener("pointerdown", (e) => {
        if (!this.ctxMenu.classList.contains("open")) return;
        if (e.composedPath().includes(this.ctxMenu)) return;
        this.closeContextMenu();
      }, true);

      const onActive = () => this.noteActivity();
      for (const evName of ["pointerdown", "pointermove", "keydown", "wheel", "input"]) {
        window.addEventListener(evName, onActive, { passive: true, capture: true });
      }
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && this.genActive === 0 && Date.now() - this.lastActivityAt >= IDLE_SLEEP_MS) {
          this.isIdleSleeping = true;
          this.renderMascot();
        }
      });
    }

    pixelSize() {
      const scale = (this.stateData.settings && this.stateData.settings.widgetScale) || 100;
      return Math.round(BASE_SIZE * (scale / 100));
    }

    applyLayout() {
      const sz = this.pixelSize();
      const showPill = !this.stateData.settings || this.stateData.settings.miniPillEnabled !== false;
      const totalH = sz + (showPill ? PILL_HEIGHT : 0);
      this.wrap.style.setProperty("--sz", sz + "px");
      const margin = 12;
      const bottom = Math.max(8, Math.min(window.innerHeight - totalH - 8, Number(this.layout.bottom) || 20));
      const top = window.innerHeight - totalH - bottom;
      const left = this.layout.edge === "left" ? margin : Math.max(margin, window.innerWidth - Math.max(sz, 128) - margin);

      this.wrap.style.left = left + "px";
      this.wrap.style.top = top + "px";
      this.wrap.style.alignItems = this.layout.edge === "left" ? "flex-start" : "flex-end";
      this.wrap.classList.toggle("edge-left", this.layout.edge === "left");
      this.wrap.classList.toggle("edge-right", this.layout.edge !== "left");
      this.bubbleWrap.classList.toggle("below", top < 180);
      this.pillEl.classList.toggle("hidden", !showPill);

      const enabled = !this.sessionHidden && (!this.stateData.settings || this.stateData.settings.widgetEnabled !== false);
      this.wrap.classList.toggle("hidden", !enabled);
    }

    handleClick() {
      this.triggerClickAnim();
      if (this.bubbleMode === "quota") {
        this.closeBubble(true);
        return;
      }
      if (this.bubbleMode === "quote") {
        this.closeBubble(false);
        return;
      }
      if (Date.now() - this.lastQuotaCloseAt <= QUOTE_WINDOW_MS) {
        this.openQuoteBubble();
      } else {
        const s = this.stateData.settings || {};
        this.openQuotaBubble();
        if (s.clickRefreshEnabled && this.cb.onRefresh) this.cb.onRefresh();
      }
    }

    triggerClickAnim() {
      this.clickAnimUntil = Date.now() + CLICK_ANIM_MS;
      this.mascotBox.classList.remove("click-pop");
      void this.mascotBox.offsetWidth;
      this.mascotBox.classList.add("click-pop");
      clearTimeout(this.clickAnimTimer);
      this.clickAnimTimer = setTimeout(() => {
        this.clickAnimUntil = 0;
        this.mascotBox.classList.remove("click-pop");
        this.renderMascot();
      }, CLICK_ANIM_MS);
    }

    scheduleBubbleAutoClose() {
      clearTimeout(this.bubbleTimer);
      if (this.bubbleHover) return;
      this.bubbleTimer = setTimeout(() => this.closeBubble(false), BUBBLE_IDLE_MS);
    }

    openQuotaBubble() {
      this.bubbleMode = "quota";
      this.renderBubble();
      this.bubbleWrap.classList.add("open");
      this.scheduleBubbleAutoClose();
      this.renderMascot();
    }

    openQuoteBubble() {
      this.bubbleMode = "quote";
      this.currentQuote = this.quoteBook.pick() || "喵~";
      this.renderBubble();
      this.bubbleWrap.classList.add("open");
      this.scheduleBubbleAutoClose();
      this.renderMascot();
    }

    openSummaryBubble(summary) {
      this.turnSummary = summary;
      this.bubbleMode = "summary";
      this.renderBubble();
      this.bubbleWrap.classList.add("open");
      this.scheduleBubbleAutoClose();
      this.renderMascot();
    }

    closeBubble(manualQuotaClose) {
      clearTimeout(this.bubbleTimer);
      if (manualQuotaClose && this.bubbleMode === "quota") {
        this.lastQuotaCloseAt = Date.now();
      }
      this.bubbleMode = null;
      this.bubbleWrap.classList.remove("open");
      this.renderMascot();
    }

    // ---- 外部状态输入 ------------------------------------------------------
    setState(state) {
      this.stateData = state || this.stateData;
      const s = this.stateData.settings || {};
      this.sound.setEnabled(s.soundEnabled !== false);
      if (s.quotes) this.quoteBook.setLines(s.quotes);

      if (this.stateData.refillEventAt && this.stateData.refillEventAt > this.lastRefillAt) {
        if (this.lastRefillAt !== 0) this.triggerHappy();
        this.lastRefillAt = this.stateData.refillEventAt;
      }

      const usage = this.stateData.usage;
      if (this.pendingTurn && this.pendingTurn.doneAt && usage && usage.fetchedAt && usage.fetchedAt >= this.pendingTurn.doneAt) {
        this.finalizeTurnSummary(usage);
      }

      this.applyLayout();
      this.renderMascot();
      this.renderPill();
      if (this.bubbleMode === "quota") this.renderBubble();
    }

    finalizeTurnSummary(usage) {
      const turn = this.pendingTurn;
      this.pendingTurn = null;
      clearTimeout(this.summaryFallbackTimer);
      if (!turn) return;

      const comp = usage && usage.compute;
      const curShort = comp && comp.short ? comp.short.pct : null;
      const curWeekly = comp && comp.weekly ? comp.weekly.pct : null;

      const calcDelta = (pre, cur) => {
        if (pre == null || cur == null) return null;
        return Math.max(0, Math.round((cur - pre) * 100) / 100);
      };

      const shortDelta = calcDelta(turn.shortPct, curShort);
      const weeklyDelta = calcDelta(turn.weeklyPct, curWeekly);

      this.openSummaryBubble({
        shortDelta,
        weeklyDelta,
        shortRem: curShort != null ? Math.max(0, Math.min(100, Math.round(100 - curShort))) : null,
        weeklyRem: curWeekly != null ? Math.max(0, Math.min(100, Math.round(100 - curWeekly))) : null,
        fetchedAt: usage && usage.fetchedAt
      });
    }

    setChat(chat) {
      this.chat = chat || this.chat;
      if (this.bubbleMode === "quota") this.renderBubble();
    }

    onGenStart() {
      this.genActive++;
      this.noteActivity();
      if (this.genActive === 1) {
        const comp = this.stateData.usage && this.stateData.usage.compute;
        const turn = {
          startedAt: Date.now(),
          doneAt: 0,
          shortPct: comp && comp.short ? comp.short.pct : null,
          weeklyPct: comp && comp.weekly ? comp.weekly.pct : null
        };
        this.pendingTurn = turn;
        clearTimeout(this.summaryFallbackTimer);
        if (this.cb.onGenStartQuery) {
          Promise.resolve(this.cb.onGenStartQuery()).then((st) => {
            const c = st && st.usage && st.usage.compute;
            if (this.pendingTurn === turn && c) {
              if (c.short) turn.shortPct = c.short.pct;
              if (c.weekly) turn.weeklyPct = c.weekly.pct;
            }
          });
        }
      }
      this.renderMascot();
    }

    onGenDone() {
      this.genActive = Math.max(0, this.genActive - 1);
      if (this.genActive === 0) {
        this.noteActivity();
        this.triggerHappy();
        if (this.pendingTurn) {
          this.pendingTurn.doneAt = Date.now();
          clearTimeout(this.summaryFallbackTimer);
          this.summaryFallbackTimer = setTimeout(() => {
            if (this.pendingTurn && this.pendingTurn.doneAt) {
              if (this.cb.onRefresh) {
                Promise.resolve(this.cb.onRefresh()).then(() => {
                  if (this.pendingTurn) this.finalizeTurnSummary(this.stateData.usage);
                });
              } else {
                this.finalizeTurnSummary(this.stateData.usage);
              }
            }
          }, 3200);
        }
      }
      this.renderMascot();
    }

    triggerHappy() {
      this.happyUntil = Date.now() + HAPPY_FLASH_MS;
      this.mascotBox.classList.remove("bouncing");
      void this.mascotBox.offsetWidth;
      this.mascotBox.classList.add("bouncing");
      clearTimeout(this.happyTimer);
      this.happyTimer = setTimeout(() => {
        this.happyUntil = 0;
        this.renderMascot();
      }, HAPPY_FLASH_MS);
    }

    scheduleIdleSleep() {
      clearTimeout(this.sleepyTimer);
      const elapsed = Date.now() - this.lastActivityAt;
      const wait = Math.max(0, IDLE_SLEEP_MS - elapsed);
      this.sleepyTimer = setTimeout(() => {
        if (this.genActive > 0) return;
        if (Date.now() - this.lastActivityAt >= IDLE_SLEEP_MS) {
          this.isIdleSleeping = true;
          this.renderMascot();
        } else {
          this.scheduleIdleSleep();
        }
      }, wait);
    }

    noteActivity() {
      const now = Date.now();
      const wasSleeping = this.isIdleSleeping;
      if (!wasSleeping && now - this.lastActivityAt < 1000) return;
      this.lastActivityAt = now;
      this.isIdleSleeping = false;
      this.scheduleIdleSleep();
      if (wasSleeping) this.renderMascot();
    }

    // ---- 9 状态表情优先级状态机 -------------------------------------------
    resolveExpression() {
      if (this.pressed || this.dragging) return "pressed";
      if (this.genActive > 0) return "working";
      if (Date.now() < this.happyUntil) return "happy";
      if (this.bubbleMode === "quote") return "smug";
      if (Date.now() < this.clickAnimUntil) return "pressed";

      const { usage, lastError } = this.stateData;
      if (lastError && lastError.error === "signed_out") return "sleepy";
      if (this.isIdleSleeping && this.genActive === 0) return "sleepy";

      let maxUsed = 0;
      if (usage && usage.compute) {
        const s = usage.compute.short ? usage.compute.short.pct : 0;
        const w = usage.compute.weekly ? usage.compute.weekly.pct : 0;
        maxUsed = Math.max(s, w);
      }
      if (maxUsed >= 100) return "shocked";

      const rem = 100 - maxUsed;
      if (usage && usage.compute) {
        if (rem < 15) return "low_quota";
        if (rem <= 40) return "warning";
      }
      return "idle";
    }

    renderMascot() {
      const expr = this.resolveExpression();
      const targetSrc = this.urls[expr] || this.urls.idle;
      if (this.imgEl.getAttribute("src") !== targetSrc) {
        this.imgEl.setAttribute("src", targetSrc);
      }

      const pulseOn = !this.stateData.settings || this.stateData.settings.workingPulseEnabled !== false;
      this.mascotBox.classList.toggle("pressed", this.pressed && !this.dragging);
      this.mascotBox.classList.toggle("breathing", expr === "working" && pulseOn);
      this.workBadge.classList.toggle("active", expr === "working" && pulseOn);
    }

    renderPill() {
      if (!this.pillEl) return;
      const { usage, lastError, topCounter } = this.stateData;
      if (lastError && lastError.error === "signed_out") {
        this.pillEl.innerHTML = `<span class="qp-item"><span class="qp-dot" style="background:#94a3b8"></span>未登录</span>`;
        return;
      }
      const compute = usage && usage.compute;
      if (compute) {
        const fmtPart = (label, w) => {
          if (!w) return `<span class="qp-item"><span class="qp-dot" style="background:#64748b"></span>${label} --</span>`;
          const rem = Math.max(0, Math.min(100, Math.round(100 - w.pct)));
          return `<span class="qp-item"><span class="qp-dot" style="background:${remainingColor(rem)}"></span>${label} ${rem}%</span>`;
        };
        this.pillEl.innerHTML = `${fmtPart("5h", compute.short)}<span class="qp-sep">·</span>${fmtPart("周", compute.weekly)}`;
        return;
      }
      if (usage && usage.kind === "counters" && topCounter) {
        const rem = Math.max(0, Math.min(100, Math.round(100 - topCounter.pct)));
        this.pillEl.innerHTML = `<span class="qp-item"><span class="qp-dot" style="background:${remainingColor(rem)}"></span>限额 ${rem}%</span>`;
        return;
      }
      this.pillEl.innerHTML = `<span class="qp-item"><span class="qp-dot" style="background:#64748b"></span>5h -- · 周 --</span>`;
    }

    renderBubble() {
      if (this.bubbleMode === "quote") {
        this.bubbleEl.innerHTML = `<div class="quote-text">${esc(this.currentQuote)}</div>`;
        return;
      }

      if (this.bubbleMode === "summary" && this.turnSummary) {
        const s = this.turnSummary;
        const fmtDelta = (d) => (d == null ? "--" : (d === 0 ? "0%" : `-${d}%`));
        this.bubbleEl.innerHTML = `
          <div class="b-head">
            <span class="b-title">✦ 本轮消耗总结</span>
            <span class="b-model">已更新</span>
          </div>
          <div class="q-row">
            <div class="q-info">
              <div class="q-label">五小时消耗</div>
              <div class="q-sub">${s.shortRem != null ? `当前剩余 ${s.shortRem}%` : "暂无数据"}</div>
            </div>
            <div class="q-right"><span class="q-pct" style="color:#4f46e5">${fmtDelta(s.shortDelta)}</span></div>
          </div>
          <div class="q-row">
            <div class="q-info">
              <div class="q-label">每周消耗</div>
              <div class="q-sub">${s.weeklyRem != null ? `当前剩余 ${s.weeklyRem}%` : "暂无数据"}</div>
            </div>
            <div class="q-right"><span class="q-pct" style="color:#4f46e5">${fmtDelta(s.weeklyDelta)}</span></div>
          </div>
          <div class="b-meta">
            <span>对话轮次 ${this.chat.turns || 0}</span>
            <span>${s.fetchedAt ? `更新于 ${esc(fmtUpdatedAt(s.fetchedAt))}` : "喵~"}</span>
          </div>
        `;
        return;
      }

      const { usage, page, lastError } = this.stateData;
      const modelLabel = (page && page.model) || "Auto";
      const compute = usage && usage.compute;
      const now = Date.now();

      let bodyHtml = "";
      if (lastError && lastError.error === "signed_out") {
        bodyHtml = `<div class="quote-text">未登录 Gemini 账号喵…</div>`;
      } else if (compute) {
        const rows = [
          ["五小时剩余", compute.short, usage.forecast && usage.forecast.short],
          ["每周剩余", compute.weekly, usage.forecast && usage.forecast.weekly]
        ];
        bodyHtml = rows.map(([title, w, fc]) => {
          if (!w) {
            return `<div class="q-row">
              <div class="q-info">
                <div class="q-label">${title}</div>
                <div class="q-sub">暂未下发（接口未返回该窗口）</div>
              </div>
              <div class="q-right">
                <span class="q-pct" style="color:#94a3b8">--</span>
              </div>
            </div>`;
          }
          const rem = Math.max(0, Math.min(100, Math.round(100 - w.pct)));
          const resetTxt = w.resetsAt ? `${fmtDur(w.resetsAt - now)}后重置` : "暂无重置时间";
          const fcTxt = fc ? ` · 约${fmtDur(fc.msLeft)}耗尽` : "";
          return `<div class="q-row">
            <div class="q-info">
              <div class="q-label">${title}</div>
              <div class="q-sub">${esc(resetTxt + fcTxt)}</div>
            </div>
            <div class="q-right">
              <span class="q-pct" style="color:${remainingColor(rem)}">${rem}%</span>
              ${ringSvg(rem)}
            </div>
          </div>`;
        }).join("");
      } else if (usage && usage.kind === "counters" && this.stateData.topCounter) {
        const tc = this.stateData.topCounter;
        const rem = Math.max(0, Math.min(100, Math.round(100 - tc.pct)));
        bodyHtml = `<div class="q-row">
          <div class="q-info">
            <div class="q-label">最高功能限额</div>
            <div class="q-sub">${tc.resetsAt ? fmtDur(tc.resetsAt - now) + "后重置" : ""}</div>
          </div>
          <div class="q-right">
            <span class="q-pct" style="color:${remainingColor(rem)}">${rem}%</span>
            ${ringSvg(rem)}
          </div>
        </div>`;
      } else {
        bodyHtml = `<div class="quote-text">正在等待 Gemini 配额数据…</div>`;
      }

      const s = this.stateData.settings || {};
      const refreshBtnHtml = s.clickRefreshEnabled
        ? ""
        : `<button type="button" class="b-refresh-btn" data-act="refresh-quota" title="立即刷新配额">↻ 刷新</button>`;

      this.bubbleEl.innerHTML = `
        <div class="b-head">
          <span class="b-title">✦ Gemini 配额</span>
          <span class="b-model">${esc(modelLabel)}</span>
        </div>
        ${bodyHtml}
        <div class="b-meta">
          <span>对话轮次</span>
          <span>${this.chat.turns || 0}</span>
        </div>
        <div class="b-updated-row">
          ${refreshBtnHtml}
          <span class="b-updated">最后更新：${esc(fmtUpdatedAt(usage && usage.fetchedAt))}</span>
        </div>
      `;
    }

    // ---- 右键菜单 ----------------------------------------------------------
    openContextMenu(clientX, clientY) {
      const s = this.stateData.settings || {};
      const scale = s.widgetScale || 100;
      const mark = (on) => (on ? "✓" : " ");

      this.ctxMenu.innerHTML = `
        <div class="ctx-slider-row">
          <span>缩放</span>
          <input type="range" min="50" max="200" step="10" value="${scale}" />
          <span class="scale-val">${scale}%</span>
        </div>
        <div class="ctx-sep"></div>
        <div class="ctx-item" data-cmd="toggle-sound"><span>手势音效</span><span>${mark(s.soundEnabled !== false)}</span></div>
        <div class="ctx-item" data-cmd="toggle-pill"><span>底部剩余胶囊</span><span>${mark(s.miniPillEnabled !== false)}</span></div>
        <div class="ctx-item" data-cmd="toggle-pulse"><span>干活呼吸与角标</span><span>${mark(s.workingPulseEnabled !== false)}</span></div>
        <div class="ctx-item" data-cmd="toggle-notify"><span>阈值与回满通知</span><span>${mark(s.notificationsEnabled !== false)}</span></div>
        <div class="ctx-sep"></div>
        <div class="ctx-item" data-cmd="refresh"><span>立即刷新配额</span><span>↻</span></div>
        <div class="ctx-item" data-cmd="test-notify"><span>测试桌面提醒</span><span>🔔</span></div>
        <div class="ctx-item" data-cmd="open-options"><span>完整设置</span><span>⚙</span></div>
        <div class="ctx-sep"></div>
        <div class="ctx-item" data-cmd="hide-session"><span>本次隐藏Gemini娘</span><span>✕</span></div>
      `;

      const slider = this.ctxMenu.querySelector('input[type="range"]');
      const scaleVal = this.ctxMenu.querySelector(".scale-val");
      slider.addEventListener("input", () => {
        const val = Number(slider.value);
        scaleVal.textContent = val + "%";
        this.stateData.settings = Object.assign({}, this.stateData.settings, { widgetScale: val });
        this.applyLayout();
      });
      slider.addEventListener("change", () => {
        if (this.cb.onSaveSettings) this.cb.onSaveSettings({ widgetScale: Number(slider.value) });
      });

      this.ctxMenu.querySelectorAll(".ctx-item").forEach((el) => {
        el.addEventListener("click", () => {
          const cmd = el.getAttribute("data-cmd");
          this.closeContextMenu();
          if (cmd === "toggle-sound") this.cb.onSaveSettings({ soundEnabled: s.soundEnabled === false });
          else if (cmd === "toggle-pill") this.cb.onSaveSettings({ miniPillEnabled: s.miniPillEnabled === false });
          else if (cmd === "toggle-pulse") this.cb.onSaveSettings({ workingPulseEnabled: s.workingPulseEnabled === false });
          else if (cmd === "toggle-notify") this.cb.onSaveSettings({ notificationsEnabled: s.notificationsEnabled === false });
          else if (cmd === "refresh") this.cb.onRefresh && this.cb.onRefresh();
          else if (cmd === "test-notify") this.cb.onTestNotify && this.cb.onTestNotify();
          else if (cmd === "open-options") this.cb.onOpenOptions && this.cb.onOpenOptions();
          else if (cmd === "hide-session") { this.sessionHidden = true; this.applyLayout(); }
        });
      });

      this.ctxMenu.classList.add("open");
      const mw = this.ctxMenu.offsetWidth || 210;
      const mh = this.ctxMenu.offsetHeight || 260;
      const x = Math.max(8, Math.min(window.innerWidth - mw - 8, clientX));
      const y = Math.max(8, Math.min(window.innerHeight - mh - 8, clientY));
      this.ctxMenu.style.left = x + "px";
      this.ctxMenu.style.top = y + "px";
    }

    closeContextMenu() {
      this.ctxMenu.classList.remove("open");
    }
  }

  window.GemNekoWidget = CatgirlWidget;
})();
