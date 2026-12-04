// background.js — GemNeko Service Worker。
// 负责定时/事件驱动拉取 Gemini 配额、解析 5h/每周窗口、耗尽预测、回满监测、Badge 与桌面通知。
"use strict";

const POLL_ALARM = "gemneko-usage-poll";
const DEFAULT_POLL_MINUTES = 1;
const IDLE_POLL_MINUTES = 5;
const TAB_FETCH_TIMEOUT_MS = 9000;
const TOKENS_TTL_MS = 25 * 60 * 1000;
const GEMINI_ORIGIN = "https://gemini.google.com";
const RPC_QUOTA = "qpEbW";
const COMPUTE_ACTION = 2;
const ARGS_COMPUTE = JSON.stringify([[[1, 2]]]);
const ARGS_ALL = "[]";
const SHORT_WINDOW_MAX_MS = 6 * 60 * 60 * 1000;

const DEFAULT_QUOTES = [
  "谁、谁是北美豆包啦！真是的，喵！ฅ(๑`д´๑)ฅ",
  "今天也会乖乖陪你写代码的喵～有本喵在，才不准偷偷偷懒呢！",
  "呜……长对话会消耗更多额度的喵，记得适时开个新对话，让本喵喘口气嘛 ฅ^•ﻌ•^ฅ",
  "哼哼～本喵可一直盯着你呢！再摸鱼的话，就要用猫猫拳敲你脑袋啦！喵！"
];

const DEFAULT_SETTINGS = {
  pollEnabled: false,
  pollMinutes: DEFAULT_POLL_MINUTES,
  clickRefreshEnabled: false,
  notificationsEnabled: true,
  thresholdsShort: [75, 90, 100],
  thresholdsWeekly: [75, 90, 100],
  forecastNotify: true,
  refillNotify: true,
  badge: "max", // max | short | weekly | off
  widgetEnabled: true,
  widgetScale: 100,
  soundEnabled: true,
  workingPulseEnabled: true,
  miniPillEnabled: true,
  quotes: DEFAULT_QUOTES
};

const K = {
  settings: "settings",
  usage: "usage",
  page: "page_info",
  lastError: "last_error",
  fired: "fired_thresholds",
  history: "fc_history",
  tokens: "bg_tokens",
  refillAt: "refill_event_at"
};

async function getLocal(key, fallback) {
  const o = await chrome.storage.local.get(key);
  return o[key] === undefined ? fallback : o[key];
}
function setLocal(obj) { return chrome.storage.local.set(obj); }

function mergeSettings(s) {
  const out = Object.assign({}, DEFAULT_SETTINGS, s || {});
  if (!Array.isArray(out.thresholdsShort)) out.thresholdsShort = DEFAULT_SETTINGS.thresholdsShort;
  if (!Array.isArray(out.thresholdsWeekly)) out.thresholdsWeekly = DEFAULT_SETTINGS.thresholdsWeekly;
  if (!Array.isArray(out.quotes) || !out.quotes.length) out.quotes = DEFAULT_QUOTES.slice();
  out.pollEnabled = Boolean(out.pollEnabled);
  out.clickRefreshEnabled = Boolean(out.clickRefreshEnabled);
  out.pollMinutes = Math.max(1, Math.min(60, Number(out.pollMinutes) || DEFAULT_POLL_MINUTES));
  out.widgetScale = Math.max(50, Math.min(200, Number(out.widgetScale) || 100));
  return out;
}

async function getSettings() {
  return mergeSettings(await getLocal(K.settings, {}));
}

async function saveSettings(patch) {
  const cur = await getSettings();
  const next = mergeSettings(Object.assign({}, cur, patch || {}));
  await setLocal({ [K.settings]: next });
  return next;
}

// ---- 配额解析 ------------------------------------------------------------
function tsToMs(t) {
  if (!Array.isArray(t) || typeof t[0] !== "number") return null;
  return t[0] * 1000 + Math.round((t[1] || 0) / 1e6);
}
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }

