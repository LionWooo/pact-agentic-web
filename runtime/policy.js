/* Disclosure policy: what leaves this browser, and what does not.
 *
 * Three inputs decide it — the visitor's approval, this desk's rules, and the
 * peer's own published declaration. The model never chooses fields. */

import { PactError } from "./core.js";

export const SENSITIVITY = {
  full_name: "identity",
  member_id: "identifier",
  prescription_id: "health",
  medication: "health-sensitive",
  address: "personal",
  phone: "personal",
  note: "personal",
  birthdate: "personal",
  handoff_window: "operational",
  pickup_code: "identifier",
};

/** Fields that are never auto-shared, whatever a peer says it accepts. */
export const NEVER_AUTO = new Set(["medication", "birthdate", "pickup_code"]);

export const FIELD_LABEL = {
  full_name: "Name",
  member_id: "Member number",
  prescription_id: "Prescription number",
  medication: "Medication",
  address: "Address",
  phone: "Phone",
  note: "Note",
  birthdate: "Date of birth",
  handoff_window: "Delivery window",
  pickup_code: "Pickup code",
};

export const DEFAULT_PROFILE = {
  full_name: "Avery Chen",
  member_id: "NG-4471-22",
  prescription_id: "RX-88213",
  medication: "Metformin 500 mg",
  address: "18 Lantern Row, Marrow Point",
  phone: "+1 555 0142",
  note: "",
  birthdate: "1979-04-02",
  pickup_code: "P-9921",
};

export function mask(field, value) {
  if (value === undefined || value === null || value === "") return "";
  const s = String(value);
  const sensitivity = SENSITIVITY[field];
  if (sensitivity === "operational") return s;
  if (s.length <= 4) return "•••";
  if (field === "full_name") return s;
  if (field === "address") return s.replace(/\b\d+\b/, "••");
  return "•••" + s.slice(-4);
}

/**
 * Work out the bundle for one destination.
 * - required fields the peer declares are pre-approved
 * - optional fields start off
 * - everything else in the profile is withheld with a stated reason
 */
export function planDisclosure({ profile, policy, request = "", extra = {}, allowOptional = [] }) {
  const accepts = policy?.accepts || [];
  const refuses = new Set(policy?.refuses || []);
  const fields = {};
  const rows = [];
  const missing = [];

  for (const entry of accepts) {
    const field = entry.field;
    const raw = extra[field] !== undefined ? extra[field] : profile[field];
    const value = typeof raw === "string" ? raw.trim() : raw;
    const required = Boolean(entry.required);
    const optional = !required;
    const autoBlocked = NEVER_AUTO.has(field);
    const included = !autoBlocked
      && (required || allowOptional.includes(field) || entry.sensitivity === "operational");
    const row = {
      field,
      label: entry.label || FIELD_LABEL[field] || field,
      why: entry.why || "",
      sensitivity: entry.sensitivity || SENSITIVITY[field] || "personal",
      value: value ?? "",
      required,
      optional,
      included,
      autoBlocked,
      available: value !== undefined && value !== "" && value !== null,
    };
    if (!row.available && required) missing.push({ field, label: row.label });
    if (row.available && row.included) fields[field] = value;
    rows.push(row);
  }

  const accepted = new Set(accepts.map(a => a.field));
  const withheld = [];
  for (const [field, value] of Object.entries(profile)) {
    if (value === undefined || value === "" || value === null) continue;
    if (accepted.has(field)) {
      const row = rows.find(r => r.field === field);
      if (row && !row.included) {
        withheld.push({
          field,
          label: FIELD_LABEL[field] || field,
          value,
          reason: row.autoBlocked ? "Pact never shares this automatically." : "You left this off.",
        });
      }
      continue;
    }
    withheld.push({
      field,
      label: FIELD_LABEL[field] || field,
      value,
      reason: refuses.has(field)
        ? "This desk declares it does not want it."
        : NEVER_AUTO.has(field)
          ? "Pact never shares this automatically."
          : "This desk does not ask for it.",
    });
  }

  const scrub = policy?.request_text === "scrub";
  const { text: scrubbedText, removed } = scrub || policy?.request_text === undefined
    ? scrubText(request, profile)
    : { text: request, removed: [] };

  return {
    fields, rows, withheld, missing, scrubbedText, removed,
    budget: policy?.budget || { max_calls_per_session: 6, max_steps: 6 },
    canProceed: missing.length === 0,
  };
}

/** Remove profile values the peer should not read, even inside a sentence. */
export function scrubText(text, profile) {
  let out = String(text ?? "");
  const removed = [];
  const candidates = Object.entries(profile || {})
    .filter(([field, value]) => value && typeof value === "string" && value.trim().length > 2)
    .filter(([field]) => ["health", "health-sensitive", "identifier", "personal"].includes(SENSITIVITY[field]))
    .sort((a, b) => b[1].length - a[1].length);

  for (const [field, value] of candidates) {
    const needle = value.trim();
    const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped, "gi");
    if (pattern.test(out)) {
      out = out.replace(pattern, `[${(FIELD_LABEL[field] || field).toLowerCase()} withheld]`);
      removed.push(FIELD_LABEL[field] || field);
    }
    // A bare number inside a longer identifier is worth catching too.
    if (field === "member_id" || field === "prescription_id") {
      const tail = needle.split("-").pop();
      if (tail && tail.length >= 3 && new RegExp(`\\b${tail}\\b`).test(out)) {
        out = out.replace(new RegExp(`\\b${tail}\\b`, "g"), `[${(FIELD_LABEL[field] || field).toLowerCase()} withheld]`);
        if (!removed.includes(FIELD_LABEL[field] || field)) removed.push(FIELD_LABEL[field] || field);
      }
    }
  }
  return { text: out.trim(), removed };
}

export function assertPolicyShape(policy) {
  if (!policy || typeof policy !== "object") throw new PactError("bad_policy", "The site publishes no disclosure policy.");
  if (!Array.isArray(policy.accepts)) throw new PactError("bad_policy", "policy.accepts must be a list.");
  for (const entry of policy.accepts) {
    if (!entry || typeof entry.field !== "string") throw new PactError("bad_policy", "A policy.accepts entry has no field.");
  }
  return true;
}
