/* Pluggable inference: any OpenAI-compatible router, with the visitor's key.
 * The key goes to that router and nowhere else (spec 4). */

import { PactError } from "./core.js";

export const PROVIDERS = [
  { id: "otari", label: "Otari (Mozilla)", base: "https://api.otari.ai/api/v1", model: "alibaba/qwen3.8-flash" },
  { id: "openrouter", label: "OpenRouter", base: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-mini" },
  { id: "openai", label: "OpenAI", base: "https://api.openai.com/v1", model: "gpt-4.1-mini" },
  { id: "local", label: "Local / other", base: "http://127.0.0.1:11434/v1", model: "llama3.2" },
];

export function loadModelSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem("pact.model.v1") || "null");
    if (saved && saved.baseUrl) return { ...saved, mode: saved.apiKey ? "byok" : "demo" };
  } catch { /* fall through */ }
  return { mode: "demo", baseUrl: PROVIDERS[0].base, model: PROVIDERS[0].model, apiKey: "" };
}

export function saveModelSettings(settings) {
  localStorage.setItem("pact.model.v1", JSON.stringify(settings));
}

export function clearModelSettings() {
  localStorage.removeItem("pact.model.v1");
}

/** One non-streaming tool-calling turn. */
export async function chat({ baseUrl, apiKey, model, messages, tools, signal, temperature = 0.2 }) {
  const url = baseUrl.replace(/\/$/, "") + "/chat/completions";
  const body = {
    model,
    messages,
    temperature,
    ...(tools && tools.length ? { tools, tool_choice: "auto" } : {}),
  };
  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") throw new PactError("aborted", "The request was stopped.");
    throw new PactError("router_unreachable", `Could not reach the model router at ${url}. It may not allow calls from a browser.`);
  }
  if (!response.ok) {
    let detail = "";
    try { detail = (await response.json())?.error?.message || ""; } catch { /* not json */ }
    const hint = response.status === 401 ? "Check the key in Settings."
      : response.status === 404 ? "Check the provider address and the model name."
        : response.status === 429 ? "The key has reached its limit."
          : "The router refused the call.";
    throw new PactError("router_http_" + response.status, `${hint} (HTTP ${response.status})${detail ? " — " + detail.slice(0, 160) : ""}`);
  }
  const data = await response.json();
  const message = data?.choices?.[0]?.message;
  if (!message) throw new PactError("router_shape", "The router returned no message.");
  return message;
}