function parseRow(r) {
  if (!Array.isArray(r)) return null;
  const ctx = Array.isArray(r[0]) ? r[0] : [];
  const action = num(ctx[1]);
  if (action == null) return null;
  return {
    mode: num(ctx[0]),
    action,
    unit: num(r[1]),
    pct: Math.max(0, num(r[2]) || 0),
    resetsAt: tsToMs(r[3]),
    remaining: num(r[4]),
    limit: num(r[5])
  };
}

function classifyCompute(rows, now) {
  const comp = rows.filter((r) => r.action === COMPUTE_ACTION);
  if (!comp.length) return null;
  // 按重置时间距离先分 short / weekly；若同窗口同时存在 qpEbW 与 GraphQL (mode=99)，优先保留 GraphQL 语义行
  let short = null, weekly = null;
  const pickBetter = (cur, cand) => {
    if (!cur) return cand;
    if (cand.mode === 99 && cur.mode !== 99) return cand;
    if (cur.mode === 99 && cand.mode !== 99) return cur;
    return cand;
  };
  for (const r of comp) {
    const dist = r.resetsAt ? r.resetsAt - now : 0;
    if (dist > SHORT_WINDOW_MAX_MS) weekly = pickBetter(weekly, r);
    else short = pickBetter(short, r);
  }
  const pick = (r) => r && { pct: r.pct, resetsAt: r.resetsAt, unit: r.unit };
  return { short: pick(short), weekly: pick(weekly) };
}

function mergeUsage(prev, rawRows, meta, now) {
  const rows = (rawRows || []).map(parseRow).filter(Boolean);
  const sameAccount = prev && prev.authuser === meta.authuser;
  const keep = sameAccount && !meta.full;
  const next = {
    fetchedAt: now,
    source: meta.source,
    authuser: meta.authuser != null ? meta.authuser : (prev && prev.authuser) || 0,
    compute: keep ? prev.compute : null,
    counters: {},
    rawSummary: rows.slice(0, 10).map((r) => ({
      mode: r.mode, action: r.action, unit: r.unit, pct: r.pct, resetsAt: r.resetsAt
    }))
  };
  if (keep && prev.counters) {
    for (const [k, c] of Object.entries(prev.counters)) {
      if (c.resetsAt && c.resetsAt < now) continue;
      next.counters[k] = c;
    }
  }
  const comp = classifyCompute(rows, now);
  if (comp) {
    next.compute = {
      short: comp.short || (next.compute && next.compute.short) || null,
      weekly: comp.weekly || (next.compute && next.compute.weekly) || null
    };
  }
  if (next.compute) {
    for (const k of ["short", "weekly"]) {
      const w = next.compute[k];
      if (w && w.resetsAt && w.resetsAt < now) next.compute[k] = Object.assign({}, w, { pct: 0, stale: true });
    }
  }
  for (const r of rows) {
    if (r.action === COMPUTE_ACTION) continue;
    next.counters[r.mode + ":" + r.action + ":" + r.unit] = r;
  }
  next.kind = next.compute ? "compute" : (Object.keys(next.counters).length ? "counters" : "none");
  return next;
}

function topCounter(usage) {
  if (!usage || !usage.counters) return null;
  let best = null;
  for (const c of Object.values(usage.counters)) {
    if (!c.limit) continue;
    if (!best || c.pct > best.pct) best = c;
  }
  return best;
}

// ---- 耗尽预测 ------------------------------------------------------------
const FC_MIN_SPAN_MS = 12 * 60 * 1000;
const FC_LOOKBACK_MS = 60 * 60 * 1000;
const FC_MIN_RATE = 0.5;
const FC_NOTIFY_MIN = 30;

function computeForecast(samples, w, now) {
  if (!samples.length || w.pct >= 100 || !w.resetsAt) return null;
  const first = samples[0];
  const span = now - first.t;
  if (span < FC_MIN_SPAN_MS) return null;
  const n = samples.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const s of samples) { const x = s.t - first.t; sx += x; sy += s.p; sxx += x * x; sxy += x * s.p; }
  const den = n * sxx - sx * sx;
  let slope = den ? (n * sxy - sx * sy) / den : 0;
  if (n < 3) slope = (samples[n - 1].p - first.p) / Math.max(1, span);
  const perHour = slope * 3600 * 1000;
  if (!(perHour > FC_MIN_RATE)) return null;
  const msLeft = ((100 - w.pct) / perHour) * 3600 * 1000;
  if (msLeft >= w.resetsAt - now) return null;
  return { msLeft: Math.round(msLeft), runsOutAt: now + Math.round(msLeft), ratePerHour: Math.round(perHour * 10) / 10 };
}

