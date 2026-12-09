/* Receipts: a local, hash-chained record of every cross-site exchange.
 * It is the visitor's copy, not the site's: it never leaves this browser. */

import { canonical, sha256Hex } from "./core.js";

const KEY = "pact.ledger.v1";

export class Ledger {
  constructor(storageKey = KEY) {
    this.storageKey = storageKey;
  }

  entries() {
    try {
      const raw = JSON.parse(localStorage.getItem(this.storageKey) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }

  get lastHash() {
    const all = this.entries();
    return all.length ? all[all.length - 1].hash : "genesis";
  }

  async add(event) {
    const all = this.entries();
    const body = {
      seq: all.length + 1,
      at: new Date().toISOString(),
      prev: all.length ? all[all.length - 1].hash : "genesis",
      ...event,
    };
    const hash = await sha256Hex(body.prev + canonical(body));
    const entry = { ...body, hash };
    all.push(entry);
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(all.slice(-400)));
    } catch { /* a full storage is not a reason to break the request */ }
    return entry;
  }

  async verify() {
    const all = this.entries();
    let prev = "genesis";
    for (const entry of all) {
      const { hash, ...body } = entry;
      const expected = await sha256Hex(String(body.prev) + canonical(body));
      if (expected !== hash || body.prev !== prev) return { ok: false, brokenAt: entry.seq, count: all.length };
      prev = hash;
    }
    return { ok: true, count: all.length, head: prev };
  }

  export() {
    return JSON.stringify({ exportedAt: new Date().toISOString(), entries: this.entries() }, null, 2);
  }

  clear() {
    localStorage.removeItem(this.storageKey);
  }
}
