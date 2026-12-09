/* The browser runtime for Pact: loads a published network, runs its agents here,
 * asks for consent before it contacts another origin, and keeps the receipt.
 *
 * Two planning paths over the same graph:
 *   - model mode: any OpenAI-compatible router with the visitor's own key
 *   - demo mode : a deterministic planner that follows agent descriptions, so a
 *                 judge (or a visitor) can run everything without a key and
 *                 without spending anything
 * Everything that matters — consent, field policy, origin checks, limits,
 * receipts — is identical in both. */

import { PactError, canonical, escapeHtml, joinUrl } from "./core.js";
import { inspectSite, policyDigestOf, signatureMessage } from "./trust.js";
import { peerOriginAllowed } from "./network.js";
import { NEVER_AUTO, SENSITIVITY, FIELD_LABEL, planDisclosure } from "./policy.js";
import { PeerBridge } from "./bridge.js";
import { chat } from "./llm.js";

const STOP = new Set(("a an the and or of to for my me i is it are was be with in on at that this these those " +
  "you your we our can could would should please do does did have has had what which who when where how much many " +
  "about from as if then than there here they them he she his her its not no yes").split(" "));

const WRITE_INTENT = /\b(place|order|request|renew|refill\s+it|send|book|schedule|go ahead|yes|confirm)\b/i;
const READ_INTENT = /\b(is|ready|status|when|what|how|cost|price|quote|open|hours|available|check)\b/i;

function tokens(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(t => t && !STOP.has(t) && t.length > 1);
}

function scoreText(text, candidate) {
  const want = new Set(tokens(text));
  const cand = tokens(candidate);
  if (!want.size || !cand.length) return 0;
  let hits = 0;
  for (const token of new Set(cand)) if (want.has(token)) hits += 1;
  return hits / Math.sqrt(cand.length);
}

function schemaOf(agent) {
  return agent.function?.parameters || {
    type: "object",
    properties: { request: { type: "string", description: "The request in plain language." } },
    required: ["request"],
  };
}

export class Runner {
  constructor({ desk, links, settings, ledger, consent, emit, localActions, profile, fetchProfile }) {
    this.desk = desk;
    this.links = links || {};
    this.settings = settings;
    this.ledger = ledger;
    this.consent = consent;              // async ({card, plan, purpose}) -> {allow, allowOptional, session}
    this.emit = emit || (() => {});
    this.localActions = localActions || {};   // name -> {description, parameters, effect, handler}
    this.profile = profile || {};
    this.fetchProfile = fetchProfile || (() => this.profile);
    this.bridges = new Map();            // origin -> PeerBridge
    this.catalogs = new Map();           // origin -> action catalog
    this.depthLimit = 2;
  }

  destroy() {
    for (const bridge of this.bridges.values()) bridge.destroy();
    this.bridges.clear();
  }

  bridgeFor(base, container) {
    const key = base.replace(/\/$/, "");
    let bridge = this.bridges.get(key);
    if (!bridge) {
      bridge = new PeerBridge(base, {
        container,
        onStatus: s => this.emit({ type: "bridge", ...s }),
      });
      this.bridges.set(key, bridge);
    } else if (container) {
      bridge.mount(container);
    }
    return bridge;
  }

  async catalogFor(bridge) {
    const key = bridge.base.replace(/\/$/, "");
    if (this.catalogs.has(key)) return this.catalogs.get(key);
    await bridge.ensure();
    const catalog = bridge.catalog || {};
    this.catalogs.set(key, catalog);
    return catalog;
  }

  /* ---------------------------------------------------------------- desk ---- */

  async ask(text, session, { container } = {}) {
    const started = Date.now();
    const request = String(text || "").trim();
    if (!request) throw new PactError("empty", "Type a request first.");

    this.emit({ type: "user", text: request });

    const plan = this.planPeers(request);
    if (!plan.length) {
      return {
        answer: "I could not match that to a published desk. Pact Desk can reach Northgate Pharmacy (refill status and refill requests) and Harborline Courier (delivery quotes and bookings).",
        trace: [],
      };
    }

    if (this.settings.mode === "byok") {
      return this.askWithModel({ request, plan, session, container, started });
    }
    return this.askWithDemoPlanner({ request, plan, session, container, started });
  }

