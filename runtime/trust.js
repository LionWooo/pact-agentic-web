/* Trust cards: is this the site it says it is, and is this the network it signed?
 *
 * A publisher signs  pact/v0.1 \n network name \n sha256(network file) \n sha256(policy).
 * The desk checks the hash against the file it just downloaded, verifies the
 * signature with the published key, and remembers the key it saw last time. */

import { PactError, b64ToBytes, bytesOf, canonical, sha256Hex } from "./core.js";
import { assertPolicyShape } from "./policy.js";
import { loadNetwork } from "./network.js";

const PIN_KEY = "pact.pins.v1";

function readPins() {
  try { return JSON.parse(localStorage.getItem(PIN_KEY) || "{}"); } catch { return {}; }
}

function writePins(pins) {
  localStorage.setItem(PIN_KEY, JSON.stringify(pins));
}

export function signatureMessage({ networkName, networkSha256, policyDigest }) {
  return `pact/v0.1\n${networkName}\n${networkSha256}\n${policyDigest}`;
}

export async function policyDigestOf(policy) {
  return sha256Hex(canonical(policy));
}

async function verifySignature({ signature, message }) {
  if (!signature || !signature.key || !signature.value) {
    return { ok: false, state: "unsigned", reason: "This site publishes no signature." };
  }
  try {
    const key = await crypto.subtle.importKey(
      "spki",
      b64ToBytes(signature.key),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      b64ToBytes(signature.value),
      bytesOf(message),
    );
    return ok
      ? { ok: true, state: "verified", reason: "Signed by the publisher key in the manifest." }
      : { ok: false, state: "mismatch", reason: "The signature does not match this network and policy." };
  } catch (error) {
    return { ok: false, state: "error", reason: "The published key could not be read: " + error.message };
  }
}

/**
 * Load a peer site and produce its trust card.
 * `expect` is the network name the caller wants; it must match exactly.
 */
export async function inspectSite(base, networkName, { links = {}, remember = true } = {}) {
  let loaded;
  try {
    loaded = await loadNetwork(base, networkName, { links });
  } catch (error) {
    if (error instanceof PactError) throw error;
    throw new PactError("load_failed", `Could not load ${base}${networkName}.`, error);
  }

  const pact = loaded.manifest.pact || {};
  assertPolicyShape(pact.policy);
  const policyDigest = await policyDigestOf(pact.policy);
  const expected = pact.integrity?.value || "";
  const integrityOk = expected !== "" && expected.toLowerCase() === loaded.network.hash;

  const message = signatureMessage({
    networkName: loaded.network.name,
    networkSha256: loaded.network.hash,
    policyDigest,
  });
  const signature = await verifySignature({ signature: pact.signature, message });

  const keyFingerprint = pact.signature?.key
    ? (await sha256Hex(b64ToBytes(pact.signature.key))).slice(0, 24)
    : null;

  const pins = readPins();
  const pinKey = `${loaded.origin}/${loaded.network.name}`;
  const previous = pins[pinKey];
  let pin = { state: "new" };
  if (previous && previous.keyFingerprint) {
    pin = previous.keyFingerprint === keyFingerprint && previous.policyDigest === policyDigest
      ? { state: "same", firstSeen: previous.at }
      : { state: "changed", previous: previous.keyFingerprint, at: previous.at };
  }
  if (remember && signature.ok) {
    pins[pinKey] = { keyFingerprint, policyDigest, at: previous?.at || new Date().toISOString() };
    writePins(pins);
  }

  const card = {
    origin: loaded.origin,
    base: loaded.base,
    publisher: pact.publisher || { name: new URL(loaded.base).host },
    networkName: loaded.network.name,
    description: loaded.network.entry.description || "",
    frontMan: loaded.network.entry.front_man,
    agents: [...loaded.network.agents.keys()],
    actions: loaded.manifest.actions?.agentTools || [],
    policy: pact.policy,
    policyDigest,
    integrity: {
      ok: integrityOk,
      state: integrityOk ? "verified" : expected ? "mismatch" : "unsigned",
      expected,
      actual: loaded.network.hash,
    },
    signature,
    pin,
    keyFingerprint,
    budget: pact.policy.budget || { max_calls_per_session: 6, max_steps: 6 },
    version: pact.version || null,
    fetchedAt: new Date().toISOString(),
    loaded,
  };
  card.verdict = integrityOk && signature.ok && pin.state !== "changed"
    ? "trusted"
    : integrityOk && signature.state === "unsigned" ? "unsigned"
      : "unverified";
  return card;
}

export function forgetPins() {
  localStorage.removeItem(PIN_KEY);
}
