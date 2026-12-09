# Pact — a consent layer for the open agentic web

**Asking a site is a decision. Pact makes it one.**

Pact is a working, open agentic website that adds the part the open agentic web is still missing: what happens *between* two sites. A visitor's desk asks another site's agent for something, and Pact decides — before anything leaves the browser — which fields go, which stay, what the other site declared it wants, whether the network it downloaded is the one that was signed, and what the receipt says afterwards.

Built for the **Open Agentic Web Challenge** (Cognizant × MIT NANDA × Mozilla × AWS), against the [minimum viable specification, MVP Profile 0.3](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).

![The desk after one request crossed two sites](assets/03-desk-answers.png)

---

## The problem, in one request

A person asks their own desk: *"Is my refill ready, and can someone bring it this evening?"* Two other sites can answer: a pharmacy and a courier. Today's agent stacks send the whole conversation to both. So the courier — a stranger with a van — learns the prescription number, and the pharmacy learns an address it will never use. Neither site asked for that, neither the visitor nor the sites can see it, and nothing afterwards says it happened.

Pact makes that boundary explicit and enforceable in the browser:

- The **pharmacy receives** a member number and a prescription number. Nothing else.
- The **courier receives** a name, an address and a phone number — and *not* the prescription, because its own published declaration refuses it.
- Your sentence is **scrubbed** before it travels: the message "my refill RX-88213" arrives as "my refill [prescription number withheld]".
- Both sites' answers, both consents, and both receipts are on the page afterwards.

![Consent sheet](assets/01-consent.png)

And when the network it downloaded is not the one that was signed, there is no consent sheet at all — the call is refused before anything is sent:

![A tampered peer is refused](assets/14-refused.png)

---

## What is in the box

| # | Piece | Where |
| --- | --- | --- |
| 1 | **A published declaration.** Each site's `agent-manifest.json` carries a `pact` block: purpose, retention, the fields it accepts *and why*, the fields it refuses, its call budget, and an ECDSA P-256 signature over its network definition and policy. | `peers/*/agent-manifest.json` |
| 2 | **A conforming browser runtime.** Loads a manifest, resolves the exact network by name, validates it, runs the front agent and its sub-agents in the visitor's tab, dispatches site actions, and enforces depth, step and call limits. | `runtime/network.js`, `runtime/runner.js` |
| 3 | **A disclosure policy engine.** The bundle is the intersection of three things — what you approve, what your desk allows, what the peer declares — never what a model decides. Field classes (`identity`, `identifier`, `health`, `personal`) and a never-auto list are enforced in code. | `runtime/policy.js` |
| 4 | **Origin-bound actions.** A peer's functions run in its own page inside an iframe, with `event.origin` checked on both sides. Anything irreversible is confirmed **on the peer's origin**, by the peer's own UI. | `runtime/bridge.js`, `peers/*/bridge.html` |
| 5 | **Trust cards.** Integrity hash of the downloaded file, the publisher's signature, and the key this browser saw last time (pinning). A tampered copy of the pharmacy is caught and the call is refused before anything is sent. | `runtime/trust.js` |
| 6 | **Receipts.** Every consent and every call, chained by hash in local storage, verifiable, exportable, deletable. Your copy — sites cannot edit it. | `runtime/ledger.js` |
| 7 | **Two planning paths over one graph.** A deterministic *demo planner* (no key, no model calls) and a *model* path with any OpenAI-compatible router on the visitor's own key. Consent, policy, limits and receipts are identical in both. | `runtime/runner.js`, `runtime/llm.js` |

### The demo around it

Three agentic websites, each publishing its own network as data:

| Site | Network | What it does |
| --- | --- | --- |
| **Pact Desk** (`/`) | `pact_desk` | Holds your details in *your* browser, plans the request, asks for consent, keeps the receipts. |
| **Northgate Pharmacy** (`/peers/pharmacy/`) | `refill_desk` | Refill status, refill requests, opening hours. Declares it does not want your name, address or phone. |
| **Harborline Courier** (`/peers/courier/`) | `parcel_desk` | Delivery quotes and bookings. Declares it does not want your prescription number or medication. |