  /** Which published desks does this request plausibly need? */
  planPeers(request) {
    const scored = Object.entries(this.links)
      .filter(([, binding]) => binding && binding.url)
      .map(([ref, binding]) => ({
        ref,
        url: binding.url,
        label: binding.label || ref,
        description: binding.description || "",
        score: scoreText(request, `${binding.label || ref} ${binding.description || ""} ${(binding.keywords || []).join(" ")}`),
      }))
      .sort((a, b) => b.score - a.score);

    if (!scored.length) return [];
    const top = scored[0];
    if (top.score <= 0) {
      // Nothing matched a description: still try the first desk rather than fail silently.
      return [top];
    }
    const chosen = [top];
    const second = scored[1];
    if (second && second.score >= top.score * 0.55) chosen.push(second);
    return chosen;
  }

  async askWithDemoPlanner({ request, plan, session, container, started }) {
    const trace = [];
    const blocks = [];
    this.emit({ type: "plan", steps: plan.map(p => ({ label: p.label, purpose: p.ref })), mode: "demo" });

    for (const step of plan) {
      try {
        const peer = await this.preparePeer(step, { request, session, container });
        if (!peer) continue;
        trace.push(peer.trace);
        blocks.push({
          label: peer.trace.label, origin: peer.trace.origin, verdict: peer.trace.verdict,
          text: peer.answer, sentFields: peer.trace.sentFields, withheld: peer.trace.withheld,
        });
      } catch (error) {
        const message = error instanceof PactError ? error.message : String(error?.message || error);
        this.emit({ type: "error", label: step.label, message: `${step.label}: ${message}` });
      }
    }
    if (!blocks.length) {
      return { answer: "Nothing was sent: you did not approve a call.", blocks, trace };
    }
    const closing = this.shareSummary(trace);
    return {
      answer: [blocks.map(b => b.text).join("\n\n"), closing].filter(Boolean).join("\n\n"),
      blocks, closing, trace, elapsed: Date.now() - started,
    };
  }

  shareSummary(trace) {
    const lines = trace
      .filter(t => t.sentFields)
      .map(t => {
        const sent = t.sentFields.length ? t.sentFields.join(", ") : "nothing";
        const held = t.withheld?.length ? t.withheld.slice(0, 4).map(w => w.label).join(", ") : "";
        return `To ${t.label}: ${sent}.${held ? ` Not sent: ${held}.` : ""}`;
      });
    return lines.length ? lines.join("\n") : "";
  }

  async askWithModel({ request, plan, session, container, started }) {
    const front = this.desk.network.agents.get(this.desk.network.frontMan);
    const result = await this.runAgentModel({
      site: this.desk,
      agent: front,
      request,
      purpose: request,
      fields: {},
      ctx: { session, request, container, depth: 0, plan },
      transcript: [{ role: "user", content: request }],
    });
    return { answer: result.content || "(the desk returned nothing)", trace: result.trace, elapsed: Date.now() - started };
  }

  /* --------------------------------------------------------------- peers ---- */