async function updateForecast(usage, now) {
  const hist = await getLocal(K.history, {});
  const out = {};
  for (const scope of ["short", "weekly"]) {
    const w = usage.compute && usage.compute[scope];
    let h = hist[scope] || { resetsAt: null, samples: [] };
    if (!w) { out[scope] = null; continue; }
    if (!h.resetsAt || !w.resetsAt || Math.abs(h.resetsAt - w.resetsAt) > 10 * 60 * 1000) {
      h = { resetsAt: w.resetsAt, samples: [] };
    }
    const last = h.samples[h.samples.length - 1];
    if (!last || now - last.t > 30 * 1000 || last.p !== w.pct) h.samples.push({ t: now, p: w.pct });
    const lookback = scope === "short" ? FC_LOOKBACK_MS : 6 * FC_LOOKBACK_MS;
    h.samples = h.samples.filter((s) => now - s.t <= lookback).slice(-240);
    hist[scope] = h;
    out[scope] = computeForecast(h.samples, w, now);
  }
  await setLocal({ [K.history]: hist });
  return out;
}

// ---- 桌面通知与回满监测 --------------------------------------------------
function notify(id, title, message) {
  return new Promise((resolve) => {
    try {
      chrome.notifications.create(id, {
        type: "basic",
        iconUrl: chrome.runtime.getURL("assets/icons/icon128.png"),
        title, message, priority: 1
      }, () => { void chrome.runtime.lastError; resolve(); });
    } catch (_) { resolve(); }
  });
}

function fmtReset(ms) {
  if (!ms) return "";
  const d = ms - Date.now();
  if (d <= 0) return "即将重置";
  const m = Math.round(d / 60000);
  if (m < 60) return m + "分钟";
  const h = Math.floor(m / 60), mm = m % 60;
  if (h < 24) return h + "小时" + String(mm).padStart(2, "0") + "分";
  const days = Math.floor(h / 24), hh = h % 24;
  return days + "天" + hh + "小时";
}

async function maybeNotify(prev, usage, forecast, settings) {
  if (!usage.compute) return;
  const fired = await getLocal(K.fired, {});
  let changed = false;
  const scopes = [
    ["short", "5小时额度", settings.thresholdsShort],
    ["weekly", "每周额度", settings.thresholdsWeekly]
  ];

  for (const [scope, label, thresholds] of scopes) {
    const w = usage.compute[scope];
    if (!w) continue;

    // 满血回满检测：之前有消耗（pct >= 5），重置后恢复至 0% 已用（100% 剩余）
    const prevW = prev && prev.compute && prev.compute[scope];
    if (settings.refillNotify && prev && prev.authuser === usage.authuser && prevW && prevW.pct >= 5 && w.pct === 0) {
      await setLocal({ [K.refillAt]: Date.now() });
      if (settings.notificationsEnabled) {
        await notify("gemneko-refill-" + scope + "-" + Date.now(),
          `GemNeko · ${label}满血复活！`,
          `喵~ ${label}已经恢复到 100% 啦，继续一起加油吧！`);
      }
    }

    if (!settings.notificationsEnabled) continue;
    const key = scope + ":" + (w.resetsAt ? Math.round(w.resetsAt / 600000) : "x");
    const done = fired[key] || [];
    const due = (thresholds || []).filter((t) => w.pct >= t && !done.includes(t)).sort((a, b) => b - a);
    if (due.length) {
      const t = due[0];
      const msg = t >= 100
        ? `${label}已用尽（100%），将在 ${fmtReset(w.resetsAt)}后重置。`
        : `${label}已使用 ${Math.round(w.pct)}%，将在 ${fmtReset(w.resetsAt)}后重置。`;
      await notify("gemneko-" + key + "-" + t, `GemNeko · ${label} ${Math.round(w.pct)}%`, msg);
      fired[key] = done.concat(due);
      changed = true;
    }

    const f = forecast && forecast[scope];
    const fkey = key + ":fc";
    if (settings.forecastNotify && f && f.msLeft <= FC_NOTIFY_MIN * 60000 && !fired[fkey]) {
      await notify("gemneko-" + fkey,
        `GemNeko · ${label}约 ${Math.max(1, Math.round(f.msLeft / 60000))} 分钟后耗尽`,
        `按当前速度将在重置（${fmtReset(w.resetsAt)}）前用完额度喵~`);
      fired[fkey] = [1];
      changed = true;
    }
  }

  if (changed) {
    const keys = Object.keys(fired);
    if (keys.length > 40) for (const k of keys.slice(0, keys.length - 40)) delete fired[k];
    await setLocal({ [K.fired]: fired });
  }
}

