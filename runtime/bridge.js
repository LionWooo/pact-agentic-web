/* The origin-checked bridge to a peer site's own actions.
 *
 * A call never runs in the caller's page: the peer's bridge page runs it on the
 * peer's origin, with the peer's own confirmation for anything irreversible.
 * Both sides check `event.origin`. */

import { PactError, joinUrl } from "./core.js";

const READY_TIMEOUT = 9000;

export class PeerBridge {
  constructor(base, { container, onStatus } = {}) {
    this.base = base;
    this.origin = new URL(base).origin;
    this.container = container || null;
    this.onStatus = onStatus || (() => {});
    this.frame = null;
    this.ready = null;
    this.pending = new Map();
    this.seq = 0;
    this.onMessage = this.onMessage.bind(this);
  }

  mount(container) {
    this.container = container;
    if (this.wrap && this.wrap.parentElement !== container) container.appendChild(this.wrap);
  }

  ensure() {
    if (this.ready) return this.ready;
    this.ready = new Promise((resolve, reject) => {
      const frame = document.createElement("iframe");
      frame.src = joinUrl(this.base, "bridge.html");
      frame.title = `Action bridge for ${this.base}`;
      if (this.origin !== location.origin) {
        // Cross-origin: the peer must keep its own origin for its own storage and CORS.
        frame.setAttribute("sandbox", "allow-scripts allow-forms allow-same-origin");
      }
      frame.className = "peer-frame";
      frame.style.height = "0px";
      const wrap = document.createElement("div");
      wrap.className = "frame-wrap";
      const head = document.createElement("div");
      head.className = "frame-head";
      const path = new URL(this.base).pathname.replace(/\/$/, "");
      head.innerHTML = `<span>${this.origin.replace(/^https?:\/\//, "")}${path}</span><span>action bridge</span>`;
      wrap.append(head, frame);
      if (this.container) this.container.appendChild(wrap);
      this.wrap = wrap;
      this.frame = frame;
      window.addEventListener("message", this.onMessage);
      const timer = setTimeout(() => {
        reject(new PactError("bridge_timeout", `The site's bridge did not answer in ${READY_TIMEOUT / 1000}s.`));
      }, READY_TIMEOUT);
      this._resolveReady = () => { clearTimeout(timer); resolve(frame); };
      this._rejectReady = (error) => { clearTimeout(timer); reject(error); };
    });
    return this.ready;
  }

  onMessage(event) {
    if (event.origin !== this.origin) return;
    if (this.frame && event.source !== this.frame.contentWindow) return;
    const msg = event.data;
    if (!msg || typeof msg.pact !== "string") return;
    if (msg.pact === "pact/ready/v1") {
      this.catalog = msg.catalog || {};
      this.onStatus({ state: "ready", origin: this.origin });
      this._resolveReady?.(this.frame);
      return;
    }
    if (msg.pact === "pact/size/v1") {
      if (this.frame) this.frame.style.height = Math.min(Math.max(Number(msg.height) || 0, 0), 520) + "px";
      return;
    }
    if (msg.pact === "pact/confirm/v1") {
      this.onStatus({ state: "confirm", action: msg.action, origin: this.origin });
      return;
    }
    if (msg.pact !== "pact/result/v1") return;
    const wait = this.pending.get(msg.id);
    if (!wait) return;
    this.pending.delete(msg.id);
    clearTimeout(wait.timer);
    if (msg.ok) wait.resolve(msg.data);
    else wait.reject(new PactError(msg.error?.code || "peer_failed", msg.error?.message || "The peer desk reported a failure."));
  }

  async call(action, args, { confirm = false, timeout = 30000 } = {}) {
    await this.ensure();
    const id = `c${++this.seq}-${Math.random().toString(36).slice(2, 8)}`;
    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new PactError("unknown_outcome", confirm
          ? "The site stopped answering after a write began. The outcome is unknown: check on the site before trying again."
          : "The site stopped answering."));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
    });
    this.onStatus({ state: "call", action, origin: this.origin });
    this.frame.contentWindow.postMessage({ pact: "pact/request/v1", id, action, args }, this.origin);
    return promise;
  }

  destroy() {
    window.removeEventListener("message", this.onMessage);
    this.pending.forEach(w => clearTimeout(w.timer));
    this.pending.clear();
    this.wrap?.remove();
    this.frame = null;
    this.wrap = null;
    this.ready = null;
  }
}