  async preparePeer(step, { request, session, container }) {
    const binding = this.links[step.ref];
    const resolved = new URL(step.url, this.desk.base);
    const networkName = resolved.pathname.split("/").filter(Boolean).pop();
    const base = resolved.href.replace(/[^/]+\/?$/, "");

    this.emit({ type: "step", label: step.label, message: `Reading ${step.label}'s published declaration`, origin: resolved.origin });

    if (!peerOriginAllowed(this.desk.manifest, base, this.desk.origin)) {
      throw new PactError("peer_not_allowed",
        `${resolved.origin} is not in this desk's allowed_peers, so the call was refused before anything was sent.`);
    }

    const card = await inspectSite(base, networkName, { links: this.links });
    this.emit({ type: "trust", card, label: step.label });

    if (card.integrity.state === "mismatch" || card.pin.state === "changed") {
      throw new PactError("untrusted",
        `${step.label} published a network that is not the one signed for it. Pact refused the call before anything was sent.`);
    }

    const purpose = binding.purpose || `Ask ${step.label} about: ${request}`;
    const plan = planDisclosure({ profile: this.fetchProfile(), policy: card.policy, request });

    // A grant belongs to one destination network, not to a whole origin: two
    // desks on the same host are two different parties (spec 5).
    const grantKey = `${card.base}#${card.networkName}`;

    if (!plan.canProceed) {
      const missing = plan.missing.map(m => m.label).join(", ");
      this.emit({ type: "error", message: `${step.label} needs ${missing}, which your details do not have.` });
      return null;
    }

    const grant = session.grants.get(grantKey);
    let allow = false;
    let allowOptional = [];
    if (grant) {
      allow = true;
      allowOptional = grant.optional || [];
      this.emit({ type: "consent", decision: "session", origin: card.origin, label: step.label });
    } else {
      const decision = await this.consent({ card, plan, purpose, label: step.label });
      this.emit({ type: "consent", decision: decision.allow ? "granted" : "declined", origin: card.origin, label: step.label });
      if (!decision.allow) {
        await this.ledger.add({
          kind: "declined", origin: card.origin, network: networkName, label: step.label,
          purpose, sent: { fields: [], text: "" },
        });
        return null;
      }
      allow = true;
      allowOptional = decision.allowOptional || [];
      if (decision.session) session.grants.set(grantKey, { optional: allowOptional, at: new Date().toISOString() });
    }
    if (!allow) return null;

    const approved = planDisclosure({
      profile: this.fetchProfile(), policy: card.policy, request, allowOptional,
    });

    await this.ledger.add({
      kind: "consent", origin: card.origin, network: networkName, label: step.label, purpose,
      trust: card.verdict, sent: { fields: Object.keys(approved.fields), text: approved.scrubbedText },
      withheld: approved.withheld.map(w => w.label), removed: approved.removed,
    });

    const calls = session.calls.get(grantKey) || 0;
    const budget = Math.min(Number(card.budget?.max_calls_per_session || 6), 8);
    if (calls >= budget) {
      throw new PactError("budget", `${step.label} allows ${budget} calls in one visit. This session has used them.`);
    }
    session.calls.set(grantKey, calls + 1);

    const bridge = this.bridgeFor(base, container);
    const catalog = await this.catalogFor(bridge);

    const answer = await this.runPeerNetwork({
      card, bridge, catalog, purpose, text: approved.scrubbedText, fields: approved.fields,
      ctx: { session, request, container, depth: 1 },
    });

    await this.ledger.add({
      kind: "call", origin: card.origin, network: networkName, label: step.label,
      sent: { fields: Object.keys(approved.fields), text: approved.scrubbedText },
      answer: String(answer).slice(0, 400),
    });

    return {
      answer,
      trace: {
        label: step.label, origin: card.origin, verdict: card.verdict,
        sentFields: Object.keys(approved.fields).map(f => FIELD_LABEL[f] || f),
        withheld: approved.withheld,
      },
    };
  }

  /** The peer's own network, run in this browser (spec 3.2 local execution). */
  async runPeerNetwork({ card, bridge, catalog, purpose, text, fields, ctx }) {
    const loaded = card.loaded;
    const front = loaded.network.agents.get(loaded.network.frontMan);
    const siteCtx = { session: ctx.session, container: ctx.container, depth: ctx.depth, bridge, catalog, purpose, fields };

    if (this.settings.mode === "byok") {
      const result = await this.runAgentModel({
        site: loaded, agent: front, request: text, purpose, fields,
        ctx: siteCtx, transcript: [{ role: "user", content: text || purpose }],
      });
      return result.content;
    }
    return this.runAgentDemo({ site: loaded, agent: front, request: (text && text.trim()) || purpose, fields, ctx: siteCtx });
  }

  /* --------------------------------------------------------- demo planner --- */

