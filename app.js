/* Pact Desk — the page a visitor actually uses. */

import { Runner } from "./runtime/runner.js";
import { Ledger } from "./runtime/ledger.js";
import { inspectSite } from "./runtime/trust.js";
import { loadNetwork } from "./runtime/network.js";
import { DEFAULT_PROFILE, SENSITIVITY, FIELD_LABEL, mask } from "./runtime/policy.js";
import { PROVIDERS, clearModelSettings, loadModelSettings, saveModelSettings } from "./runtime/llm.js";
import { escapeHtml, clock, hostLabel } from "./runtime/core.js";
import { ACTIONS } from "./site-actions.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

const DETAIL_FIELDS = [
  ["full_name", "Name", ""],
  ["member_id", "Member number", ""],
  ["prescription_id", "Prescription", ""],
  ["medication", "Medication", ""],
  ["address", "Address", "wide-field"],
  ["phone", "Phone", ""],
  ["birthdate", "Date of birth", ""],
  ["pickup_code", "Pickup code", ""],
  ["note", "Note for a desk", "wide-field"],
];

const state = {
  profile: null,
  settings: loadModelSettings(),
  links: {},
  desk: null,
  runner: null,
  session: null,
  ledger: new Ledger(),
  run: null,
};

/* --------------------------------------------------------------- storage -- */

function loadProfile() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("pact.profile.v1") || "{}"); } catch { saved = {}; }
  return { ...DEFAULT_PROFILE, ...saved };
}

function saveProfile() {
  localStorage.setItem("pact.profile.v1", JSON.stringify(state.profile));
}

/* ------------------------------------------------------------------ init -- */

async function boot() {
  state.profile = loadProfile();
  renderDetails();

  const linksJson = await fetch("./links.json", { cache: "no-store" }).then(r => r.json());
  state.links = JSON.parse(JSON.stringify(linksJson.networks.pact_desk));

  const params = new URLSearchParams(location.search);
  if (params.get("peerPharmacy")) {
    state.links.refill_desk.url = params.get("peerPharmacy").replace(/\/$/, "") + "/refill_desk";
  }
  if (params.get("peerCourier")) {
    state.links.parcel_desk.url = params.get("peerCourier").replace(/\/$/, "") + "/parcel_desk";
  }

  state.desk = await loadNetwork(new URL("./", location.href).href, "pact_desk", { links: state.links });
  state.session = { grants: new Map(), calls: new Map(), id: crypto.randomUUID() };

  state.runner = new Runner({
    desk: state.desk,
    links: state.links,
    settings: state.settings,
    ledger: state.ledger,
    consent: askConsent,
    emit: onEvent,
    localActions: ACTIONS,
    fetchProfile: () => state.profile,
  });

  wireTabs();
  wireAsk();
  wireDetails();
  wireInspect();
  wireReceipts();
  wireSettings();
  await refreshReceipts();
}

/* ------------------------------------------------------------------ tabs -- */

function wireTabs() {
  $$(".tab").forEach(tab => tab.addEventListener("click", () => {
    $$(".tab").forEach(t => t.classList.toggle("is-on", t === tab));
    $$(".view").forEach(view => view.classList.add("hidden"));
    const target = $("#view-" + tab.dataset.view);
    target?.classList.remove("hidden");
    if (tab.dataset.view === "receipts") refreshReceipts();
    if (tab.dataset.view === "sites") $("#inspect-url").focus();
  }));
}

/* ------------------------------------------------------------------- ask -- */

function wireAsk() {
  $("#ask-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const input = $("#ask-input");
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    ask(text);
  });
  $("#ask-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $("#ask-form").requestSubmit();
    }
  });
  $$("#suggestions .chip").forEach(chip => chip.addEventListener("click", () => {
    $("#ask-input").value = chip.dataset.ask;
    $("#ask-form").requestSubmit();
  }));
}

