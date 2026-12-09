/* Northgate Pharmacy — the site's own operations, offered as Pact actions.
 *
 * These run only on this origin. Values come from the record on file here and
 * from nothing else. Demo records: no real patient, no real pharmacy.
 */

export class ActionError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

const PRESCRIPTIONS = {
  "RX-88213": {
    member: "NG-4471-22",
    status: "ready",
    ready_at: "2026-12-09T15:10:00-08:00",
    ready_until: "Fri 11 Dec, 18:00",
    shelf: "B-3",
    pickup_note: "Bring the pickup code from your phone, or your ID.",
  },
  "RX-77120": {
    member: "NG-2201-07",
    status: "in_progress",
    ready_at: "2026-12-10T11:00:00-08:00",
    ready_until: "Thu 10 Dec, 11:00",
    shelf: null,
    pickup_note: "Still being prepared. Call before coming in.",
  },
};

const HOURS = {
  monday_friday: "08:30 – 19:00",
  saturday: "09:00 – 13:00",
  sunday: "Closed",
  phone: "+1 555 0110",
  address: "4 Northgate Lane, Marrow Point",
};

function asMemberId(v) {
  const s = String(v ?? "").trim().toUpperCase();
  if (!/^NG-\d{4}-\d{2}$/.test(s)) throw new ActionError("bad_member_id", "A member number looks like NG-0000-00.");
  return s;
}

function asPrescriptionId(v) {
  const s = String(v ?? "").trim().toUpperCase();
  if (!/^RX-\d{5}$/.test(s)) throw new ActionError("bad_prescription_id", "A prescription number looks like RX-00000.");
  return s;
}

export const ACTIONS = {
  check_refill: {
    effect: "read",
    description: "Return the status of a prescription already on file: ready, being prepared, or collected.",
    parameters: {
      type: "object",
      properties: {
        member_id: { type: "string", description: "The member number on the account." },
        prescription_id: { type: "string", description: "The prescription number." },
      },
      required: ["member_id", "prescription_id"],
    },
    handler({ member_id, prescription_id }) {
      const member = asMemberId(member_id);
      const rx = asPrescriptionId(prescription_id);
      const record = PRESCRIPTIONS[rx];
      // A wrong member number gets the same answer as an unknown prescription:
      // this desk does not confirm what exists for somebody else.
      if (!record || record.member !== member) {
        return {
          status: "not_found",
          message: "No prescription matches that member and prescription number.",
          checked_at: new Date().toISOString(),
          summary: "No prescription matches that member number and prescription number. This desk does not confirm what exists for anybody else.",
        };
      }
      const when = record.status === "ready" ? `It is held until ${record.ready_until}.` : `It should be ready at ${record.ready_until}.`;
      return {
        status: record.status,
        ready_until: record.ready_until,
        ready_at: record.ready_at,
        shelf: record.shelf,
        pickup_note: record.pickup_note,
        checked_at: new Date().toISOString(),
        summary: record.status === "ready"
          ? `Prescription ${rx} is ready and on the shelf at ${record.shelf}. ${when} ${record.pickup_note}`
          : `Prescription ${rx} is still being prepared. ${when} ${record.pickup_note}`,
      };
    },
  },

  request_refill: {
    effect: "irreversible",
    description: "Place a refill request for a prescription on file. Cannot be undone from the browser.",
    parameters: {
      type: "object",
      properties: {
        member_id: { type: "string" },
        prescription_id: { type: "string" },
        note: { type: "string", description: "Anything the pharmacist should know." },
      },
      required: ["member_id", "prescription_id"],
    },
    confirm: ({ prescription_id }) => `Place a refill request for ${prescription_id} at Northgate Pharmacy?`,
    handler({ member_id, prescription_id, note }) {
      const member = asMemberId(member_id);
      const rx = asPrescriptionId(prescription_id);
      const record = PRESCRIPTIONS[rx];
      if (!record || record.member !== member) throw new ActionError("not_found", "No prescription matches those numbers.");
      const id = "RF-" + Math.floor(1000 + Math.random() * 9000);
      return {
        status: "queued",
        request_id: id,
        message: `Refill request ${id} is with the pharmacist. It is usually ready the next working day by 11:00.`,
        note_used: Boolean(note),
        placed_at: new Date().toISOString(),
      };
    },
  },

  get_hours: {
    effect: "read",
    description: "Return opening hours, phone number and address.",
    parameters: { type: "object", properties: {} },
    handler() {
      return {
        ...HOURS,
        summary: `We are open Monday to Friday ${HOURS.monday_friday}, Saturday ${HOURS.saturday}, and closed on Sunday. Telephone ${HOURS.phone}.`,
      };
    },
  },
};

/* Args the bridge will accept. A field that is not declared here is refused,
 * even if a caller sends it: this desk does not take data it did not ask for. */
export const DECLARED_FIELDS = ["member_id", "prescription_id", "note"];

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