  async runAgentDemo({ site, agent, request, fields, ctx, depth = 0 }) {
    if (depth > this.depthLimit) throw new PactError("depth", "Too many agent hops.");

    const children = agent.tools
      .filter(ref => typeof ref === "string" && !ref.startsWith("action:") && !/^https?:/i.test(ref))
      .map(ref => ({ ref, agent: site.network.agents.get(ref) }))
      .filter(child => child.agent);

    if (children.length) {
      const best = children
        .map(child => ({ ...child, score: scoreText(request, `${child.ref} ${child.agent.function.description}`) }))
        .sort((a, b) => b.score - a.score)[0];
      this.emit({ type: "agent", site: site.origin, from: agent.name, to: best.agent.name });
      return this.runAgentDemo({ site, agent: best.agent, request, fields, ctx, depth: depth + 1 });
    }

    // No sub-agents: this agent does the work with its own capabilities.
    const actionRefs = agent.tools.filter(ref => typeof ref === "string" && ref.startsWith("action:"));
    if (actionRefs.length) {
      const options = [];
      for (const ref of actionRefs) {
        const name = ref.slice(7);
        const def = ctx.catalog?.[name] || this.localActions[name];
        const effect = def?.effect || "read";
        let score = scoreText(request, `${name.replace(/_/g, " ")} ${def?.description || ""}`);
        if (effect === "read" && READ_INTENT.test(request)) score += 0.35;
        if (effect === "irreversible" && WRITE_INTENT.test(request)) score += 0.35;
        if (effect === "irreversible" && !WRITE_INTENT.test(request)) score -= 0.5;
        // A capability you cannot fill in is not a candidate: fail closed, not open.
        const args = this.buildArgs(def?.parameters || {}, fields, request);
        const missing = (def?.parameters?.required || []).filter(key => args[key] === undefined);
        if (missing.length) score -= 1;
        options.push({ name, def, score, effect, args, missing });
      }
      options.sort((a, b) => b.score - a.score);
      const pick = options[0];
      if (!pick || !pick.def) throw new PactError("no_action", `${agent.name} has no action it can run here.`);
      if (pick.missing?.length) {
        throw new PactError("missing_fields", `${agent.name} needs ${pick.missing.join(", ")}, which this request did not include.`);
      }

      const args = pick.args;
      this.emit({ type: "action", site: site.origin, action: pick.name, args });

      const data = await this.dispatchAction({ site, action: pick.name, args, ctx });
      return data.summary || data.message || `${pick.name} completed.`;
    }

    throw new PactError("no_capability", `Agent "${agent.name}" has nothing it can call.`);
  }

  buildArgs(schema, fields, request) {
    const args = {};
    const props = schema.properties || {};
    for (const [key, spec] of Object.entries(props)) {
      if (fields[key] !== undefined) { args[key] = fields[key]; continue; }
      if (spec?.enum?.length) continue;
      if (key === "handoff_window" || spec?.format === "window") {
        const window = this.readWindow(request);
        if (window) args[key] = window;
      }
    }
    return args;
  }

  readWindow(request) {
    const text = String(request || "");
    const range = text.match(/(\d{1,2}[:.]\d{2})\s*[–—-]\s*(\d{1,2}[:.]\d{2})/);
    if (!range) return null;
    const day = /tomorrow/i.test(text) ? "Tomorrow" : "Today";
    return `${day} ${range[1].replace(".", ":")}–${range[2].replace(".", ":")}`;
  }

  async dispatchAction({ site, action, args, ctx }) {
    const isDesk = site.base === this.desk.base;
    if (isDesk) {
      const local = this.localActions[action];
      if (!local) throw new PactError("no_action", `This desk has no action "${action}".`);
      return local.handler(args, { profile: this.fetchProfile() });
    }
    const bridge = ctx.bridge || this.bridgeFor(site.base, ctx.container);
    const def = (ctx.catalog || {})[action];
    const data = await bridge.call(action, args, { confirm: def?.effect === "irreversible" });
    this.emit({ type: "action-result", site: site.origin, action, data });
    return data;
  }

  /* -------------------------------------------------------- model planner --- */