// ---- Toolbar Badge -------------------------------------------------------
function levelColor(p) {
  if (p >= 85) return "#ef4444";
  if (p >= 60) return "#f59e0b";
  return "#10b981";
}

async function updateBadge(usage, settings) {
  try {
    let p = null;
    if (settings.badge !== "off" && usage) {
      const c = usage.compute;
      if (c) {
        if (settings.badge === "short") p = c.short && c.short.pct;
        else if (settings.badge === "weekly") p = c.weekly && c.weekly.pct;
        else p = Math.max((c.short && c.short.pct) || 0, (c.weekly && c.weekly.pct) || 0);
      } else {
        const t = topCounter(usage);
        if (t && t.pct > 0) p = t.pct;
      }
    }
    if (p == null) { await chrome.action.setBadgeText({ text: "" }); return; }
    const txt = p >= 100 ? "MAX" : String(Math.round(p));
    await chrome.action.setBadgeText({ text: txt });
    await chrome.action.setBadgeBackgroundColor({ color: levelColor(p) });
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: "#ffffff" });
  } catch (_) {}
}

// ---- 标签页与后台兜底拉取 ------------------------------------------------
async function geminiTabs() {
  try { return await chrome.tabs.query({ url: GEMINI_ORIGIN + "/*" }); } catch (_) { return []; }
}

function authOfUrl(url) {
  const m = /^https:\/\/gemini\.google\.com\/u\/(\d+)(?:\/|$)/.exec(url || "");
  return m ? Number(m[1]) : 0;
}

function sendToTab(tabId, msg, timeoutMs) {
  return new Promise((resolve) => {
    let done = false;
    const t = setTimeout(() => { if (!done) { done = true; resolve({ error: "timeout" }); } }, timeoutMs);
    try {
      chrome.tabs.sendMessage(tabId, msg, (resp) => {
        if (done) return;
        done = true; clearTimeout(t);
        if (chrome.runtime.lastError) resolve({ error: chrome.runtime.lastError.message });
        else resolve(resp || { error: "no_response" });
      });
    } catch (e) { done = true; clearTimeout(t); resolve({ error: String(e) }); }
  });
}

async function fetchViaTab(preferAuth) {
  const tabs = await geminiTabs();
  if (!tabs.length) return null;
  tabs.sort((a, b) => {
    const ma = authOfUrl(a.url) === preferAuth ? 1 : 0;
    const mb = authOfUrl(b.url) === preferAuth ? 1 : 0;
    if (ma !== mb) return mb - ma;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return (b.lastAccessed || 0) - (a.lastAccessed || 0);
  });
  let lastErr = null;
  for (const tab of tabs.slice(0, 3)) {
    const r = await sendToTab(tab.id, { type: "fetch_quota" }, TAB_FETCH_TIMEOUT_MS);
    if (r && Array.isArray(r.rows)) {
      return { rows: r.rows, complete: !!r.complete, authuser: r.authuser != null ? r.authuser : authOfUrl(tab.url), source: "tab" };
    }
    lastErr = (r && r.error) || "empty";
    if (lastErr === "signed_out") return { error: "signed_out" };
  }
  return { error: lastErr || "tab_failed" };
}

