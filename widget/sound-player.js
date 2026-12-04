// widget/sound-player.js — 基于 Web Audio API 的手势音效播放器。
(() => {
  "use strict";

  class SoundPlayer {
    constructor() {
      this.ctx = null;
      this.buffers = new Map();
      this.loading = new Map();
      this.enabled = true;
      this.urls = {
        tap: chrome.runtime.getURL("assets/sounds/tap.wav"),
        press: chrome.runtime.getURL("assets/sounds/press.wav"),
        release: chrome.runtime.getURL("assets/sounds/release.wav")
      };
    }

    setEnabled(val) {
      this.enabled = val !== false;
    }

    ensureContext() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    async load(name) {
      if (this.buffers.has(name)) return this.buffers.get(name);
      if (this.loading.has(name)) return this.loading.get(name);
      const url = this.urls[name];
      const ctx = this.ensureContext();
      if (!url || !ctx) return null;

      const p = fetch(url)
        .then((r) => r.arrayBuffer())
        .then((buf) => ctx.decodeAudioData(buf))
        .then((decoded) => {
          this.buffers.set(name, decoded);
          return decoded;
        })
        .catch(() => null)
        .finally(() => this.loading.delete(name));

      this.loading.set(name, p);
      return p;
    }

    warmup() {
      this.ensureContext();
      for (const name of Object.keys(this.urls)) {
        this.load(name);
      }
    }

    async play(name) {
      if (!this.enabled) return;
      const ctx = this.ensureContext();
      if (!ctx) return;
      const buf = await this.load(name);
      if (!buf || !this.enabled) return;
      try {
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const gain = ctx.createGain();
        gain.gain.value = 0.75;
        src.connect(gain);
        gain.connect(ctx.destination);
        src.start(0);
      } catch (_) {}
    }
  }

  window.GemNekoSoundPlayer = SoundPlayer;
})();
