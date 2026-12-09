# Devpost submission — draft

Everything below is ready to paste. The only fields left are the ones only you can do: registering on Devpost, the public URL, and the YouTube video in your own voice.

---

## Project name

**Pact — a consent layer for the open agentic web**

## Elevator pitch (≤ 200 characters)

> Another site's agent runs in your browser, gets only the fields you approve, proves it is the network it signed, and leaves a receipt. Consent, computed — not left to the model.

*(194 characters)*

## Thumbnail

`assets/01-consent.png` (or `assets/03-desk-answers.png` for the wide view).

---

## About the project

### Inspiration

Everyone is building agents that can *reach* other sites. Almost nobody is building the part where a person decides what those agents take with them. The spec calls this out as open ground — consent policies, integrity and publisher terms, cost controls — and the first wave of agentic sites will be judged by whether a stranger can see what happened.

My own version of the problem: one request needs two other sites. A pharmacy knows my prescription; a courier only needs my door. Today's stacks send both the same conversation. The courier learns something it has no business knowing, and neither site — nor I — can see that it happened.

### What it does

Pact is a working open agentic website with two more sites behind it:

1. **A published declaration.** Every site's `agent-manifest.json` says what it wants and *why*, what it refuses, how long it keeps it, how many calls it may take, and carries an ECDSA P-256 signature over its network definition and its policy.
2. **A consent sheet computed by three rules.** What the peer declares, what I approve, what my desk allows. The bundle is the intersection — the model never picks a field. Required rows are pre-selected, optional rows start off, a never-auto list (medication, date of birth, pickup code) is always withheld. My own sentence is scrubbed: "my refill RX-88213" arrives as "my refill [prescription number withheld]".
3. **The peer's agent runs here, its actions run there.** The published network is instantiated in my tab, on my model and my step budget (spec §3.2). Its functions run in an iframe on its own origin, with `event.origin` checked both ways. Anything irreversible is confirmed by the site's own page, inside that frame — "Yes, place it" — not by the desk.
4. **Trust cards.** The hash of the file that actually arrived, the publisher's signature, and the key this browser saw last time. A copy of the pharmacy with one instruction changed fails both the hash and the signature, and the call is refused before anything is sent.
5. **Receipts.** Every consent and every call, hash-chained in local storage, verifiable, exportable, deletable. My copy; the sites cannot edit it.

### How I built it

Plain ES modules, no build step, no dependencies, no server. `runtime/network.js` loads and validates a published network (duplicate agents, unknown references, a bad `front_man`, unbounded limits are all rejected before any call). `runtime/runner.js` runs the agent loop two ways over the same graph: an OpenAI-compatible router with the visitor's own key, or a deterministic demo planner that scores capabilities against the published descriptions so the whole flow works with no key and no spend. `runtime/policy.js` is the disclosure engine. `runtime/trust.js` verifies hash, signature and key pinning with WebCrypto. `runtime/bridge.js` is the origin-checked action bridge; the peer side is `peers/*/bridge.html`. `runtime/ledger.js` is the hash-chained receipt log.

The publisher side is `tools/sign_sites.py`: it signs `pact/v0.1\n<network>\n<sha256 of the network file>\n<sha256 of the policy>`. The private key never enters the repository. Signatures are published as raw `r‖s` because that is what WebCrypto verifies, while OpenSSL produces DER.

The demo is three static sites: Pact Desk, Northgate Pharmacy, Harborline Courier. `serve.py` serves them either from one origin or from three (`--cross-origin`), so the browser boundary on camera is real.

### Challenges

- **Making consent computable without a model.** The interesting constraint was that the model must not be able to send a field, even by accident. So fields are filled by name from the approved bundle, an unapproved required argument fails the call, and the peer's bridge rejects any argument it never declared (`policy_violation`).
- **Signature formats.** WebCrypto wants P-256 signatures as 64 raw bytes; every other tool emits DER. Converting at publication time was the fix, and it took a browser test to find it.
- **Two bridges on one origin.** In the one-origin demo both peers share an origin, so bridges had to be keyed by site base and answers matched by `event.source` as well as `event.origin`.
- **Not letting the demo lie.** The demo planner is deterministic; the README and the UI say so. Everything that matters — consent, policy, origin checks, limits, receipts — is the same code in both modes.

### What I am proud of

The moment in the demo where the courier's answer says `Sent: Name, Address, Phone · Not sent: Member number, Prescription number, Medication`. That sentence is generated from the policy engine, not written by hand. And the tampered copy: the same publisher key, the same policy, one changed instruction — refused.

### What I learned

Trust between agents is not a model problem; it is a data-flow problem with a UI. And the smallest useful primitive is not a signature — it is a field list with a reason attached.

### What's next