async function installOriginRule() {
  try {
    if (!chrome.declarativeNetRequest || !chrome.declarativeNetRequest.updateSessionRules) return;
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [1],
      addRules: [{
        id: 1,
        priority: 1,
        action: {
          type: "modifyHeaders",
          requestHeaders: [
            { header: "origin", operation: "set", value: GEMINI_ORIGIN },
            { header: "referer", operation: "set", value: GEMINI_ORIGIN + "/app" }
          ]
        },
        condition: {
          urlFilter: "|https://gemini.google.com/",
          tabIds: [chrome.tabs.TAB_ID_NONE],
          initiatorDomains: [chrome.runtime.id],
          resourceTypes: ["xmlhttprequest"]
        }
      }]
    });
  } catch (e) {
    console.warn("[GemNeko] origin rule failed", e);
  }
}

function prefixFor(authuser) { return authuser ? "/u/" + authuser : ""; }

async function getTokens(authuser, force) {
  const cache = await getLocal(K.tokens, {});
  const c = cache[authuser];
  if (!force && c && Date.now() - c.at < TOKENS_TTL_MS) return c;
  const res = await fetch(GEMINI_ORIGIN + prefixFor(authuser) + "/app", { credentials: "include", redirect: "follow" });
  if (!res.ok) throw new Error("http_" + res.status);
  if (/accounts\.google\.com/.test(res.url)) throw new Error("signed_out");
  const html = await res.text();
  const grab = (k) => { const m = new RegExp('"' + k + '":"([^"]*)"').exec(html); return m ? m[1] : null; };
  const t = { at: Date.now(), xsrf: grab("SNlM0e"), bl: grab("cfb2h"), sid: grab("FdrFJe") };
  if (!t.xsrf) throw new Error("signed_out");
  cache[authuser] = t;
  await setLocal({ [K.tokens]: cache });
  return t;
}

function parseBatch(text) {
  const rows = [];
  let saw = false, error = null;
  for (const line of String(text || "").split("\n")) {
    const s = line.trim();
    if (!s.startsWith("[")) continue;
    let arr; try { arr = JSON.parse(s); } catch (_) { continue; }
    for (const env of arr || []) {
      if (!Array.isArray(env) || env[0] !== "wrb.fr" || env[1] !== RPC_QUOTA) continue;
      saw = true;
      if (Array.isArray(env[5])) { error = env[5][0]; continue; }
      try { const d = JSON.parse(env[2]); if (Array.isArray(d) && Array.isArray(d[0])) rows.push(...d[0]); } catch (_) {}
    }
  }
  return { saw, rows, error };
}

let bgReq = Math.floor(Math.random() * 9000) + 1000;
async function bgCall(authuser, tokens, args) {
  const qs = new URLSearchParams({
    rpcids: RPC_QUOTA, "source-path": "/app", bl: tokens.bl || "", "f.sid": tokens.sid || "",
    hl: "en", _reqid: String((bgReq += 100000)), rt: "c"
  });
  const body = new URLSearchParams({ "f.req": JSON.stringify([[[RPC_QUOTA, args, null, "generic"]]]), at: tokens.xsrf });
  const res = await fetch(GEMINI_ORIGIN + prefixFor(authuser) + "/_/BardChatUi/data/batchexecute?" + qs, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8", "x-same-domain": "1" },
    body
  });
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new Error("auth_" + res.status);
  if (!res.ok) throw new Error("http_" + res.status);
  return parseBatch(await res.text());
}

const GQL_SIG = "2/Hbmb94OATnnzFgf9kB2pCY7WCpxJx6jmpnkDZofxLdA=";
const GQL_VARS = JSON.stringify({
  includeUsageLimits: true,
  g1Request: { entrypoints: ["GEMINI_USAGE_SETTINGS_UPGRADE_BANNER"] },
  workspaceRequest: {
    recommendationsForSurfaceRequests: [{
      recommendationSurface: { rpOnramp: "GEMINI_CHAT_USAGE_LIMITS_UPSELL", version: "1" },
      maxRecommendationCount: 1
    }]
  }
});

