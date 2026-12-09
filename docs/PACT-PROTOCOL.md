# Pact v0.1 — a profile for consent between agent sites

A small, additive profile on top of the [MVP specification for a worldwide agentic web](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md) (Profile 0.3). It does not change the spec; it fills three gaps the spec lists as open ground (§7): publisher terms and integrity, consent policy, and cost controls.

Everything here is data or browser behaviour. No server, no registry, no new transport.

---

## 1. The `pact` block in `agent-manifest.json`

A publisher MAY add one object to its manifest. A caller that finds none still works — it just has nothing to verify and nothing to compare its consent sheet against.

```json
"pact": {
  "version": "0.1",
  "publisher": { "name": "Northgate Pharmacy (demo)", "url": "./", "key_url": "./publisher-key.json" },
  "policy": {
    "purpose": "Answer the status of a prescription already on file, and take a refill request for it.",
    "retention": "Values stay in this page's memory for the visit. Nothing is stored.",
    "writes": "A refill request is placed only after you confirm it on this site.",
    "budget": { "max_calls_per_session": 6, "max_steps": 6 },
    "accepts": [
      { "field": "member_id", "label": "Member number", "why": "to match the account", "sensitivity": "identifier", "required": true },
      { "field": "prescription_id", "label": "Prescription number", "why": "to find the prescription", "sensitivity": "health", "required": true },
      { "field": "note", "label": "Note for the pharmacist", "why": "only if you write one", "sensitivity": "personal", "required": false }
    ],
    "refuses": ["medication", "diagnosis", "address", "phone", "full_name", "birthdate"],
    "request_text": "scrub"
  },
  "integrity": { "alg": "sha256", "value": "<hex sha-256 of the network file>" },
  "signature": { "alg": "ecdsa-p256-sha256", "key": "<base64 SPKI DER>", "value": "<base64 r‖s, 64 bytes>" }
}
```

### 1.1 `policy.accepts[*]`

| Key | Meaning |
| --- | --- |
| `field` | The name of a value, matching a key in the caller's profile. |
| `label` | How it is shown to a person on the consent sheet. |
| `why` | The reason this desk needs it. Shown verbatim. A desk that cannot say why should not ask. |
| `sensitivity` | `identity`, `identifier`, `health`, `health-sensitive`, `personal`, `operational`. |
| `required` | If true, the desk cannot do the job without it; the consent sheet pre-selects it (and the visitor may still refuse, which fails the call). |

### 1.2 `policy.refuses`

Fields the desk declares it does not want. If a caller sends one anyway, the desk's action bridge rejects the whole call with `policy_violation` rather than quietly dropping it. This is the peer-side half of data minimisation; the caller's policy is the other half.

### 1.3 `policy.request_text`

`"scrub"` asks the caller to remove the values of any `health`, `health-sensitive`, `identifier` or `personal` field from the request text before it is sent. The delegated text is ordinary input under the spec (> §5), so this is a *caller* courtesy, not a peer right: the caller reports which labels it removed.

### 1.4 `policy.budget`

Enforced by the caller, not the peer: `max_calls_per_session` per destination network, `max_steps` for the peer's own agent loop. A peer cannot raise the budget it is run under.

---

## 2. Integrity and publisher signature

```
policy_digest = sha256( canonical_json( manifest.pact.policy ) )
message       = "pact/v0.1\n" + network_name + "\n" + sha256(network_file_bytes) + "\n" + policy_digest
signature     = ECDSA-P256-SHA256( message )        // DER internally, r‖s (64 bytes) when published
```

`canonical_json` is JSON with keys sorted at every level and no whitespace. The key is a P-256 public key in SPKI DER, base64. Verification uses WebCrypto:

```js
const key = await crypto.subtle.importKey("spki", b64(key),
  { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, b64(signature), utf8(message));
```

Why this message: the network file is what the peers' instructions live in, and the policy is what the visitor consented to. A change to either must invalidate the signature. The manifest as a whole is not signed, so `publisher.name` or `allowed_peers` can change without notice — documented as a limit in the README.

### 2.1 Key pinning

The caller keeps, per `site base + network name`, the key fingerprint (`sha256(SPKI)`) and the policy digest it saw first. If either changes, the trust card shows *changed* and the call is refused until the visitor inspects the site again. This is `known_hosts` for agent sites.

### 2.2 Fail-closed rule

