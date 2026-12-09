/* The suite. No framework: each check names what it proves. */

import { canonical, sha256Hex, b64ToBytes } from "../runtime/core.js";
import { validateNetwork, peerOriginAllowed } from "../runtime/network.js";
import { planDisclosure, scrubText, mask, DEFAULT_PROFILE } from "../runtime/policy.js";
import { inspectSite, signatureMessage, policyDigestOf } from "../runtime/trust.js";
import { Ledger } from "../runtime/ledger.js";
import { Runner } from "../runtime/runner.js";

const abs = (p) => new URL(p, location.href).href;
const checks = [];
const test = (name, fn) => checks.push({ name, fn });
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const assert = (cond, message) => { if (!cond) throw new Error(message || "assertion failed"); };

const LINKS = {
  refill_desk: {
    url: "./peers/pharmacy/refill_desk",
    label: "Northgate Pharmacy",
    description: "Refill status for a prescription on file, refill requests, and opening hours.",
    keywords: ["refill", "prescription", "pharmacy"],
  },
  parcel_desk: {
    url: "./peers/courier/parcel_desk",
    label: "Harborline Courier",
    description: "Same-day delivery quotes and courier bookings to an address, with delivery windows.",
    keywords: ["delivery", "courier", "bring"],
  },
};

/* ------------------------------------------------------------------ core -- */

test("canonical() does not depend on key order", () => {
  const a = canonical({ b: 1, a: [2, { d: 4, c: 3 }] });
  const b = canonical({ a: [2, { c: 3, d: 4 }], b: 1 });
  assert(a === b, `${a} !== ${b}`);
  assert(a === '{"a":[2,{"c":3,"d":4}],"b":1}', a);
});