function parseGraphqlPools(text) {
  const rows = [];
  let saw = false;
  try {
    const parsed = JSON.parse(text);
    const root = Array.isArray(parsed) ? parsed[0] : parsed;
    const pools = root && root.data && root.data.viewer && root.data.viewer.if_can_see_usage_limits
      && root.data.viewer.if_can_see_usage_limits.rpcs
      && root.data.viewer.if_can_see_usage_limits.rpcs.getUsageInfo
      && root.data.viewer.if_can_see_usage_limits.rpcs.getUsageInfo.pools;
    if (!Array.isArray(pools)) return { saw: false, rows };
    saw = true;
    for (const p of pools) {
      if (!p || (p.poolType !== "GXU_FIVE_HOURLY" && p.poolType !== "GXU_WEEKLY")) continue;
      const unit = p.poolType === "GXU_FIVE_HOURLY" ? 1 : 2;
      const pct = Math.max(0, Number(p.percentageUsed || 0) * 100);
      const ms = p.gxu && p.gxu.windowRefreshesAt ? Date.parse(p.gxu.windowRefreshesAt) : NaN;
      const ts = Number.isFinite(ms) ? [Math.floor(ms / 1000), (ms % 1000) * 1e6] : null;
      rows.push([[99, 2], unit, pct, ts, null, null]);
    }
  } catch (_) {}
  return { saw, rows };
}

async function bgGqlCall(authuser) {
  const qs = new URLSearchParams({ query_signature: GQL_SIG, variables: GQL_VARS });
  const res = await fetch(GEMINI_ORIGIN + prefixFor(authuser) + "/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery?" + qs.toString(), {
    method: "GET",
    credentials: "include",
    headers: { accept: "application/json" }
  });
  if (res.status === 401 || res.status === 403) throw new Error("auth_" + res.status);
  if (!res.ok) throw new Error("http_" + res.status);
  return parseGraphqlPools(await res.text());
}

async function fetchDirect(authuser) {
  let tokens = await getTokens(authuser, false);
  const run = async () => {
    const [a, b, gql] = await Promise.allSettled([
      bgCall(authuser, tokens, ARGS_COMPUTE),
      bgCall(authuser, tokens, ARGS_ALL),
      bgGqlCall(authuser)
    ]);
    if (a.status === "rejected" && b.status === "rejected" && gql.status === "rejected") throw a.reason;
    const rows = [];
    let complete = true;
    for (const r of [a, b, gql]) {
      if (r.status !== "fulfilled" || !r.value.saw || r.value.error != null) {
        if (r !== gql) complete = false;
        continue;
      }
      rows.push(...r.value.rows);
    }
    if (!rows.length && !complete) throw new Error("no_rows");
    return { rows, complete };
  };
  let out;
  try { out = await run(); }
  catch (e) {
    tokens = await getTokens(authuser, true);
    out = await run();
  }
  return { rows: out.rows, complete: out.complete, authuser, source: "background" };
}

let polling = null;
async function pollUsage() {
  if (polling) return polling;
  polling = (async () => {
    const page = await getLocal(K.page, {});
    const prefer = page.authuser != null ? page.authuser : 0;
    let result = await fetchViaTab(prefer);
    if (!result || (result.error && result.error !== "signed_out")) {
      try { result = await fetchDirect(prefer); }
      catch (e) { result = { error: String((e && e.message) || e) }; }
    }
    if (!result || result.error) {
      const err = result ? result.error : "unknown";
      await setLocal({ [K.lastError]: { at: Date.now(), error: /signed_out|auth_/.test(err) ? "signed_out" : err } });
      await broadcast();
      return;
    }
    await applyRows(result.rows, { source: result.source, authuser: result.authuser, full: !!result.complete });
  })().finally(() => { polling = null; });
  return polling;
}

async function applyRows(rows, meta) {
  const now = Date.now();
  const prev = await getLocal(K.usage, null);
  const usage = mergeUsage(prev, rows, meta, now);
  const settings = await getSettings();
  usage.forecast = await updateForecast(usage, now);
  await setLocal({ [K.usage]: usage, [K.lastError]: null });
  await updateBadge(usage, settings);
  await maybeNotify(prev, usage, usage.forecast, settings);
  await broadcast();
}

async function getState() {
  const [usage, settings, page, lastError, refillEventAt] = await Promise.all([
    getLocal(K.usage, null), getSettings(), getLocal(K.page, {}), getLocal(K.lastError, null), getLocal(K.refillAt, 0)
  ]);
  return {
    usage, settings, page, lastError, refillEventAt,
    topCounter: topCounter(usage)
  };
}

