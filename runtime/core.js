/* Small shared helpers. No dependencies, no build step. */

export class PactError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = "PactError";
    this.code = code;
    this.detail = detail || null;
  }
}

const encoder = new TextEncoder();

export function bytesOf(input) {
  return typeof input === "string" ? encoder.encode(input) : new Uint8Array(input);
}

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest("SHA-256", bytesOf(input));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Stable JSON: sorted keys, no whitespace. Two sites must hash the same bytes. */
export function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const keys = Object.keys(value).sort();
  return "{" + keys.map(k => JSON.stringify(k) + ":" + canonical(value[k])).join(",") + "}";
}

export function b64ToBytes(b64) {
  const clean = String(b64).replace(/\s+/g, "");
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

export function joinUrl(base, path) {
  const root = base.endsWith("/") ? base : base + "/";
  return new URL(String(path).replace(/^\.\//, ""), root).href;
}

export function sameOrigin(a, b) {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
}

export function clock(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function hostLabel(url) {
  try {
    const u = new URL(url);
    return u.origin + (u.pathname.replace(/\/$/, "") || "");
  } catch { return String(url); }
}

export function truncate(text, n) {
  const s = String(text ?? "");
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