- Expiry and revocation in the signed declaration, so a replayed but validly signed policy is visible.
- A page that inspects any agent site (kill the `remember: false` line and it is already a tool).
- Applying the same consent sheet to MCP servers, which have the same problem one layer down.
- A conformance suite for the spec's §6 checks that any site can run.

### Built with

`JavaScript (ES modules)`, `WebCrypto` (ECDSA P-256, SHA-256), `HTML`, `CSS`, `Python 3` (static host + signing tool), `Open Agentic Web MVP Profile 0.3`, `Neuro SAN network data model`, `OpenAI-compatible routers (BYOK)`, `Playwright` (the checks I ran while building).

### AI usage

Written with an AI coding assistant under my direction; no AI runs inside the site by default (the demo planner is deterministic, and model mode uses the visitor's own router). No generated images, voices or video in the project. Details in the README.

---

## Rules, line by line

| Official requirement | How this submission meets it |
| --- | --- |
| Conforms to the spec **as published at the start of the Submission Period** | Built against `cognizant-ai-labs/agentic-web` at commit `e4a8727` (2026-11-12 03:57 UTC), the HEAD when the period opened. The only later change to `docs/worldwide_agentic_web_mvp_spec.md` is `a0ceda3` “Fix broken links and typos”, so the build matches both. The README maps §2–§6 to files. |
| **Newly created** during the period (or significantly updated) | New: first commit 2026-12-09; nothing from before the period was reused. |
| Publicly accessible, runs in a current browser | https://lionwooo.github.io/pact-agentic-web/ — static, no install, no key, no server |
| Public URL contains the conforming `.json`, a `runtime` that runs the network in the browser, and an interface | `/agent-manifest.json`, `/pact_desk.network.json`, `/runtime/*.js`, `/index.html` — all at the site root |
| Two peer agentic websites it can call | `peers/pharmacy/` and `peers/courier/`, each with its own manifest, network, signed policy and bridge |
| **Video under 2 minutes, in the browser, entrant's own voice, public on YouTube** | `assets/pact-demo-final.mp4` is 59.6 s, recorded in Chromium against the three-origin demo; the narration is the entrant's. Upload public, paste the link. |
| No third-party trademarks or copyrighted music in the video | Fictional sites (Northgate Pharmacy, Harborline Courier), no music, no logos |
| Screenshots | Five in the order listed above |
| English | Everything |
| Original work, no third-party IP | Fictional sites and data; Playwright is a test dependency, not shipped to the browser; no fonts, images or libraries from others |
| Free of charge for judging until the Judging Period ends | GitHub Pages, public |

On AI: the official rules do not prohibit AI assistance. They require the submission to be the
entrant’s original work product and the result of the entrant’s ideas, and they allow contracted
technical assistance on those terms. The **AI usage** section above says exactly what was AI-assisted,
and no text is presented as a person’s quote.

## Try it out

- **Live site:** https://lionwooo.github.io/pact-agentic-web/ *(GitHub Pages: repository → Settings → Pages → Deploy from a branch → `main` / root)*
- **Source:** https://github.com/LionWooo/pact-agentic-web
- **Checks:** https://lionwooo.github.io/pact-agentic-web/tests/
- **Two-origin demo:** `python3 serve.py --cross-origin` (desk :8080, pharmacy :8081, courier :8082) — the version in the recording
- **Video:** `<YouTube link, public, under 2 minutes, your own voice>` — `assets/pact-demo-final.mp4` (59.6 s) currently carries an AI voice (edge-tts). The rules say the video “must include the Entrant explaining the Project”, so record your own voice over `work/contest/_video_build/pact-demo-subtitle-only-silent.mp4` (same timing, captions burned in) before uploading. The .srt is beside the current file.
- **Screenshots:** `assets/01-consent.png`, `assets/03-desk-answers.png`, `assets/05-peer-confirmation.png`, `assets/09-tampered.png`, `assets/10-receipts.png`

## How this answers the four judging criteria

| Criterion | Where to look |
| --- | --- |
| **Technological Implementation** — uses the open agentic web specification | `runtime/network.js` + `runner.js` implement §2.1 and §3.1–3.3 without publisher-specific code; the README maps every clause; `tests/` proves validation, exact-name resolution, origin policy, signatures and fail-closed behaviour. |
| **Design** — a complete product, not a proof of concept | A visitor lands on a page with three verbs, no setup, no key; the consent sheet, two peer answers, a confirmation on the peer's origin, a trust card and a receipt log, on desktop and mobile. |
| **Potential Impact** — a real problem for a real audience | Anyone whose agent will soon speak to more than one site; and every site that publishes an agent and needs to say what it accepts. The components (policy engine, signature verification, bridge, receipts) are reusable without the demo. |
| **Quality of the Idea** — non-obvious, shows understanding | The spec's own §7 lists "consent policies" and "versioning integrity and publisher terms" as open ground. Pact takes both, and makes the peer's declaration binding in both directions: it must state a reason, and it rejects what it did not ask for. |