test("sha256() matches the published test vector", async () => {
  assert(await sha256Hex("abc") === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

/* ---------------------------------------------------------------- policy -- */

test("a required field is in the bundle, an optional one is not", () => {
  const plan = planDisclosure({
    profile: DEFAULT_PROFILE,
    policy: {
      accepts: [
        { field: "member_id", required: true },
        { field: "note", required: false },
      ],
      refuses: [],
      request_text: "scrub",
    },
    request: "",
  });
  assert(plan.fields.member_id === DEFAULT_PROFILE.member_id, "member_id missing");
  assert(plan.fields.note === undefined, "optional note was sent without approval");
  assert(plan.canProceed, "should be able to proceed");
});

test("a sensitive field is never auto-shared, even when a desk accepts it", () => {
  const plan = planDisclosure({
    profile: DEFAULT_PROFILE,
    policy: { accepts: [{ field: "medication", required: true }], refuses: [], request_text: "scrub" },
    request: "",
  });
  const withheld = plan.withheld.find(w => w.field === "medication");
  assert(withheld, "medication was not listed as withheld");
  assert(/never shares/i.test(withheld.reason), withheld.reason);
});

test("a desk that refuses a field gets it marked as refused", () => {
  const plan = planDisclosure({
    profile: DEFAULT_PROFILE,
    policy: { accepts: [{ field: "member_id", required: true }], refuses: ["address"], request_text: "scrub" },
    request: "",
  });
  const withheld = plan.withheld.find(w => w.field === "address");
  assert(withheld && /does not want/i.test(withheld.reason), withheld?.reason);
});

test("a missing required field stops the call (fail closed)", () => {
  const plan = planDisclosure({
    profile: { ...DEFAULT_PROFILE, prescription_id: "" },
    policy: { accepts: [{ field: "prescription_id", required: true }], refuses: [], request_text: "scrub" },
    request: "",
  });
  assert(plan.canProceed === false, "should not be able to proceed");
  assert(plan.missing[0].field === "prescription_id");
});

test("scrubText() removes a medication name from a sentence", () => {
  const { text, removed } = scrubText("Please send my Metformin 500 mg refill.", DEFAULT_PROFILE);
  assert(!/metformin/i.test(text), text);
  assert(text.includes("[medication withheld]"), text);
  assert(removed.includes("Medication"), removed.join(","));
});

test("scrubText() catches an identifier written without its prefix", () => {
  const { text } = scrubText("It is 88213, thanks.", DEFAULT_PROFILE);
  assert(!text.includes("88213"), text);
});

test("mask() hides identifiers and keeps a delivery window", () => {
  assert(mask("member_id", "NG-4471-22").endsWith("1-22"));
  assert(!mask("member_id", "NG-4471-22").startsWith("NG-"));
  assert(mask("handoff_window", "Today 18:00–20:00") === "Today 18:00–20:00");
});

/* --------------------------------------------------------------- network -- */

const goodNetwork = () => ({
  metadata: { description: "test" },
  tools: [
    { name: "front", function: { description: "front" }, instructions: "", tools: ["worker"] },
    { name: "worker", function: { description: "worker" }, instructions: "", tools: ["action:ping"] },
  ],
});

test("a network with duplicate agent names is rejected", () => {
  const net = goodNetwork();
  net.tools.push({ name: "worker", function: { description: "again" }, instructions: "", tools: [] });
  let error = null;
  try { validateNetwork(net, { networkName: "t", frontMan: "front" }); } catch (e) { error = e; }
  assert(error && error.code === "duplicate_agent", error?.code);
});

test("a reference to an unpublished link is rejected before any call", () => {
  const net = goodNetwork();
  net.tools[0].tools = ["nowhere"];
  let error = null;
  try { validateNetwork(net, { networkName: "t", frontMan: "front", links: {} }); } catch (e) { error = e; }
  assert(error && error.code === "bad_reference", error?.code);
});

test("a front_man that is not in the network is rejected", () => {
  let error = null;
  try { validateNetwork(goodNetwork(), { networkName: "t", frontMan: "ghost" }); } catch (e) { error = e; }
  assert(error && error.code === "bad_front_man", error?.code);
});

test("a symbolic peer reference resolves through links.json", () => {
  const net = goodNetwork();
  net.tools[0].tools = ["worker", "refill_desk"];
  const out = validateNetwork(net, { networkName: "t", frontMan: "front", links: LINKS });
  assert(out.agents.size === 2);
});

test("peer policy: a listed origin is allowed, an unlisted one is not", () => {
  const manifest = { allowed_peers: ["https://a.example"], peer_policy: { mode: "listed" } };
  assert(peerOriginAllowed(manifest, "https://a.example/network", "https://desk.example"));
  assert(!peerOriginAllowed(manifest, "https://b.example/network", "https://desk.example"));
  assert(peerOriginAllowed({ peer_policy: { mode: "open" } }, "https://b.example/network", "https://desk.example"));
});

/* ----------------------------------------------------------------- trust -- */

test("the signed message has a stable shape", async () => {
  const digest = await policyDigestOf({ accepts: [] });
  const message = signatureMessage({ networkName: "refill_desk", networkSha256: "abc", policyDigest: digest });
  assert(message.split("\n")[0] === "pact/v0.1");
  assert(message.split("\n")[1] === "refill_desk");
});

test("the pharmacy's published network verifies", async () => {
  const card = await inspectSite(abs("../peers/pharmacy/"), "refill_desk", { links: LINKS, remember: false });
  assert(card.verdict === "trusted", `verdict=${card.verdict} integrity=${card.integrity.state} sig=${card.signature.state}`);
  assert(card.integrity.actual === card.integrity.expected, "hash differs");
});

test("the courier's published network verifies and refuses health data", async () => {
  const card = await inspectSite(abs("../peers/courier/"), "parcel_desk", { links: LINKS, remember: false });
  assert(card.verdict === "trusted", card.verdict);
  assert(card.policy.refuses.includes("prescription_id"), "courier should refuse a prescription number");
});

test("a tampered copy fails the hash and the signature", async () => {
  const card = await inspectSite(abs("../peers/pharmacy-tampered/"), "refill_desk", { links: LINKS, remember: false });
  assert(card.integrity.state === "mismatch", card.integrity.state);
  assert(card.signature.ok === false, "signature should not verify");
  assert(card.verdict !== "trusted", card.verdict);
});

test("an unknown network name is an error, not a fuzzy match", async () => {
  let error = null;
  try { await inspectSite(abs("../peers/pharmacy/"), "refil_desk", { links: LINKS, remember: false }); } catch (e) { error = e; }
  assert(error && error.code === "unknown_network", error?.code);
});

/* ---------------------------------------------------------------- ledger -- */

test("the ledger chains and detects an edited receipt", async () => {
  const ledger = new Ledger("pact.ledger.test.v1");
  ledger.clear();
  await ledger.add({ kind: "consent", origin: "https://a.example", label: "A" });
  await ledger.add({ kind: "call", origin: "https://a.example", label: "A", answer: "ok" });
  const first = await ledger.verify();
  assert(first.ok && first.count === 2, JSON.stringify(first));

  const entries = ledger.entries();
  entries[0].label = "B";
  localStorage.setItem("pact.ledger.test.v1", JSON.stringify(entries));
  const second = await ledger.verify();
  assert(second.ok === false && second.brokenAt === 1, JSON.stringify(second));
  ledger.clear();
});

/* ---------------------------------------------------------------- runner -- */

function runnerWithLinks() {
  const desk = {
    base: new URL("./", location.href).href,
    origin: location.origin,
    manifest: { allowed_peers: ["self"], peer_policy: { mode: "listed" } },
    network: { name: "pact_desk", frontMan: "desk_agent", agents: new Map(), steps: 8 },
  };
  return new Runner({
    desk, links: LINKS, settings: { mode: "demo" }, ledger: new Ledger("pact.ledger.runner.v1"),
    consent: async () => ({ allow: false }), emit: () => {}, localActions: {},
    fetchProfile: () => DEFAULT_PROFILE,
  });
}

test("a request about a refill and a delivery needs both desks", () => {
  const runner = runnerWithLinks();
  const plan = runner.planPeers("Is my refill ready, and can someone bring it this evening?");
  assert(plan.length === 2, JSON.stringify(plan.map(p => p.ref)));
  assert(plan[0].ref === "refill_desk", plan[0].ref);
});

test("a request about a refill alone needs one desk", () => {
  const runner = runnerWithLinks();
  const plan = runner.planPeers("Is my refill ready?");
  assert(plan.length === 1 && plan[0].ref === "refill_desk", JSON.stringify(plan.map(p => p.ref)));
});

test("arguments come from approved fields, never from the model", () => {
  const runner = runnerWithLinks();
  const args = runner.buildArgs(
    { properties: { member_id: { type: "string" }, prescription_id: { type: "string" } }, required: ["member_id", "prescription_id"] },
    { member_id: "NG-4471-22" },
    "check my refill",
  );
  assert(args.member_id === "NG-4471-22");
  assert(args.prescription_id === undefined, "an unapproved field was filled in");
});

test("a delivery window in the request is read as a window", () => {
  const runner = runnerWithLinks();
  assert(runner.readWindow("Book the Today 18:00–20:00 slot") === "Today 18:00–20:00");
  assert(runner.readWindow("Book tomorrow 08:00-10:00") === "Tomorrow 08:00–10:00");
  assert(runner.readWindow("whenever") === null);
});

/* ------------------------------------------------------------------- run -- */

const list = document.getElementById("list");
const summary = document.getElementById("summary");
let passed = 0;
for (const check of checks) {
  const li = document.createElement("li");
  try {
    await check.fn();
    passed += 1;
    li.className = "ok";
    li.innerHTML = `<span class="ic">✓</span><span>${check.name}</span>`;
  } catch (error) {
    li.className = "bad";
    li.innerHTML = `<span class="ic">×</span><span>${check.name}<span class="detail">${String(error.message || error)}</span></span>`;
  }
  list.append(li);
}
const all = passed === checks.length;
summary.className = "summary " + (all ? "pass" : "fail");
summary.textContent = `${passed}/${checks.length} checks passed${all ? " — the published files behave as declared." : ""}`;
window.__pactChecks = { passed, total: checks.length };
