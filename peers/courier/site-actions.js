/* Harborline Courier — the courier's own operations, offered as Pact actions.
 * Demo records: no real address, no real parcel, no money moves.
 */

export class ActionError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const SLOTS = [
  { id: "today-18-20", label: "Today 18:00–20:00", fee: "$5.50" },
  { id: "tomorrow-08-10", label: "Tomorrow 08:00–10:00", fee: "$4.50" },
];

function asAddress(v) {
  const s = String(v ?? "").trim();
  if (s.length < 6) throw new ActionError("bad_address", "A delivery address looks like '18 Lantern Row'.");
  return s;
}

function asName(v) {
  const s = String(v ?? "").trim();
  if (!s) throw new ActionError("bad_name", "A delivery needs the name of the person receiving it.");
  return s;
}

function asPhone(v) {
  const s = String(v ?? "").trim();
  if (!/^\+?[\d\s()-]{7,}$/.test(s)) throw new ActionError("bad_phone", "A delivery needs a phone number the driver can call.");
  return s;
}

function asWindow(v) {
  const s = String(v ?? "").trim();
  const hit = SLOTS.find(slot => slot.label.toLowerCase() === s.toLowerCase() || slot.id === s);
  if (!hit) throw new ActionError("bad_window", `We deliver in these windows: ${SLOTS.map(s => s.label).join(", ")}.`);
  return hit;
}

export const ACTIONS = {
  quote_delivery: {
    effect: "read",
    description: "Quote a same-day delivery to an address: fee and the windows still open today and tomorrow.",
    parameters: {
      type: "object",
      properties: {
        address: { type: "string", description: "Where the parcel goes." },
        handoff_window: { type: "string", description: "A window the visitor chose, if they already chose one." },
      },
      required: ["address"],
    },
    handler({ address, handoff_window }) {
      const where = asAddress(address);
      const chosen = handoff_window ? asWindow(handoff_window) : null;
      return {
        address_checked: where,
        base_fee: "$4.50",
        chosen_window: chosen ? chosen.label : null,
        total: chosen ? chosen.fee : "$4.50 – $5.50",
        windows: SLOTS.map(s => ({ label: s.label, fee: s.fee })),
        note: "Pick a window and the courier will collect from Northgate Pharmacy.",
        summary: chosen
          ? `The ${chosen.label} window to ${where} costs ${chosen.fee}, collected from the pharmacy and delivered in that window.`
          : `A delivery to ${where} costs ${SLOTS[0].fee} in the ${SLOTS[0].label} window, or ${SLOTS[1].fee} in the ${SLOTS[1].label} window. Pick one and a courier will collect from the pharmacy.`,
      };
    },
  },

  book_pickup: {
    effect: "irreversible",
    description: "Book a courier to collect a parcel and deliver it in a chosen window. Cannot be undone from the browser.",
    parameters: {
      type: "object",
      properties: {
        full_name: { type: "string", description: "Who receives the parcel." },
        address: { type: "string" },
        phone: { type: "string" },
        handoff_window: { type: "string" },
      },
      required: ["full_name", "address", "phone", "handoff_window"],
    },
    confirm: ({ handoff_window, address }) => `Send a courier to ${address} in the ${handoff_window} window?`,
    handler({ full_name, address, phone, handoff_window }) {
      const name = asName(full_name);
      const where = asAddress(address);
      const tel = asPhone(phone);
      const slot = asWindow(handoff_window);
      const id = "HR-" + Math.floor(10000 + Math.random() * 89999);
      return {
        status: "booked",
        tracking: id,
        window: slot.label,
        fee: slot.fee,
        message: `Courier ${id} will collect from Northgate Pharmacy and deliver to ${where} between ${slot.label.replace(/^(Today|Tomorrow) /, "")} ${slot.label.split(" ")[0].toLowerCase()}. The driver will call ${tel.slice(-4).padStart(tel.length, "•")} before arriving.`,
        recipient: name,
        booked_at: new Date().toISOString(),
      };
    },
  },

  get_coverage: {
    effect: "read",
    description: "Whether Harborline delivers to a street in Marrow Point, and until what hour.",
    parameters: { type: "object", properties: { street: { type: "string" } }, required: ["street"] },
    handler({ street }) {
      return {
        street: String(street || "").trim(),
        covered: /row|lane|quay|street|road|hill/i.test(String(street || "")),
        last_dispatch: "20:00",
      };
    },
  },
};

/* Fields the bridge accepts. Health data is not on the list, on purpose. */
export const DECLARED_FIELDS = ["full_name", "address", "phone", "handoff_window"];

export function validateArgs(schema, args) {
  const errors = [];
  const props = schema.properties || {};
  for (const key of Object.keys(args || {})) {
    if (!(key in props)) errors.push(`unexpected argument "${key}"`);
  }
  for (const key of schema.required || []) {
    if (args?.[key] === undefined || args[key] === "") errors.push(`missing "${key}"`);
  }
  for (const [key, spec] of Object.entries(props)) {
    if (args?.[key] === undefined) continue;
    if (spec.type === "string" && typeof args[key] !== "string") errors.push(`"${key}" must be text`);
  }
  return errors;
}