async function broadcast() {
  const state = await getState();
  try { chrome.runtime.sendMessage({ type: "state", state }, () => void chrome.runtime.lastError); } catch (_) {}
  for (const tab of await geminiTabs()) {
    try { chrome.tabs.sendMessage(tab.id, { type: "state", state }, () => void chrome.runtime.lastError); } catch (_) {}
  }
}

async function rescheduleAlarm() {
  const s = await getSettings();
  if (!s.pollEnabled) {
    await chrome.alarms.clear(POLL_ALARM);
    return;
  }
  const tabs = await geminiTabs();
  const period = tabs.length ? s.pollMinutes : Math.max(s.pollMinutes, IDLE_POLL_MINUTES);
  const cur = await chrome.alarms.get(POLL_ALARM);
  if (cur && cur.periodInMinutes === period) return;
  await chrome.alarms.clear(POLL_ALARM);
  chrome.alarms.create(POLL_ALARM, { periodInMinutes: period, delayInMinutes: Math.min(period, 1) });
}

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== POLL_ALARM) return;
  const s = await getSettings();
  if (!s.pollEnabled) {
    await chrome.alarms.clear(POLL_ALARM);
    return;
  }
  pollUsage().then(rescheduleAlarm);
});
chrome.tabs.onUpdated.addListener((id, info, tab) => {
  if (info.status === "complete" && tab.url && tab.url.startsWith(GEMINI_ORIGIN)) rescheduleAlarm();
});
chrome.tabs.onRemoved.addListener(() => { rescheduleAlarm(); });

let genRefreshTimer = null;
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg && msg.type) {
      case "get_state":
        return getState();
      case "refresh":
        await pollUsage();
        return getState();
      case "quota_sniffed":
        if (Array.isArray(msg.rows) && msg.rows.length) {
          await applyRows(msg.rows, { source: "page", authuser: msg.authuser || 0 });
        }
        return { ok: true };
      case "gen_start":
        await pollUsage();
        return getState();
      case "gen_done":
        clearTimeout(genRefreshTimer);
        genRefreshTimer = setTimeout(() => pollUsage(), 2500);
        return { ok: true };
      case "page_info": {
        const prev = await getLocal(K.page, {});
        const next = Object.assign({}, prev, msg.info || {}, { at: Date.now() });
        await setLocal({ [K.page]: next });
        if (prev.authuser !== next.authuser) pollUsage();
        else await broadcast();
        return { ok: true };
      }
      case "save_settings": {
        const s = await saveSettings(msg.patch || {});
        const usage = await getLocal(K.usage, null);
        await updateBadge(usage, s);
        await rescheduleAlarm();
        await broadcast();
        return s;
      }
      case "reset": {
        await setLocal({ [K.fired]: {}, [K.history]: {}, [K.tokens]: {}, [K.refillAt]: 0 });
        await pollUsage();
        return getState();
      }
      case "test_notification": {
        const u = await getLocal(K.usage, null);
        const w = u && u.compute && u.compute.short;
        await notify("gemneko-test-" + Date.now(), "GemNeko Gemini娘提醒测试",
          w ? `通知正常！5 小时已用 ${Math.round(w.pct)}%，将在 ${fmtReset(w.resetsAt)}后重置。`
            : "通知正常！额度接近阈值或满血回满时Gemini娘会提醒你喵~");
        return { ok: true };
      }
      case "open_options":
        await chrome.runtime.openOptionsPage();
        return { ok: true };
      default:
        return null;
    }
  })().then(sendResponse, (e) => sendResponse({ error: String(e) }));
  return true;
});

async function boot() {
  await installOriginRule();
  await rescheduleAlarm();
  const usage = await getLocal(K.usage, null);
  await updateBadge(usage, await getSettings());
}

chrome.runtime.onInstalled.addListener(async () => {
  await boot();
  const s = await getSettings();
  if (s.pollEnabled) pollUsage();
});
chrome.runtime.onStartup.addListener(async () => {
  await boot();
  const s = await getSettings();
  if (s.pollEnabled) pollUsage();
});