| Condition | Result |
| --- | --- |
| `integrity.state === “mismatch”` | `PactError("untrusted")` — nothing is sent |
| `pin.state === “changed”` | same |
| signature missing | call allowed, card marked *unsigned* (a static site may not sign; the visitor is told) |
| signature invalid | call allowed, card marked *unverified* and shown on the consent sheet |

The distinction is deliberate: a missing signature is a publisher's choice; a *wrong* file is an attack. Only the second one blocks.

---

## 3. Consent, per destination network

A grant is `{ site base, network name, optional fields, timestamp }`. It is never scoped to an origin: two desks on `example.com` are two parties. The consent sheet is computed, in this order:

1. **Peer's declaration** → the rows, their labels, reasons and sensitivity.
2. **Visitor's approval** → which optional rows are checked.
3. **Desk's rules** → `required` pre-selected; `operational` fields (a delivery window) included; the never-auto list (`medication`, `birthdate`, `pickup_code`) always withheld; everything else in the profile withheld with a stated reason.
4. **Request text** → scrubbed, with the removed labels reported.

The model never supplies a field value. In model mode it can only ask for a capability; the runtime fills the arguments from the approved bundle by name (`buildArgs`), and a required argument that is not approved fails the call (`missing_fields`).

---

## 4. The action bridge (cross-origin site actions)

An extension to the spec's optional cross-site action transport. The caller never executes a peer's code on its own origin.

```
caller                                    peer origin (iframe)
  │  {pact:"pact/request/v1", id, action, args}   │
  ├───────────────────────────────────────────────▶│  origin ∈ allowed_callers?
  │                                                │  args keys ⊆ declared fields?
  │                                                │  args match the action schema?
  │                                                │  effect == "irreversible"?
  │  {pact:"pact/confirm/v1", id, action}          │    → render the peer's own confirm UI
  │◀───────────────────────────────────────────────┤
  │  {pact:"pact/result/v1", id, ok, data|error}   │
  │◀───────────────────────────────────────────────┤
```

- Both sides check `event.origin`, and the caller also checks `event.source` against its own iframe (two bridges on one origin must not cross answers).
- On load the bridge posts `{pact:"pact/ready/v1", catalog}` where `catalog` is `{name: {description, parameters, effect}}`. That is how a caller's model learns what a peer can do without downloading the peer's code.
- `{pact:"pact/size/v1", height}` keeps the frame the right size — the visitor sees the peer's page, not a black box.
- A write whose answer never arrives is reported as **unknown outcome**, and is not retried by the runtime.

---

## 5. Receipts

One entry per event, in local storage, chained:

```json
{
  "seq": 4, "at": "2026-12-09T14:02:11.913Z", "prev": "<hash of seq 3>",
  "kind": "call", "origin": "http://127.0.0.1:8081", "network": "refill_desk",
  "label": "Northgate Pharmacy",
  "sent": { "fields": ["member_id", "prescription_id"], "text": "Is my refill [prescription number withheld] ready…" },
  "answer": "Prescription RX-88213 is ready…",
  "hash": "<sha-256 of prev + canonical(entry without hash)>"
}
```

`kind` is `consent`, `call`, or `declined`. Verification recomputes every link; the UI reports `Chain intact · n receipts · head <hash>`. Export is JSON; *forget everything* deletes the chain and every session grant.

---

## 6. Error codes a caller may see

| Code | Meaning |
| --- | --- |
| `unknown_network` | The site publishes no network with exactly that name. |
| `peer_not_allowed` | The origin is not in the caller's `allowed_peers` (and the policy is not `open`). |
| `untrusted` | Integrity mismatch or a changed publisher key. Refused before send. |
| `missing_fields` | A required argument was not approved or not present. Fail closed. |
| `bad_arguments` / `policy_violation` | The peer's bridge rejected the call. |
| `budget` | The destination's declared call budget for this visit is used up. |
| `unknown_outcome` | A write began and no answer came back. Do not retry blindly. |
| `declined` | The visitor pressed *No* on the peer's own confirmation. |

---

## 7. What this profile does not do

- No revocation list, no expiry, no timestamp in the signature.
- No proof that the page at an origin is run by the publisher — that is TLS plus the key pin.
- No server-side record. Receipts are the visitor's; a publisher cannot produce them.
- No paid-API fallback. If a network's own site action needs authentication, that is out of scope here (spec §7, authenticated MCP).
