/* The desk's own capabilities, offered to its agent as site actions.
 * preview_disclosure is the policy engine itself: no call, no side effect. */

import { planDisclosure, NEVER_AUTO, FIELD_LABEL } from "./runtime/policy.js";

export const ACTIONS = {
  preview_disclosure: {
    effect: "read",
    description: "Explain what this desk would send to a destination that accepts these fields and refuses those, before anything is sent.",
    parameters: {
      type: "object",
      properties: {
        accepts: {
          type: "array",
          description: "The fields the destination declares it accepts.",
          items: {
            type: "object",
            properties: {
              field: { type: "string" },
              required: { type: "boolean" },
              sensitivity: { type: "string" },
            },
            required: ["field"],
          },
        },
        refuses: { type: "array", items: { type: "string" }, description: "The fields the destination declares it refuses." },
      },
      required: ["accepts"],
    },
    handler({ accepts, refuses }, { profile }) {
      const policy = {
        accepts: (accepts || []).map(a => (typeof a === "string" ? { field: a, required: true } : a)),
        refuses: refuses || [],
        request_text: "scrub",
      };
      const plan = planDisclosure({ profile, policy, request: "" });
      return {
        will_send: plan.rows.filter(r => r.included).map(r => ({ field: r.field, label: r.label })),
        optional: plan.rows.filter(r => r.optional && r.available).map(r => ({ field: r.field, label: r.label })),
        withheld: plan.withheld.map(w => ({ field: w.field, label: w.label, reason: w.reason })),
        never_shared_automatically: [...NEVER_AUTO].map(f => FIELD_LABEL[f] || f),
        missing: plan.missing.map(m => m.label),
      };
    },
  },
};
