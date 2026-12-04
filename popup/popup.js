"use strict";

function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}

function fmtDur(ms) {
  if (ms == null) return "";
  if (ms <= 0) return "即将重置";
  const m = Math.max(1, Math.round(ms / 60000));
  if (m < 60) return m + " 分钟";
  const h = Math.floor(m / 60), mm = m % 60;
  if (h < 24) return h + " 小时 " + String(mm).padStart(2, "0") + " 分";
  const d = Math.floor(h / 24), hh = h % 24;
  return d + " 天 " + hh + " 小时";
}

function remColor(rem) {
  if (rem < 15) return "#ef4444";
  if (rem <= 40) return "#f59e0b";
  return "#10b981";
}

function sendBg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (r) => {
      void chrome.runtime.lastError;
      resolve(r);
    });
  });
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

function renderCard(title, w, fc) {
  if (!w) {
    return `
      <div class="card">
        <div class="card-top">
          <span class="card-label">${esc(title)}</span>
          <span class="card-pct" style="color:#94a3b8">--</span>
        </div>
        <div class="bar-bg"><div class="bar-fill" style="width:0%;background:#94a3b8"></div></div>
        <div class="card-sub">暂未下发（当前接口未返回该窗口）</div>
      </div>
    `;
  }
  const rem = Math.max(0, Math.min(100, Math.round(100 - w.pct)));
  const color = remColor(rem);
  const reset = w.resetsAt ? `${fmtDur(w.resetsAt - Date.now())}后重置` : "暂无重置时间";
  const fcTxt = fc ? ` · 预计 ${fmtDur(fc.msLeft)}后耗尽` : "";
  return `
    <div class="card">
      <div class="card-top">
        <span class="card-label">${esc(title)}</span>
        <span class="card-pct" style="color:${color}">${rem}% 剩余</span>
      </div>
      <div class="bar-bg"><div class="bar-fill" style="width:${rem}%;background:${color}"></div></div>
      <div class="card-sub">${esc(reset + fcTxt)}</div>
    </div>
  `;
}

function render(state) {
  if (!state) return;
  const { usage, settings, page, lastError, topCounter } = state;
  const model = (page && page.model) || "未检测到模型";
  const auth = usage && usage.authuser != null ? `/u/${usage.authuser}` : "/u/0";
  document.getElementById("meta-line").textContent = `${model} · 账号 ${auth}`;

  const content = document.getElementById("content");
  const updatedHtml = usage && usage.fetchedAt
    ? `<div class="update-time">最后更新：${esc(fmtUpdatedAt(usage.fetchedAt))}</div>`
    : "";
  if (lastError && lastError.error === "signed_out") {
    content.innerHTML = `<div class="empty">请先在浏览器中登录 gemini.google.com 喵~</div>${updatedHtml}`;
  } else if (usage && usage.compute) {
    const html =
      renderCard("5 小时计算额度", usage.compute.short, usage.forecast && usage.forecast.short) +
      renderCard("每周计算额度", usage.compute.weekly, usage.forecast && usage.forecast.weekly);
    content.innerHTML = (html || `<div class="empty">暂无计算配额数据</div>`) + updatedHtml;
  } else if (usage && usage.kind === "counters" && topCounter) {
    content.innerHTML = renderCard("最高功能限额", topCounter, null) + updatedHtml;
  } else {
    content.innerHTML = `<div class="empty">正在读取 Gemini 配额，请打开或刷新 gemini.google.com 标签页。</div>${updatedHtml}`;
  }

  const s = settings || {};
  document.getElementById("chk-widget").checked = s.widgetEnabled !== false;
  document.getElementById("chk-sound").checked = s.soundEnabled !== false;
  document.getElementById("chk-notify").checked = s.notificationsEnabled !== false;
}

document.addEventListener("DOMContentLoaded", async () => {
  const st = await sendBg({ type: "get_state" });
  render(st);
  if (!st || !st.usage) {
    render(await sendBg({ type: "refresh" }));
  }

  document.getElementById("btn-refresh").addEventListener("click", async () => {
    render(await sendBg({ type: "refresh" }));
  });
  document.getElementById("btn-options").addEventListener("click", () => {
    chrome.runtime.openOptionsPage();
  });

  const bindToggle = (id, key) => {
    document.getElementById(id).addEventListener("change", async (e) => {
      await sendBg({ type: "save_settings", patch: { [key]: e.target.checked } });
    });
  };
  bindToggle("chk-widget", "widgetEnabled");
  bindToggle("chk-sound", "soundEnabled");
  bindToggle("chk-notify", "notificationsEnabled");
});