The sites are fictional; no real pharmacy, courier, patient or payment is involved. Nothing is sent anywhere except between these pages, in your own browser.

---

## Live demo

The site is published from this repository by GitHub Pages:

- **Desk:** https://lionwooo.github.io/pact-agentic-web/
- **Checks:** https://lionwooo.github.io/pact-agentic-web/tests/
- **Pharmacy site:** https://lionwooo.github.io/pact-agentic-web/peers/pharmacy/
- **Courier site:** https://lionwooo.github.io/pact-agentic-web/peers/courier/

Verified on the published site: consent sheet with the verified-publisher badge, both peer answers (the courier's block reads *Not sent: Member number, Prescription number*), four receipts with an intact chain, a verified trust card with key pinning, the tampered copy caught, and zero console errors.

A GitHub Pages project site serves everything from one origin, so the peers there share the desk's origin. The two-origin version — the one where CORS, `allowed_peers` and the cross-origin bridge frames are actually load-bearing — runs with `python3 serve.py --cross-origin`, and that is the version in the recording.

## Try it

```bash
python3 serve.py                  # http://127.0.0.1:8080
```

Python 3.11+ standard library only; no build step, no dependencies, no keys.

Then:

1. Press **refill + delivery** and read the consent sheet. Uncheck anything you like; press **Allow once**.
2. Read the two answers. Each says what was sent and what was not.
3. Press **order a refill** or **book the 18:00 slot** and confirm inside the peer's own frame — that is the site's page, not the desk's.
4. Open **Sites**, inspect the pharmacy, then **A tampered copy**. The hash and signature fail and the call would be refused.
5. Open **Receipts**, press **Verify the chain**.

### Two origins, for real

A consent boundary on one origin is a story. Serve the peers where they belong:

```bash
python3 serve.py --cross-origin
# desk :8080 · pharmacy :8081 · courier :8082
# open the URL it prints, with ?peerPharmacy=…&peerCourier=…
```

Now the desk's manifest lists those origins in `allowed_peers`, the browser's CORS rules apply, the bridge frames are cross-origin, and the pharmacy still cannot see your key or your address.

### Checks

```bash
python3 tests/run.py                 # one origin  → 24/24, zero console errors
python3 tests/run.py --cross-origin  # three origins → 24/24, both peers answer
```

`tests/run.py` starts the real server, loads the suite in headless Chromium and fails on any
console error, page error or failed request. The same suite is also a page a person can open:
`http://127.0.0.1:8080/tests/`.

24 assertions across the policy engine, network validation, origin policy, signature
verification, the receipt chain and the planner — in the browser, against the published files.

---

## How it maps to the specification

| Spec | Requirement | How Pact does it |
| --- | --- | --- |
| §2.1 | Portable network, agents, JSON-Schema inputs, private-context rules, external capabilities | Every network is data-only JSON; `validateNetwork()` rejects duplicates, unknown references, a bad `front_man` and unbounded step limits before any call. |
| §3.1 | Parse/validate, agent loop, grounded capabilities, site actions, accurate outcomes, bounded execution | `runtime/runner.js` (~500 lines): model loop or demo planner, action dispatch, depth limit 2, per-network step limit, 30 s call timeout, and an explicit *unknown outcome* for a write that lost its answer. |
| §3.2 | Reference, local execution, consent, exact network resolution, definition fetch, result return, per-hop policy | The peer's network runs in the caller's tab; the caller's router and limits apply; the manifest and network are fetched with CORS; the requested name must match exactly; consent is per destination **network**, not per origin. |
| §3.3 | `agent-manifest.json`, network definition, `links.json`, CORS, resolved JSON | All published, all static, `Access-Control-Allow-Origin: *` from `serve.py` (and GitHub Pages / any static host). |
| §4 | Pluggable inference, BYOK, credential never in prompts/URLs/receipts/peers | `runtime/llm.js`; the key is read from local storage, attached only to the chosen router, and never enters an action argument, a receipt or a peer call. |
| §5 | Untrusted peer instructions, consent before contact, private context by exception, destination-scoped policies, fail closed, user-owned writes, observable execution | Peer instructions are treated as untrusted input to the caller's model; fields pass only by name; a peer that cannot be validated, resolved or afforded is refused; writes are confirmed on the peer's origin; the trace shows agents, actions and origins. |
| §6 | Interoperability checks | Two-agent networks published on a static host; internal agent + site action; a second origin loaded after approval; private context absent unless named; invalid network, cycle, budget and denied origin all produce visible errors (`tests/`). |

### Where Pact goes beyond the minimum

The spec lists these as open ground (§7). Pact takes three of them:

1. **Versioning, integrity and publisher terms.** A signed digest over the network file and the policy, verified in the browser with WebCrypto; a changed file or a changed policy is refused, not silently accepted. Key pinning per destination network.
2. **Consent policies.** A machine-readable declaration of what a site *wants* and *refuses*, so the minimum disclosure can be computed instead of guessed — and the peer's bridge rejects a field it never asked for (`policy_violation`).
3. **Cost controls.** The budget a network declares (`max_calls_per_session`, `max_steps`) is enforced by the caller; a peer cannot raise its own limit.

---

## Run it with a model

Settings → **Model**, choose a provider, paste a key, save. The same networks now run under an LLM's planning: the desk's `desk_agent` calls `disclosure_officer`, `refill_desk` or `parcel_desk` as tools, and each peer's own front agent runs with the caller's model and the caller's step budget (spec §4).

The key stays in this browser. It is never put in a prompt, a URL, an action argument, a receipt or a request to another site.

---

## AI usage

Declared as the challenge rules ask:

- **Written with an AI coding assistant** (the author's own agent), under the author's direction: architecture, code, copy and the demo script. The design decisions — a per-network consent grant, policy-computed bundles, request-text scrubbing, signed declarations, local receipts — are the author's.
- **No AI runs inside the site by default.** The demo planner is deterministic JavaScript. In model mode the visitor brings their own router and key.
- No generated images, voices or video appear in the project. The screenshots and the silent screen recording are of the running site.

---

## Limits, honestly

- Site actions are demo records held in the browser. There is no pharmacy database, no courier, no payment, no delivery.
- A peer's action bridge trusts `event.origin` plus its own `allowed_callers` list. That is the browser's boundary, not a cryptographic proof of who runs the calling page.
- Receipts live in this browser's storage. They are evidence for the visitor, not an audit log the sites can produce.
- The demo planner is a keyword scorer over published descriptions: good enough to run the whole flow without a key, not a substitute for a model. Model mode is the intended path for anything real.
- Signatures cover the network file and the policy, not a timestamp or a revocation list. Replay of an older, validly signed policy is possible; the pin makes it visible, and a future version should carry an expiry.

## Layout

```
index.html · app.js · styles.css      the desk (an agentic website)
agent-manifest.json · pact_desk.network.json · links.json · site-actions.js
runtime/      network · runner · policy · trust · bridge · ledger · llm · core
peers/pharmacy/   publisher site, network, actions, signed manifest, bridge
peers/courier/    the same, for a courier
peers/pharmacy-tampered/  the same network with one instruction changed (demo)
tests/        in-browser checks (tests.js) and the headless runner (run.py)
tools/sign_sites.py   signs each network; the private key is never published
serve.py      static host with CORS, one origin or three
docs/PACT-PROTOCOL.md · docs/DEMO-SCRIPT.md · docs/SUBMISSION.md
assets/       screenshots and the screen recording
```

## License

MIT. The demo publisher key lives outside this repository, on purpose.