async function ask(text) {
  const thread = $("#thread");
  thread.append(node(`<div class="msg msg-user">${escapeHtml(text)}</div>`));

  const block = node(`<article class="msg msg-desk">
      <div class="plan" data-plan hidden></div>
      <div class="trace" data-trace></div>
      <div data-answer></div>
    </article>`);
  thread.append(block);
  thread.scrollTop = thread.scrollHeight;

  state.run = { block, traceEl: block.querySelector("[data-trace]"), items: new Map() };
  resetRunPanel();

  const send = $(".send", $("#ask-form"));
  send.disabled = true;
  try {
    const result = await state.runner.ask(text, state.session, { container: $("#frames") });
    renderResult(block, result);
  } catch (error) {
    block.querySelector("[data-answer]").append(
      node(`<div class="error-box"><strong>${escapeHtml(error.code || "Error")}</strong> — ${escapeHtml(error.message)}</div>`),
    );
  } finally {
    send.disabled = false;
    thread.scrollTop = thread.scrollHeight;
    refreshReceipts();
  }
}

function renderResult(block, result) {
  const answer = block.querySelector("[data-answer]");
  if (result.blocks?.length) {
    for (const item of result.blocks) {
      answer.append(node(`<div class="answer-block">
          <p class="peer-name">${escapeHtml(item.label)} ${item.verdict === "trusted" ? "· verified publisher" : ""}</p>
          <div class="answer">${escapeHtml(item.text)}</div>
          <div class="shared">Sent: <b>${item.sentFields.join(", ") || "nothing"}</b>${
            item.withheld?.length ? ` · Not sent: ${escapeHtml(item.withheld.slice(0, 5).map(w => w.label).join(", "))}` : ""
          }</div>
        </div>`));
    }
  } else {
    answer.append(node(`<div class="answer">${escapeHtml(result.answer)}</div>`));
  }
}

