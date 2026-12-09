# Demo video — shooting script

**Requirement:** under 2 minutes, filmed in a browser, **your own voice** explaining it (AI narration is not allowed), public on YouTube.
**Asset:** `assets/pact-demo.webm` — a silent 33-second screen recording of exactly this flow, 1280×800. Either narrate live while you re-run it (best), or play the clip and speak over it in two passes.

Speak slowly; the pauses are the point.

| Time | On screen | Say |
| --- | --- | --- |
| 0:00–0:10 | The desk, before anything is asked | "When my agent asks a pharmacy about a refill, and a courier to bring it, today it sends the same conversation to both. The courier learns my prescription number. Nobody sees it happen." |
| 0:10–0:18 | Type: *Is my refill RX-88213 ready, and can someone bring it this evening?* → Ask | "So I built Pact. One request, two other sites, and a decision I can see." |
| 0:18–0:35 | Consent sheet for the pharmacy | "Before anything leaves the browser, Pact shows me the exact fields: a member number and a prescription number. It tells me why the pharmacy wants each one. And here — what stays: my name, my address, my phone, my medication." |
| 0:35–0:45 | Point at the scrubbed sentence: *my refill [prescription number withheld] ready* | "Even my own sentence is scrubbed on the way out. The pharmacy reads 'my refill, prescription number withheld'." |
| 0:45–0:58 | Click Allow → courier consent | "The courier gets asked separately — a different site, a different decision. It wants a name, an address and a phone. It declares it does not want my prescription. So it does not get it." |
| 0:58–1:12 | Both answers, and the *Sent / Not sent* lines | "Two answers, each from the other site's own agent, running here, on my own model key. And each answer carries its receipt: what was sent, and what was not." |
| 1:12–1:22 | *order a refill* → the peer's confirm card in its own frame | "When something cannot be undone, the site that owns the action asks me itself — on its own origin, not on the desk's page." |
| 1:22–1:34 | Sites → inspect pharmacy → trust card | "Every site publishes what it wants and what it refuses, signed. Pact checks the hash of the file it downloaded and the publisher's signature, and remembers the key it saw last time." |
| 1:34–1:42 | Tampered copy: *The network changed after it was signed* | "Here is the same network with one instruction changed. The hash fails, the signature fails, and the call is refused before anything is sent." |
| 1:42–1:52 | Receipts → Verify the chain | "Receipts are mine, in my browser, chained by hash. The sites cannot edit them." |
| 1:52–2:00 | Back to the desk | "Pact, the consent layer for the open agentic web. Asking a site is a decision." |

## Before you record

1. `python3 serve.py --cross-origin` and open the URL it prints, so the browser's speak the truth on camera: the desk on :8080, the peers on :8081 and :8082.
2. Zoom the browser to 125 % and hide bookmarks; 1280×800 or larger.
3. Record at 30 fps, no music (third-party music is not allowed), captions optional but helpful — the challenge judges may watch muted.
4. Upload **public** to YouTube, title: `Pact — consent for the open agentic web (Open Agentic Web Challenge)`.
5. Paste the link into the Devpost form. Do not upload the video from a channel that is not yours.

## Korean notes for 재현님

- 위 스크립트를 그대로 읽지 않아도 됩니다. 숫자(회원번호·처방번호)와 "무엇이 전송되고 무엇이 남는지"만 정확히 말하면 됩니다.
- 33초짜리 `assets/pact-demo.webm`은 무음 화면녹화입니다. 이걸 틀어놓고 두 번에 나눠 녹음해도 되고, `serve.py --cross-origin`으로 띄운 화면을 직접 천천히 조작하며 말해도 됩니다.
- 영상에는 실명·근무지·가족 정보를 넣지 마세요. 화면에 나오는 "Avery Chen"은 데모용 가짜 이름입니다.
