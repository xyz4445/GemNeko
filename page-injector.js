// page-injector.js — 运行在 gemini.google.com 的 MAIN world (document_start)。
// 1. 主动调用 BardFrontendService.CheckGeminiQuota (batchexecute rpcid "qpEbW") 获取配额。
// 2. 监听页面自身的 qpEbW 与 /StreamGenerate 请求，实时派发 quota_sniffed / gen_start / gen_done 事件。
(() => {
  "use strict";
  if (window.__gemnekoInjected) return;
  window.__gemnekoInjected = true;

  const SRC_OUT = "gemneko-injector";
  const SRC_IN = "gemneko-cs";
  const RPC_QUOTA = "qpEbW";
  const GEN_RE = /\/StreamGenerate\b/;
  const BATCH_RE = /\/batchexecute\b/;
  const GQL_RE = /\/graphql\/schemas\/GEMINI_WEB_GRAPHQL\/executeQuery\b/;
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

  const ARGS_COMPUTE = JSON.stringify([[[1, 2]]]);
  const ARGS_ALL = "[]";

  function post(type, payload) {
    try {
      window.postMessage(Object.assign({ source: SRC_OUT, type }, payload || {}), location.origin);
    } catch (_) {}
  }

  function authPrefix() {
    const m = location.pathname.match(/^\/u\/(\d+)(?=\/|$)/);
    return m ? m[0] : "";
  }

  function authIndex() {
    const m = location.pathname.match(/^\/u\/(\d+)(?=\/|$)/);
    return m ? Number(m[1]) : 0;
  }

  function parseBatch(text) {
    const out = [];
    if (typeof text !== "string") return out;
    for (const line of text.split("\n")) {
      const s = line.trim();
      if (!s.startsWith("[")) continue;
      let arr;
      try { arr = JSON.parse(s); } catch (_) { continue; }
      if (!Array.isArray(arr)) continue;
      for (const env of arr) {
        if (!Array.isArray(env) || env[0] !== "wrb.fr") continue;
        let data = null;
        if (typeof env[2] === "string") {
          try { data = JSON.parse(env[2]); } catch (_) {}
        }
        out.push({ rpc: env[1], data, error: Array.isArray(env[5]) ? env[5][0] : null });
      }
    }
    return out;
  }

  function quotaRowsFrom(text) {
    const rows = [];
    let sawQuota = false;
    let error = null;
    for (const e of parseBatch(text)) {
      if (e.rpc !== RPC_QUOTA) continue;
      sawQuota = true;
      if (e.error != null) { error = e.error; continue; }
      if (Array.isArray(e.data) && Array.isArray(e.data[0])) rows.push(...e.data[0]);
    }
    return { sawQuota, rows, error };
  }

  function gqlRowsFrom(text) {
    const rows = [];
    let sawQuota = false;
    try {
      const parsed = JSON.parse(text);
      const root = Array.isArray(parsed) ? parsed[0] : parsed;
      const pools = root && root.data && root.data.viewer && root.data.viewer.if_can_see_usage_limits
        && root.data.viewer.if_can_see_usage_limits.rpcs
        && root.data.viewer.if_can_see_usage_limits.rpcs.getUsageInfo
        && root.data.viewer.if_can_see_usage_limits.rpcs.getUsageInfo.pools;
      if (!Array.isArray(pools)) return { sawQuota: false, rows };
      sawQuota = true;
      for (const p of pools) {
        if (!p || (p.poolType !== "GXU_FIVE_HOURLY" && p.poolType !== "GXU_WEEKLY")) continue;
        const unit = p.poolType === "GXU_FIVE_HOURLY" ? 1 : 2;
        const pct = Math.max(0, Number(p.percentageUsed || 0) * 100);
        const ms = p.gxu && p.gxu.windowRefreshesAt ? Date.parse(p.gxu.windowRefreshesAt) : NaN;
        const ts = Number.isFinite(ms) ? [Math.floor(ms / 1000), (ms % 1000) * 1e6] : null;
        rows.push([[99, 2], unit, pct, ts, null, null]);
      }
    } catch (_) {}
    return { sawQuota, rows };
  }

  async function callGraphqlQuota() {
    const qs = new URLSearchParams({ query_signature: GQL_SIG, variables: GQL_VARS });
    const res = await nativeFetch(authPrefix() + "/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery?" + qs.toString(), {
      method: "GET",
      credentials: "include",
      headers: { accept: "application/json" }
    });
    if (res.status === 401 || res.status === 403) throw new Error("signed_out");
    if (!res.ok) throw new Error("http_" + res.status);
    return gqlRowsFrom(await res.text());
  }

  const nativeFetch = window.fetch.bind(window);
  let reqSeq = Math.floor(Math.random() * 9000) + 1000;

  async function callQuota(args) {
    const W = window.WIZ_global_data || {};
    const at = W.SNlM0e;
    if (!at) throw new Error("signed_out");
    const qs = new URLSearchParams({
      rpcids: RPC_QUOTA,
      "source-path": location.pathname.replace(/^\/u\/\d+/, "") || "/app",
      bl: W.cfb2h || "",
      "f.sid": W.FdrFJe || "",
      hl: document.documentElement.lang || "en",
      _reqid: String((reqSeq += 100000)),
      rt: "c"
    });
    const body = new URLSearchParams({
      "f.req": JSON.stringify([[[RPC_QUOTA, args, null, "generic"]]]),
      at
    });
    const res = await nativeFetch(authPrefix() + "/_/BardChatUi/data/batchexecute?" + qs.toString(), {
      method: "POST",
      credentials: "include",
      headers: {
        "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
        "x-same-domain": "1"
      },
      body
    });
    if (res.status === 401 || res.status === 403) throw new Error("signed_out");
    if (!res.ok) throw new Error("http_" + res.status);
    return quotaRowsFrom(await res.text());
  }

  async function fetchQuota() {
    const [compute, all, gql] = await Promise.allSettled([
      callQuota(ARGS_COMPUTE),
      callQuota(ARGS_ALL),
      callGraphqlQuota()
    ]);
    if (compute.status === "rejected" && all.status === "rejected" && gql.status === "rejected") {
      throw compute.reason;
    }
    const rows = [];
    let error = null;
    let complete = true;
    for (const r of [compute, all, gql]) {
      if (r.status !== "fulfilled") { complete = false; continue; }
      rows.push(...r.value.rows);
      if (r.value.error != null || !r.value.sawQuota) {
        if (r !== gql) {
          error = r.value.error != null ? r.value.error : "no_quota";
          complete = false;
        }
      }
    }
    return { rows, error, complete };
  }

  function urlOf(input) {
    try { return typeof input === "string" ? input : (input && input.url) || String(input); } catch (_) { return ""; }
  }
  function isQuotaUrl(u) { return BATCH_RE.test(u) && u.indexOf(RPC_QUOTA) !== -1; }
  function isGqlQuotaUrl(u) { return GQL_RE.test(u) && u.indexOf("includeUsageLimits") !== -1; }

  function onQuotaText(text) {
    const { sawQuota, rows } = quotaRowsFrom(text);
    if (sawQuota && rows.length) post("quota_sniffed", { rows, authuser: authIndex(), at: Date.now() });
  }
  function onGqlText(text) {
    const { sawQuota, rows } = gqlRowsFrom(text);
    if (sawQuota && rows.length) post("quota_sniffed", { rows, authuser: authIndex(), at: Date.now() });
  }

  let genActive = 0;
  function genStart() { genActive++; post("gen_start", { authuser: authIndex(), active: genActive }); }
  function genDone() { genActive = Math.max(0, genActive - 1); post("gen_done", { authuser: authIndex(), active: genActive }); }

  window.fetch = function (input, init) {
    const u = urlOf(input);
    const isGen = GEN_RE.test(u);
    if (isGen) genStart();
    const p = nativeFetch(input, init);
    if (isQuotaUrl(u)) {
      p.then((res) => res.clone().text()).then(onQuotaText).catch(() => {});
    } else if (isGqlQuotaUrl(u)) {
      p.then((res) => res.clone().text()).then(onGqlText).catch(() => {});
    }
    if (isGen) {
      p.then((res) => res.clone().text()).then(genDone, genDone).catch(genDone);
    }
    return p;
  };

  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    try { this.__gemnekoUrl = String(url || ""); } catch (_) {}
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const u = this.__gemnekoUrl || "";
    if (isQuotaUrl(u)) {
      this.addEventListener("load", () => {
        try {
          if (this.responseType === "" || this.responseType === "text") onQuotaText(this.responseText);
        } catch (_) {}
      });
    } else if (GEN_RE.test(u)) {
      genStart();
      let done = false;
      const fin = () => { if (!done) { done = true; genDone(); } };
      this.addEventListener("loadend", fin);
    }
    return XS.apply(this, arguments);
  };

  window.addEventListener("message", (ev) => {
    if (ev.source !== window) return;
    const d = ev.data;
    if (!d || d.source !== SRC_IN) return;
    if (d.type === "fetch_quota") {
      fetchQuota().then(
        (r) => post("quota_result", { id: d.id, rows: r.rows, error: r.error, complete: r.complete, authuser: authIndex() }),
        (e) => post("quota_result", { id: d.id, error: String((e && e.message) || e), authuser: authIndex() })
      );
    }
  });

  post("injector_ready", { authuser: authIndex() });
})();