function onEvent(event) {
  const run = state.run;
  if (!run) return;

  if (event.type === "plan") {
    const plan = run.block.querySelector("[data-plan]");
    plan.hidden = false;
    plan.innerHTML = `<h3>Plan <span class="mode">${event.mode === "demo" ? "demo planner · no model calls" : "model"}</span></h3>
      <ol>${event.steps.map(s => `<li>Ask <strong>${escapeHtml(s.label)}</strong></li>`).join("")}</ol>`;
    return;
  }

  if (event.type === "step" || event.type === "trust" || event.type === "consent") {
    const key = event.label || event.card?.publisher?.name || event.origin;
    const item = run.items.get(key) || { label: key, tags: [], status: "" };
    if (event.type === "trust") {
      item.tags.push(event.card.verdict === "trusted"
        ? { cls: "good", text: "verified" }
        : { cls: "warn", text: event.card.verdict });
    }
    if (event.type === "consent") {
      item.status = event.decision === "declined" ? "declined" : event.decision === "session" ? "allowed for this visit" : "allowed";
      item.cls = event.decision === "declined" ? "no" : "ok";
    }
    if (event.type === "step") item.status = "reading declaration";
    run.items.set(key, item);
    renderRunPanel();
    return;
  }
  if (event.type === "bridge" && event.state === "confirm") {
    const label = event.origin.replace(/^https?:\/\//, "");
    run.block.querySelector("[data-answer]").append(node(
      `<div class="shared">Waiting for you: this site asks for confirmation on <b>${escapeHtml(label)}</b>, in the panel on the right.</div>`));
    $("#frames").scrollIntoView({ block: "nearest", behavior: "smooth" });
    return;
  }

  if (event.type === "agent") {
    run.traceEl.append(node(`<div><span class="who">${escapeHtml(event.from)}</span><span class="arrow">→</span>${escapeHtml(event.to)}</div>`));
    return;
  }
  if (event.type === "action") {
    const args = Object.entries(event.args || {}).map(([k, v]) => `${k}=${mask(k, v)}`).join(" ");
    run.traceEl.append(node(`<div><span class="who">${escapeHtml(event.action)}</span>(${escapeHtml(args)})</div>`));
    return;
  }
  if (event.type === "error") {
    run.block.querySelector("[data-answer]").append(node(`<div class="error-box">${escapeHtml(event.message)}</div>`));
  }
}

function resetRunPanel() {
  $("#run-empty")?.classList.remove("hidden");
  $("#run-list").replaceChildren();
}

function renderRunPanel() {
  const list = $("#run-list");
  $("#run-empty")?.classList.add("hidden");
  list.replaceChildren();
  for (const item of state.run.items.values()) {
    list.append(node(`<li class="${item.cls || ""}">
        <span class="t">${escapeHtml(item.label)}</span>
        ${item.status ? escapeHtml(item.status) : ""}
        <span class="tags">${item.tags.map(t => `<span class="tag ${t.cls}">${escapeHtml(t.text)}</span>`).join("")}</span>
      </li>`));
  }
}

/* --------------------------------------------------------------- consent -- */

function trustBadge(card) {
  if (card.verdict === "trusted") return `<span class="trust-badge good"><span class="dot"></span>verified publisher</span>`;
  if (card.integrity.state === "mismatch") return `<span class="trust-badge bad"><span class="dot"></span>network changed</span>`;
  return `<span class="trust-badge warn"><span class="dot"></span>${escapeHtml(card.verdict)}</span>`;
}

function askConsent({ card, plan, purpose, label }) {
  const scrim = $("#consent-scrim");
  const optional = plan.rows.filter(row => row.optional && row.available);

  const rows = plan.rows.map(row => {
    const checked = row.included ? "checked" : "";
    const disabled = row.required || !row.available ? "disabled" : "";
    const value = row.available ? escapeHtml(row.value) : `<em>not in your details</em>`;
    return `<div class="field-row ${row.included ? "" : "off"}" data-field="${escapeHtml(row.field)}">
        <input type="checkbox" ${checked} ${disabled} aria-label="${escapeHtml(row.label)}">
        <div>
          <div class="name">${escapeHtml(row.label)}${row.required ? "" : " <span class=\"sens\">optional</span>"}</div>
          <div class="why-line">${escapeHtml(row.why)}</div>
        </div>
        <div class="val">${value}</div>
      </div>`;
  }).join("");

  const withheld = plan.withheld.map(w => `<li><span>${escapeHtml(w.label)}</span><span class="reason">${escapeHtml(w.reason)}</span></li>`).join("");

  const removed = plan.removed.length
    ? `<p class="micro">Removed from your words before sending: <strong>${escapeHtml(plan.removed.join(", "))}</strong>.</p>`
    : "";

  scrim.innerHTML = `
    <div class="consent" role="document">
      <div class="consent-head">
        <p class="consent-kicker"><span>Permission to contact a site</span>${trustBadge(card)}</p>
        <h2 id="consent-title">Let <em>${escapeHtml(label)}</em> answer this?</h2>
        <p class="origin">${escapeHtml(card.origin)} · network ${escapeHtml(card.networkName)} · signed by ${escapeHtml(card.publisher?.name || "an unnamed publisher")}</p>
      </div>
      <div class="consent-body">
        <p class="why">${escapeHtml(purpose)}</p>
        <h3>What would be sent</h3>
        ${rows}
        <h3>What stays on this page</h3>
        <ul class="withheld">${withheld}</ul>
        <h3>The words it will read</h3>
        <div class="text-preview">${escapeHtml(plan.scrubbedText || "(nothing)")}</div>
        ${removed}
        <p class="micro">Limit declared by this desk: ${card.budget.max_calls_per_session} call(s) in a visit, ${card.budget.max_steps} steps. Nothing is sent until you press a button.</p>
      </div>
      <div class="consent-foot">
        <button class="btn ghost" data-decline>Don't ask</button>
        <button class="btn" data-once>Allow once</button>
        <button class="btn primary" data-session>Allow for this visit</button>
      </div>
    </div>`;
  scrim.classList.remove("hidden");

  return new Promise(resolve => {
    const close = (result) => {
      scrim.classList.add("hidden");
      scrim.innerHTML = "";
      document.removeEventListener("keydown", onKey);
      resolve(result);
    };
    const chosen = (session) => {
      const allowOptional = optional
        .filter(row => scrim.querySelector(`[data-field="${row.field}"] input`)?.checked)
        .map(row => row.field);
      close({ allow: true, allowOptional, session });
    };
    const onKey = (event) => { if (event.key === "Escape") close({ allow: false }); };
    scrim.querySelector("[data-decline]").addEventListener("click", () => close({ allow: false }));
    scrim.querySelector("[data-once]").addEventListener("click", () => chosen(false));
    scrim.querySelector("[data-session]").addEventListener("click", () => chosen(true));
    scrim.querySelector(".consent").addEventListener("click", (event) => {
      const box = event.target.closest(".field-row")?.querySelector("input");
      if (box && !box.disabled && event.target.tagName !== "INPUT") {
        box.checked = !box.checked;
        event.target.closest(".field-row").classList.toggle("off", !box.checked);
      }
    });
    document.addEventListener("keydown", onKey);
  });
}

/* --------------------------------------------------------------- details -- */

function renderDetails() {
  const root = $("#detail-fields");
  if (!root) return;
  root.innerHTML = DETAIL_FIELDS.map(([field, label, cls]) => `
    <label class="${cls}">${escapeHtml(label)}
      <input data-detail="${field}" value="${escapeHtml(state.profile[field] ?? "")}" spellcheck="false">
    </label>`).join("");
}

function wireDetails() {
  $("#detail-fields").addEventListener("input", (event) => {
    const field = event.target.dataset.detail;
    if (!field) return;
    state.profile[field] = event.target.value;
    saveProfile();
  });
  $("#reset-details").addEventListener("click", () => {
    state.profile = { ...DEFAULT_PROFILE };
    saveProfile();
    renderDetails();
  });
}

/* -------------------------------------------------------------- inspector -- */

function wireInspect() {
  $("#inspect-form").addEventListener("submit", (event) => {
    event.preventDefault();
    inspect($("#inspect-url").value.trim());
  });
  $$("[data-inspect]").forEach(button => button.addEventListener("click", () => {
    $("#inspect-url").value = button.dataset.inspect;
    inspect(button.dataset.inspect);
  }));
}

async function inspect(url) {
  const out = $("#inspect-out");
  if (!url) return;
  const resolved = new URL(url, location.href);
  const networkName = resolved.pathname.split("/").filter(Boolean).pop();
  const base = resolved.href.replace(/[^/]+\/?$/, "");
  out.innerHTML = `<div class="card"><p class="micro">Reading ${escapeHtml(resolved.origin)} …</p></div>`;
  try {
    const card = await inspectSite(base, networkName, { links: state.links, remember: false });
    out.replaceChildren(renderCard(card));
  } catch (error) {
    out.innerHTML = `<div class="card"><div class="error-box"><strong>${escapeHtml(error.code || "Error")}</strong> — ${escapeHtml(error.message)}</div></div>`;
  }
}

function checkRow(kind, title, detail) {
  const icon = kind === "ok" ? "✓" : kind === "warn" ? "!" : "×";
  return `<div class="check"><span class="ic ${kind}">${icon}</span><div class="body"><b>${escapeHtml(title)}</b><div class="detail">${escapeHtml(detail)}</div></div></div>`;
}

function renderCard(card) {
  const policy = card.policy;
  const accepts = (policy.accepts || []).map(a => {
    const known = state.profile[a.field];
    return `<tr>
        <td><strong>${escapeHtml(a.label || FIELD_LABEL[a.field] || a.field)}</strong><div class="detail">${escapeHtml(a.field)}</div></td>
        <td><span class="sens ${escapeHtml(a.sensitivity || SENSITIVITY[a.field] || "")}">${escapeHtml(a.sensitivity || SENSITIVITY[a.field] || "—")}</span></td>
        <td>${escapeHtml(a.why || "")}</td>
        <td>${known ? escapeHtml(mask(a.field, known)) : "<em>you have not entered one</em>"}</td>
      </tr>`;
  }).join("");

  const integrity = card.integrity.state === "verified"
    ? checkRow("ok", "The file that arrived is the file that was signed", `sha256 ${card.integrity.actual.slice(0, 24)}…`)
    : card.integrity.state === "mismatch"
      ? checkRow("bad", "The network changed after it was signed", `manifest says ${String(card.integrity.expected).slice(0, 16)}… · arrived ${card.integrity.actual.slice(0, 16)}…`)
      : checkRow("warn", "No integrity value published", "nothing to compare the downloaded file against");

  const signature = card.signature.state === "verified"
    ? checkRow("ok", "Signed by the publisher", `key fingerprint ${card.keyFingerprint}`)
    : card.signature.state === "unsigned"
      ? checkRow("warn", "Unsigned", "any host could serve this network")
      : checkRow("bad", "The signature does not verify", card.signature.reason);

  const pin = card.pin.state === "changed"
    ? checkRow("bad", "This publisher key changed since you last approved it", `was ${card.pin.previous}`)
    : card.pin.state === "same"
      ? checkRow("ok", "Same key as last time", `first seen ${String(card.pin.firstSeen).slice(0, 10)}`)
      : checkRow("warn", "New to this browser", "no earlier record to compare");

  const refused = (policy.refuses || []).length
    ? `<p class="micro">Declares it does not want: <strong>${escapeHtml((policy.refuses || []).join(", "))}</strong></p>`
    : "";

  return node(`<div class="card">
      <div class="card-head">
        <div>
          <h2>${escapeHtml(card.publisher?.name || "Unnamed publisher")}</h2>
          <p class="micro">${escapeHtml(card.description)}</p>
        </div>
        ${trustBadge(card)}
      </div>
      <dl class="kv">
        <dt>Origin</dt><dd>${escapeHtml(card.origin)}</dd>
        <dt>Network</dt><dd>${escapeHtml(card.networkName)} · front_man ${escapeHtml(card.frontMan)}</dd>
        <dt>Agents</dt><dd>${escapeHtml(card.agents.join(", "))}</dd>
        <dt>Site actions</dt><dd>${escapeHtml(card.actions.join(", ") || "none")}</dd>
        <dt>Policy version</dt><dd>pact ${escapeHtml(card.version || "—")} · ${escapeHtml(card.policyDigest.slice(0, 16))}…</dd>
        <dt>Purpose</dt><dd>${escapeHtml(policy.purpose || "—")}</dd>
        <dt>Retention</dt><dd>${escapeHtml(policy.retention || "—")}</dd>
      </dl>
      <h3 class="card-title" style="margin-top:18px">Is it still the site you approved?</h3>
      ${integrity}${signature}${pin}
      <h3 class="card-title" style="margin-top:18px">What it asks for</h3>
      <table class="policy-table">
        <thead><tr><th>Field</th><th>Class</th><th>Why</th><th>Yours</th></tr></thead>
        <tbody>${accepts || `<tr><td colspan="4"><em>This desk asks for no fields.</em></td></tr>`}</tbody>
      </table>
      ${refused}
    </div>`);
}

/* --------------------------------------------------------------- receipts -- */

function wireReceipts() {
  $("#verify-ledger").addEventListener("click", async () => {
    const result = await state.ledger.verify();
    $("#ledger-status").textContent = result.ok
      ? `Chain intact · ${result.count} receipts · head ${String(result.head).slice(0, 10)}…`
      : `Chain broken at receipt ${result.brokenAt}`;
  });
  $("#export-ledger").addEventListener("click", () => {
    const blob = new Blob([state.ledger.export()], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "pact-receipts.json";
    link.click();
    URL.revokeObjectURL(link.href);
  });
  $("#clear-ledger").addEventListener("click", async () => {
    if (!confirm("Delete every receipt in this browser? This cannot be undone.")) return;
    state.ledger.clear();
    state.session.grants.clear();
    await refreshReceipts();
    $("#ledger-status").textContent = "Everything forgotten.";
  });
}

async function refreshReceipts() {
  const entries = state.ledger.entries();
  $("#receipt-count").textContent = String(entries.length);
  const out = $("#receipts-out");
  if (!entries.length) {
    out.innerHTML = `<div class="empty-note">No receipts yet. Ask the desk something that crosses to another site.</div>`;
    return;
  }
  const rows = [...entries].reverse().map(entry => {
    const sent = entry.sent?.fields?.length ? entry.sent.fields.map(f => FIELD_LABEL[f] || f).join(", ") : "—";
    const text = entry.sent?.text ? String(entry.sent.text).slice(0, 70) : "";
    const what = entry.kind === "consent" ? "Consent" : entry.kind === "declined" ? "Declined" : "Call";
    return `<tr>
        <td class="mono">${escapeHtml(clock(entry.at))}</td>
        <td>${escapeHtml(what)}</td>
        <td>${escapeHtml(entry.label || entry.origin || "")}<div class="mono">${escapeHtml(entry.origin || "")}</div></td>
        <td>${escapeHtml(sent)}${text ? `<div class="mono">“${escapeHtml(text)}”</div>` : ""}</td>
        <td class="mono">${escapeHtml(String(entry.hash).slice(0, 8))}</td>
      </tr>`;
  }).join("");
  out.innerHTML = `<table class="receipts-table">
      <thead><tr><th>Time</th><th>Event</th><th>Desk</th><th>What was sent</th><th>Hash</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
}

/* --------------------------------------------------------------- settings -- */

function wireSettings() {
  const select = $("#provider");
  select.innerHTML = PROVIDERS.map(p => `<option value="${p.id}">${escapeHtml(p.label)}</option>`).join("");

  const apply = () => {
    $("#base-url").value = state.settings.baseUrl || "";
    $("#model").value = state.settings.model || "";
    $("#api-key").value = state.settings.apiKey || "";
    const match = PROVIDERS.find(p => p.base === state.settings.baseUrl);
    if (match) select.value = match.id;
    $$('input[name="mode"]').forEach(radio => { radio.checked = radio.value === state.settings.mode; });
    $("#model-status").textContent = state.settings.mode === "byok" && state.settings.apiKey
      ? `Model mode · ${state.settings.model}`
      : "Demo planner · no model calls";
    $("#model-card").style.opacity = state.settings.mode === "byok" ? "1" : ".72";
  };
  apply();

  select.addEventListener("change", () => {
    const provider = PROVIDERS.find(p => p.id === select.value);
    if (!provider) return;
    $("#base-url").value = provider.base;
    $("#model").value = provider.model;
  });

  $$('input[name="mode"]').forEach(radio => radio.addEventListener("change", () => {
    state.settings = { ...state.settings, mode: radio.value };
    if (state.runner) state.runner.settings = state.settings;
    saveModelSettings(state.settings);
    apply();
  }));

  $("#save-model").addEventListener("click", () => {
    state.settings = {
      ...state.settings,
      baseUrl: $("#base-url").value.trim(),
      model: $("#model").value.trim(),
      apiKey: $("#api-key").value.trim(),
      mode: $("#api-key").value.trim() ? "byok" : state.settings.mode,
    };
    saveModelSettings(state.settings);
    if (state.runner) state.runner.settings = state.settings;
    apply();
    $("#model-status").textContent = "Saved in this browser.";
  });

  $("#clear-model").addEventListener("click", () => {
    clearModelSettings();
    state.settings = { mode: "demo", baseUrl: PROVIDERS[0].base, model: PROVIDERS[0].model, apiKey: "" };
    if (state.runner) state.runner.settings = state.settings;
    apply();
  });
}

/* ------------------------------------------------------------------ util -- */

function node(html) {
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

boot().catch(error => {
  $("#thread").append(node(`<div class="error-box"><strong>This page could not start</strong> — ${escapeHtml(error.message)}</div>`));
  console.error(error);
});
