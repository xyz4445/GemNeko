"use strict";

function sendBg(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (r) => {
      void chrome.runtime.lastError;
      resolve(r);
    });
  });
}

function parseThresholds(str) {
  return String(str || "")
    .split(/[,，\s]+/)
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n) && n > 0 && n <= 100);
}

function fillForm(s) {
  document.getElementById("opt-widget").checked = s.widgetEnabled !== false;
  document.getElementById("opt-scale").value = s.widgetScale || 100;
  document.getElementById("lbl-scale").textContent = (s.widgetScale || 100) + "%";
  document.getElementById("opt-sound").checked = s.soundEnabled !== false;
  document.getElementById("opt-pulse").checked = s.workingPulseEnabled !== false;
  document.getElementById("opt-click-refresh").checked = !!s.clickRefreshEnabled;
  document.getElementById("opt-poll-enabled").checked = !!s.pollEnabled;
  document.getElementById("opt-poll").value = s.pollMinutes || 1;
  document.getElementById("opt-poll").disabled = !s.pollEnabled;
  document.getElementById("opt-badge").value = s.badge || "max";
  document.getElementById("opt-notify").checked = s.notificationsEnabled !== false;
  document.getElementById("opt-refill").checked = s.refillNotify !== false;
  document.getElementById("opt-forecast").checked = s.forecastNotify !== false;
  document.getElementById("opt-thresholds").value = (s.thresholdsShort || [75, 90, 100]).join(", ");
  document.getElementById("opt-quotes").value = (s.quotes || []).join("\n");
}

function flashStatus(txt) {
  const el = document.getElementById("status-msg");
  el.textContent = txt;
  setTimeout(() => { if (el.textContent === txt) el.textContent = ""; }, 2500);
}

document.addEventListener("DOMContentLoaded", async () => {
  const st = await sendBg({ type: "get_state" });
  if (st && st.settings) fillForm(st.settings);

  document.getElementById("opt-scale").addEventListener("input", (e) => {
    document.getElementById("lbl-scale").textContent = e.target.value + "%";
  });

  document.getElementById("opt-poll-enabled").addEventListener("change", (e) => {
    document.getElementById("opt-poll").disabled = !e.target.checked;
  });

  document.getElementById("btn-save").addEventListener("click", async () => {
    const thresholds = parseThresholds(document.getElementById("opt-thresholds").value);
    const quotes = document.getElementById("opt-quotes").value
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const patch = {
      widgetEnabled: document.getElementById("opt-widget").checked,
      widgetScale: Number(document.getElementById("opt-scale").value) || 100,
      soundEnabled: document.getElementById("opt-sound").checked,
      workingPulseEnabled: document.getElementById("opt-pulse").checked,
      clickRefreshEnabled: document.getElementById("opt-click-refresh").checked,
      pollEnabled: document.getElementById("opt-poll-enabled").checked,
      pollMinutes: Math.max(1, Math.min(60, Number(document.getElementById("opt-poll").value) || 1)),
      badge: document.getElementById("opt-badge").value,
      notificationsEnabled: document.getElementById("opt-notify").checked,
      refillNotify: document.getElementById("opt-refill").checked,
      forecastNotify: document.getElementById("opt-forecast").checked,
      thresholdsShort: thresholds.length ? thresholds : [75, 90, 100],
      thresholdsWeekly: thresholds.length ? thresholds : [75, 90, 100],
      quotes
    };
    const next = await sendBg({ type: "save_settings", patch });
    if (next) fillForm(next);
    flashStatus("设置已保存 ✓");
  });

  document.getElementById("btn-test").addEventListener("click", async () => {
    await sendBg({ type: "test_notification" });
    flashStatus("已发送测试通知");
  });

  document.getElementById("btn-reset").addEventListener("click", async () => {
    await sendBg({ type: "reset" });
    flashStatus("已重置缓存并重新拉取");
  });
});