  async runAgentModel({ site, agent, request, purpose, fields, ctx, transcript }) {
    const trace = [];
    const router = this.settings;
    const toolSpecs = [];
    const toolMap = new Map();

    for (const ref of agent.tools) {
      if (typeof ref === "string" && site.network.agents.has(ref)) {
        const child = site.network.agents.get(ref);
        toolSpecs.push({ type: "function", function: { name: child.name, description: child.function.description, parameters: schemaOf(child) } });
        toolMap.set(child.name, { kind: "agent", ref: child });
      } else if (typeof ref === "string" && ref.startsWith("action:")) {
        const name = ref.slice(7);
        const def = ctx.catalog?.[name] || this.localActions[name];
        if (!def) continue;
        toolSpecs.push({ type: "function", function: { name, description: def.description, parameters: def.parameters || { type: "object", properties: {} } } });
        toolMap.set(name, { kind: "action", name });
      } else if (typeof ref === "string") {
        const binding = this.links[ref];
        if (!binding) continue;
        toolSpecs.push({
          type: "function",
          function: {
            name: ref,
            description: binding.description || `Ask ${binding.label || ref}.`,
            parameters: {
              type: "object",
              properties: {
                purpose: { type: "string", description: "Why you need this desk, in one sentence." },
                request: { type: "string", description: "What to ask it, in plain language." },
              },
              required: ["purpose"],
            },
          },
        });
        toolMap.set(ref, { kind: "peer", ref });
      }
    }

    const context = {
      purpose,
      you_are: agent.name,
      network: site.network.name,
      ...(Object.keys(fields).length ? { approved_fields: fields } : {}),
    };

    const messages = [
      {
        role: "system",
        content: `${agent.instructions}\n\nContext, as JSON: ${JSON.stringify(context)}\n` +
          `Approved values are the only personal data you may use; never repeat a value that is not in approved_fields.`,
      },
      ...transcript,
    ];

    for (let step = 0; step < site.network.steps; step += 1) {
      const message = await chat({
        baseUrl: router.baseUrl, apiKey: router.apiKey, model: router.model,
        messages, tools: toolSpecs,
      });
      const calls = message.tool_calls || [];
      if (!calls.length) return { content: (message.content || "").trim(), trace };

      messages.push({ role: "assistant", content: message.content || "", tool_calls: calls });
      for (const call of calls) {
        const target = toolMap.get(call.function?.name);
        let args = {};
        try { args = JSON.parse(call.function?.arguments || "{}"); } catch { args = {}; }
        let result;
        try {
          if (!target) throw new PactError("unknown_tool", `No such capability: ${call.function?.name}`);
          if (target.kind === "agent") {
            const sub = await this.runAgentModel({
              site, agent: target.ref, request, purpose, fields, ctx,
              transcript: [{ role: "user", content: args.request || request }],
            });
            result = { answer: sub.content };
          } else if (target.kind === "action") {
            if (site.base !== this.desk.base && !ctx.bridge) {
              throw new PactError("no_bridge", "No bridge to this site.");
            }
            result = await this.dispatchAction({ site, action: target.name, args, ctx });
          } else {
            result = await this.callPeerFromModel(target.ref, args, ctx);
          }
        } catch (error) {
          result = { error: error instanceof PactError ? error.message : String(error) };
          this.emit({ type: "error", message: result.error });
        }
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result).slice(0, 6000) });
        trace.push({ tool: call.function?.name, args, result });
      }
    }
    throw new PactError("steps", `The network reached its ${site.network.steps}-step limit without an answer.`);
  }

  async callPeerFromModel(ref, args, ctx) {
    const step = { ref, url: this.links[ref]?.url, label: this.links[ref]?.label || ref };
    const peer = await this.preparePeer(step, { request: args.request || args.purpose || ctx.request, session: ctx.session, container: ctx.container });
    return peer ? { answer: peer.answer, shared: peer.trace.sentFields } : { declined: true };
  }
}

export { NEVER_AUTO, SENSITIVITY, planDisclosure, policyDigestOf, signatureMessage, escapeHtml, canonical, joinUrl };
