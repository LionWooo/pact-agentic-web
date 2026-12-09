/* Loading and validating agent sites: manifest -> published network definition.
 * Spec 2.1 (network content), 3.2 (peer resolution), 3.3 (public files). */

import { PactError, joinUrl, sha256Hex } from "./core.js";

export async function fetchBytes(url) {
  let response;
  try {
    response = await fetch(url, { cache: "no-store", mode: "cors" });
  } catch (cause) {
    throw new PactError("unreachable", `Could not reach ${url}. The site may be offline, or it may not allow this origin.`, cause);
  }
  if (!response.ok) {
    throw new PactError("http_" + response.status, `${url} answered HTTP ${response.status}.`, { status: response.status });
  }
  return new Uint8Array(await response.arrayBuffer());
}

export async function fetchJsonBytes(url) {
  const bytes = await fetchBytes(url);
  const text = new TextDecoder().decode(bytes);
  try {
    return { json: JSON.parse(text), bytes, hash: await sha256Hex(bytes) };
  } catch (error) {
    throw new PactError("bad_json", `${url} is not valid JSON.`, error);
  }
}

/** Read `agent-manifest.json` from a site base. */
export async function fetchManifest(base) {
  const url = joinUrl(base, "agent-manifest.json");
  const { json, bytes, hash } = await fetchJsonBytes(url);
  if (!json || typeof json !== "object") throw new PactError("bad_manifest", `${url} is not an object.`);
  if (!Array.isArray(json.networks) || json.networks.length === 0) {
    throw new PactError("bad_manifest", `${url} lists no networks.`);
  }
  return { manifest: json, url, bytes, hash };
}

/** Resolve the exact network by name, as the spec requires: no fuzzy match. */
export function pickNetwork(manifest, name) {
  const entry = manifest.networks.find(n => n.name === name);
  if (!entry) {
    const known = manifest.networks.map(n => n.name).join(", ");
    throw new PactError("unknown_network", `This site publishes no network named "${name}". It publishes: ${known}.`);
  }
  if (!entry.front_man) throw new PactError("bad_manifest", `Network "${name}" has no front_man.`);
  if (!entry.hocon) throw new PactError("bad_manifest", `Network "${name}" has no hocon location.`);
  return entry;
}

/** Validate the published network before any model or tool call (spec 3.1). */
export function validateNetwork(def, { networkName, frontMan, links = {}, allowPeers = [] } = {}) {
  if (!def || typeof def !== "object") throw new PactError("bad_network", "The network definition is not an object.");
  if (!Array.isArray(def.tools) || def.tools.length === 0) throw new PactError("bad_network", "The network has no agents.");

  const names = new Set();
  const agents = new Map();
  for (const agent of def.tools) {
    if (!agent || typeof agent.name !== "string" || !agent.name) throw new PactError("bad_network", "An agent has no name.");
    if (names.has(agent.name)) throw new PactError("duplicate_agent", `Two agents are both named "${agent.name}".`);
    if (!agent.function || typeof agent.function.description !== "string") {
      throw new PactError("bad_agent", `Agent "${agent.name}" has no function.description, so no caller can decide when to use it.`);
    }
    if (!Array.isArray(agent.tools)) throw new PactError("bad_agent", `Agent "${agent.name}" has no tools list.`);
    names.add(agent.name);
    agents.set(agent.name, agent);
  }

  if (!names.has(frontMan)) throw new PactError("bad_front_man", `front_man "${frontMan}" is not one of the network's agents.`);

  for (const agent of def.tools) {
    for (const ref of agent.tools) {
      if (typeof ref === "string") {
        if (ref.startsWith("action:")) {
          const action = ref.slice(7);
          if (!action) throw new PactError("bad_reference", `Agent "${agent.name}" has an empty action reference.`);
        } else if (/^https?:\/\//i.test(ref)) {
          // An absolute peer-network URL is validated at call time, with consent.
        } else if (names.has(ref)) {
          // local agent
        } else if (links[ref]) {
          // symbolic peer binding, resolved through links.json
        } else {
          throw new PactError("bad_reference", `Agent "${agent.name}" calls "${ref}", which is neither an agent in this network nor a published link.`);
        }
      } else if (ref && typeof ref === "object" && typeof ref.url === "string") {
        // MCP descriptor: { url, tools: [...] } — declared, reached only with consent.
      } else {
        throw new PactError("bad_reference", `Agent "${agent.name}" has an unsupported tool entry.`);
      }
    }
  }

  const steps = Number(def.max_steps ?? 8);
  if (!Number.isFinite(steps) || steps < 1 || steps > 24) {
    throw new PactError("bad_limits", `max_steps must be between 1 and 24 (got ${def.max_steps}).`);
  }
  return { agents, frontMan, steps, networkName };
}

/** Full load: manifest, exact network, hash and validation. */
export async function loadNetwork(base, networkName, { links = {}, allowPeers = null } = {}) {
  const { manifest, bytes: manifestBytes, hash: manifestHash, url: manifestUrl } = await fetchManifest(base);
  const entry = pickNetwork(manifest, networkName);
  const defUrl = joinUrl(base, entry.hocon);
  const { json: def, bytes, hash } = await fetchJsonBytes(defUrl);
  const { agents, steps, frontMan } = validateNetwork(def, { networkName, frontMan: entry.front_man, links });

  if (Array.isArray(allowPeers) && allowPeers.length) {
    const origin = new URL(base).origin;
    const mode = manifest.peer_policy?.mode || "closed";
    const listed = allowPeers.map(o => (o === "self" ? origin : o));
    if (mode !== "open" && !listed.includes(origin)) {
      throw new PactError("peer_not_allowed", `${origin} is not in this site's allowed_peers, so it cannot be called.`);
    }
  }

  return {
    base, origin: new URL(base).origin, manifest, manifestUrl, manifestHash,
    network: { name: entry.name, entry, def, defUrl, bytes, hash, agents, steps, frontMan },
  };
}

export function peerOriginAllowed(manifest, peerUrl, callerOrigin) {
  const mode = manifest?.peer_policy?.mode || "closed";
  if (mode === "open") return true;
  const peer = new URL(peerUrl).origin;
  const denied = (manifest?.peer_policy?.deny_origins || []).map(o => (o === "self" ? callerOrigin : o));
  if (denied.includes(peer)) return false;
  const listed = (manifest?.allowed_peers || []).map(o => (o === "self" ? callerOrigin : o));
  return listed.includes(peer);
}
