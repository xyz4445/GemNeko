// widget/quote-book.js — 避重随机Gemini娘语录本。
(() => {
  "use strict";

  const FALLBACK_QUOTES = [
    "谁、谁是北美豆包啦！真是的，喵！ฅ(๑`д´๑)ฅ",
    "今天也会乖乖陪你写代码的喵～有本喵在，才不准偷偷偷懒呢！",
    "呜……长对话会消耗更多额度的喵，记得适时开个新对话，让本喵喘口气嘛 ฅ^•ﻌ•^ฅ",
    "哼哼～本喵可一直盯着你呢！再摸鱼的话，就要用猫猫拳敲你脑袋啦！喵！"
  ];

  class QuoteBook {
    constructor(lines) {
      this.lastQuote = null;
      this.setLines(lines);
    }

    setLines(lines) {
      const cleaned = Array.isArray(lines)
        ? lines.map((s) => String(s || "").trim()).filter(Boolean)
        : [];
      this.lines = cleaned.length ? cleaned : FALLBACK_QUOTES.slice();
    }

    getLines() {
      return this.lines.slice();
    }

    pick() {
      const unique = Array.from(new Set(this.lines));
      const pool = unique.length > 1
        ? unique.filter((s) => s !== this.lastQuote)
        : unique;
      if (!pool.length) return null;
      const picked = pool[Math.floor(Math.random() * pool.length)];
      this.lastQuote = picked;
      return picked;
    }
  }

  window.GemNekoQuoteBook = QuoteBook;
})();
