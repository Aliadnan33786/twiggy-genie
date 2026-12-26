# Twiggy Genie
A simulated food ordering assistant, catalogue and remote MCP server. Built
from the India AI Open Twiggy dataset: 120 restaurants, 3,000 dishes, six cities
and 40 published sample requests. No payments or real deliveries.

## Feature status

[Live demo](https://twiggy-genie-ashen-xi.vercel.app) · [Demo login](#easy-demo-login) · [Setup](#local-setup) · [Environment template](.env.example) · [MCP tools and authentication](#mcp-inspector-and-evaluator) · [Architecture](ARCHITECTURE.md)

| Area | Implemented and tested | Limits |
| --- | --- | --- |
| M1 Accounts | Sign-up, login, private profile, diet, allergens and budget | Use a fresh demo account. No real OTP. |
| M2 Commerce | Catalogue, cart, fee-inclusive quotes, ETA, checkout and early cancellation | Payments and deliveries are simulated. |
| M3 MCP | Authenticated Streamable HTTP at /mcp, eight required tools plus three extensions | Per-user bearer. No native OAuth. |
| M4 Genie | Multi-turn ordering, English, Hinglish and common Hindi requests | Language coverage varies. Unknown requests may need clarification. |
| M5 Guardrails | Server checks ownership, availability, declared allergens, diet and totals. Approval expires on timeout or cart edit. Orders above INR 2,000 need two approvals. | Seed data cannot establish cross-contamination safety. |
| M6 Evaluation | 40 published cases run. See [release checks](#current-ordering-behavior) | Zero observed violations in this run. Hidden tests unknown. |
| G1 Streaming | SSE tool events, filtered arguments and final answer | No token-by-token model stream. |
| G2 Memory | Recent orders and repeat with a fresh quote and confirmation | Scoped to the current account. |
| G3 Tracking | Order status over SSE with polling fallback | Simulated stages, no courier GPS. |
| Bonus | Mood Match group portions, support tickets, dictation and read-aloud | Voice depends on browser support and microphone permission for input. No shared-link group ordering or weather personalization. |

## AI usage log

- **Development and review, December 25–26.** ChatGPT/Codex assisted with regression analysis, implementation, tests, browser checks and documentation. Review feedback prompted checks for variant selection, Hindi requests, inherited preferences and named group orders. See the [regression cases](test/audit-regressions.test.mjs) and [walkthrough](DEMO_GUIDE.md).
- **At runtime.** Gemini helps interpret requests. Server code validates catalogue choices, constraints and confirmation. Rules handle supported requests directly and provide fallback on model timeouts or errors. The customer must approve checkout.
- **Evaluation, December 26.** The [hosted run](reports/dec26-hosted-summary.json) averaged 2.875 tool calls across 40 intents. Known model usage cost an estimated USD 0.0022708 total, about USD 0.000099 per measured case (23 of 40). Missing usage and possible fallback charges are excluded. This is a pricing estimate, not a bill. Cases 5, 6, 15, 20, 29 and 34 still require human review and are excluded from verified successes.

## Current ordering behavior

Mood Match now filters eligible menu items before limiting results. Sweet cravings
show dessert choices without adding anything. The Explorer dish field matches
food names and the restaurant field matches venues. The Windows suite passed
58/58 entries. A new deterministic run verified 34/40 with six reviews and no
observed constraint violations, failures or errors.

[Final acceptance](reports/menu-search-acceptance.md) · [Local and hosted results](reports/menu-search-evaluations.json)

On 6b75053, the complete hosted rerun verified **34/40**, with six reviews,
zero failures, zero errors and zero observed violations. The first hosted run
had one non-JSON chat response on case 15. The rerun averaged 573 ms for chat,
777 ms end to end and 2.925 tool calls. Gemini contributed to 13 cases, 20 used
fallback and seven used rules alone. Estimated known usage was USD 0.0018761
for 20 measured cases. Missing usage and possible fallback costs are excluded.

[Earlier feature checks](reports/round5-acceptance.md) and [evaluation attempts](reports/round5-evaluations.json) cover 03c06f8 before the search update.

### Earlier session checks

[Session fix and hosted rerun on 8aa7dfe](reports/dec26-session-release.json)
verified 34/40 with six reviews and zero observed violations, failures or errors.
An earlier attempt had a fetch error on case 34. The complete rerun averaged
2.875 calls, 389 ms chat and 562 ms end to end. Gemini contributed to 11 cases,
22 used fallback and seven used rules alone. Estimated known usage was USD
0.0015491 across 18 measured cases. Unreported usage and fallback charges
are unknown. Browser tests covered first and consecutive signup, expanded
trace and live cart at desktop and mobile sizes.

[Production evaluation of 376ae4b](reports/dec26-hosted-summary.json) verified 34/40
requests. Cases 5, 6, 15, 20, 29 and 34 need review. No failures, errors or
constraint violations were observed. Gemini contributed to 16 cases, 17 used
deterministic fallback and seven used rules alone. Mean chat latency was 503 ms
and mean end-to-end latency was 698 ms. Windows also passed 52/52 tests.

The [December 26 local evaluation](reports/dec26-local-eval.json) verified 34/40
requests. Six need review. There were zero observed constraint violations,
errors or failures. All 40 ran with deterministic rules and no provider calls
or provider fallbacks. The Linux suite passed 52/52 entries including four
concurrent authenticated SDK sessions. These results are local.

Genie recognizes common Hindi and mixed-script food requests. Unknown requests
can use the configured model for read-only discovery. A named dish and venue
take priority over party language. Closed venues use the supplied availability
flag. Light picks use menu clues, without nutrition claims. Movie-night searches
explain inherited limits and request consent before dropping a soft preference.
On desktop the live cart sits beside chat. Expand tool calls to inspect selected
filters and totals.

### Earlier hosted checks

[Release checks for dc16df3](reports/dec25-ordering-regression.json) cover all
40 published requests. The local run and complete hosted rerun each verified
34, with six requiring review, no observed constraint violations and no
failures or errors. The first hosted attempt verified 33 and had one fetch
error on case 26. The rerun used provider inference on 22 cases, deterministic
fallback on 12 and rules alone on six. These runs are scored separately.

The expanded Windows test suite passed all 44 entries, including streaming chat,
MCP cart edits, cancellation and the simulator boundary at 120 seconds.

- “Pani puri regular” requires the Regular variant. If no eligible match exists,
  ask for another variant. Genie will not silently choose Special.
- “Show me vegetarian dishes under ₹300” quotes a separate meal including fees
  without changing the current cart. Adding or checking out still checks the
  complete basket. Removing the last item preserves preferences for follow-ups. A new named
  order or distinct discovery can start a fresh meal with an empty cart.
  Genie identifies the earlier price, ETA or spice limits it drops. Say
  “reset preferences” with an empty basket to clear conversational filters.
  Account restrictions and declared allergies remain active.
  Account restrictions always apply.
- “Cancel” dismisses a pending preview or cancels a single eligible simulated
  order. If both exist, specify “cancel preview” or “cancel my latest order”.
  An explicit order ID is checked against the signed-in account.
- The December 25 [hosted evaluation](reports/dec25-hosted-eval.json) verified
  **34/40** intents with six cases for review and zero observed constraint
  violations. Earlier dated results below describe previous releases.

### Connector authentication

The Streamable HTTP endpoint requires an account-scoped bearer token.
Use an MCP client that can send a fixed Authorization header. Native OAuth
discovery and interactive sign-in are unavailable. An OAuth-only client
needs a separate authorization service with verified redirect registration,
PKCE, resource binding, consent, expiring single-use codes and replay tests.
Do not put tokens in URLs or share them in screenshots.

## Judge quick start

- **Live app:** [Twiggy Genie](https://twiggy-genie-ashen-xi.vercel.app) ·
  [Partner Hub](https://twiggy-genie-ashen-xi.vercel.app/partner) ·
  [Owner Insights](https://twiggy-genie-ashen-xi.vercel.app/owner-insights.html).
- **Try it:** create a fresh fictional demo account, ask for a spicy vegetarian
  meal including delivery and fees, under ₹300, within 30 minutes and without
  peanuts; change your requirements, review the cart, and explicitly confirm
  a simulated order. The checkout must never silently relax hard constraints.
- **Remote MCP:** Streamable HTTP at
  `https://twiggy-genie-ashen-xi.vercel.app/mcp`; obtain an isolated
  24-hour bearer via [the test-token endpoint](#mcp-inspector-and-evaluator).
  The eight contract tools are `search_restaurants`, `get_menu`,
  `add_to_cart`, `view_cart`, `preview_order`, `place_order`,
  `track_order`, and `cancel_order`. Three extras support cart edits,
  order history and repeat orders.
- **Architecture:** responsive web UI → Express / Genie → shared official MCP
  SDK tools → commerce domain → SQLite (local) or PostgreSQL (hosted).
  Optional Gemini parses intent; deterministic authorization, constraints,
  price calculation, confirmation and order execution remain server-side.
- **Safety:** account-scoped carts/orders, hashed credentials and tokens,
  closed-restaurant protection, allergy/diet/budget enforcement, sanitized
  catalogue projections, and single-use confirmation IDs (five-minute maximum) tied
  to the current cart. A high-value checkout above ₹2,000 requires another
  affirmative confirmation.
- **Evidence:** [Dec 25 full hosted Gemini-enabled evaluation](reports/dec25-hosted-eval.json)
  independently verified 34/40 intents (85%), six manual reviews, zero
  observed constraint violations, automated failures or errors. The fresh
  [full deterministic local rerun](reports/dec26-local-eval.json) also verified
  34/40. The standard `npm test` command passes 58/58 Node test-runner entries
  including all 18 judge-style checks. These are our tests, not the organizer's
  private judging results.

**Reproduce:** [local setup](#local-setup) · [MCP clients and test token](#mcp-inspector-and-evaluator)
· [judge walkthrough](DEMO_GUIDE.md) · [architecture](ARCHITECTURE.md) ·
[security](SECURITY.md) · [performance](PERFORMANCE.md).

The original project and chronological development history are available on
[GitLab](https://gitlab.com/adilnajeem678/twiggy-genie). A submitted GitHub
mirror, if used, should preserve that history and identify the original
source; repository eligibility is governed by the organizer's instructions.
The implementation used AI-assisted development and testing; reports
distinguish direct observations from limitations and further work.

## Local setup
With Node 22.13+ (Node 24 recommended):
```sh
npm ci
npm run dev
```
Open http://localhost:3000, make a demo profile, and try a meal under a price and
ETA. The local SQLite database is ignored by Git. For a deployed instance set
`DATABASE_URL` to a dedicated PostgreSQL connection and `PUBLIC_BASE_URL`
to its public HTTPS origin. Optional external AI: set `GEMINI_API_KEY` as a private server environment
variable for the pinned Google Gemini endpoint (`gemini-3.5-flash-lite` by
default; optional `GEMINI_MODEL`), or use `GROQ_API_KEY` / an explicit
OpenAI-compatible configuration (`LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`).
No secrets belong in Git. Gemini is preferred when configured; failed or
timeout inference uses deterministic ordering logic. Free-tier eligibility
varies by account. The mock-provider test passes locally and Gemini has
been verified in production. Report hosted provider usage separately from
deterministic evals; the actual provider charge is not verified.
Do not enter real personal, financial or medical details in the demo chat.

## MCP Inspector and evaluator

This endpoint uses a per-user bearer, **not OAuth**. Judges can mint a
fresh synthetic profile with the required `POST /api/eval/token` contract.
The response is HTTP 201 with `{"token":"..."}`. Each grant refers to a
different user's state, expires after 24 hours, and has no existing
customer's private data. In a Bash shell:

```sh
BASE=https://twiggy-genie-ashen-xi.vercel.app
# Or BASE=http://localhost:3000 after npm run dev
TOKEN=$(curl -fsS "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}' \
  | node -pe 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).token')
```

### MCP Inspector (official client)

Launch `npx @modelcontextprotocol/inspector` and set the transport to
Streamable HTTP, URL to `$BASE/mcp` (substitute the actual base URL), and
the request header to `Authorization: Bearer <token>`. The CLI alternative
uses the same remote endpoint:

```sh
npx @modelcontextprotocol/inspector@2.5.0 --cli "$BASE/mcp" \
  --transport http --method tools/list --header "Authorization: Bearer $TOKEN"
```

Start with `search_restaurants`, followed by `get_menu`, `add_to_cart`,
`view_cart`, and `preview_order`. Review the quote with the user before
calling `place_order` with its confirmation ID, then use `track_order` or
eligible `cancel_order`. An order above ₹2,000 needs another confirmation
after its initial approval. The CLI and official SDK client have been
exercised on the live service; see the dated evidence below.

### Connect Claude Desktop using a custom remote connector

According to [Anthropic's connector setup guide](https://support.claude.com/en/articles/11176164-use-connectors-to-extend-claude-s-capabilities),
Claude Desktop and Claude on the web support fixed request headers on
custom remote connectors. Create a **personal** connection with a new
synthetic evaluator token (do not share one credential with other users):

1. Open Claude's Connectors settings, **Add → Custom → Web**.
2. Name it Twiggy Genie and enter
   `https://twiggy-genie-ashen-xi.vercel.app/mcp`.
3. Choose **No sign in** for OAuth, and add a request header:
   name `Authorization`, value `Bearer <your fresh token>`. This remains
   authenticated at the Twiggy server.
4. Enable the connector in a conversation; first request restaurant or
   menu options. Treat order placement as a separate user-confirmed action.
   Replace the private token after expiration, and disconnect after testing.

This is the documented configuration path, not a claim of a completed
Claude Desktop integration test. Claude's cloud-hosted connector cannot use
a localhost URL. If the client's fixed-header option is unavailable, use
MCP Inspector instead. ChatGPT's native remote MCP connector expects its
supported authentication flow; a fixed eval token does not constitute an
[OAuth implementation](https://developers.openai.com/plugins/build/auth).
Native ChatGPT sign-in is not implemented or verified. Do not put a bearer
in a URL, chat message, screenshots, shared config, or Git. Never turn
off MCP authentication to accommodate a client.

### Reproduce evaluation

```sh
npm test
BASE_URL=http://localhost:3000 npm run smoke
BASE_URL=http://localhost:3000 npm run eval -- --report=/tmp/twiggy-eval.json
```

Report automated verdicts separately from manual-review cases, and provider cost
only when attributable. See [ARCHITECTURE.md](ARCHITECTURE.md).

## Vercel deployment
Import your own Git repository into Vercel with the Express preset. Use a
personal Hobby project for this non-commercial demo. Attach a dedicated
PostgreSQL database and set `DATABASE_URL` in Production. Set
`PUBLIC_BASE_URL` to the production origin before testing Genie if the
automatic deployment origin is not publicly reachable. Add the optional
model variables only as Vercel secrets. Redeploy, check `/api/health`,
obtain a fresh evaluator token, and run `npm run smoke` against the public
URL. Verify the page in a signed-out browser. If Vercel automatic Git
deployments reject a commit author on Hobby, deploy the verified commit
with Vercel CLI from the authorized owner account.

`node scripts/domain-smoke.mjs` exercises the commerce rules in an isolated
SQLite database without network or model access.

## Verified local results (historical: December 21)
December 21, 2026, Express at localhost with SQLite and no external model.
The official MCP SDK smoke passed authentication, menu/schema discovery,
allergen rejection, isolation, stale/replay protection and high-value
reconfirmation. A separate Genie interaction verified quantity and less-spicy
swaps and two distinct affirmative replies on an ₹8,580 simulated order.

Of 40 supplied intents, **34 passed automated checks, six require manual
review, and no tested constraint was observed violated**. Mean: 2.8 traced
tool calls, 790 ms chat time, 895 ms evaluator end-to-end, $0 external model
cost in deterministic mode. A real affirmative was then sent in five preview
cases and created exactly one simulated order in each. See
[`reports/local-eval.json`](reports/local-eval.json) for the raw outcomes.

One evaluation issue: the initial harness wrongly expected Genie to expose
the private confirmation ID. It now asserts the visible preview before
sending a real affirmative; the MCP smoke separately verifies token
ownership and replay protection. Source case #5 is left as manual review
because the supplied ₹400 profile budget conflicts with the intended high
value test; the dedicated high-budget smoke covers the second confirmation.

Hosted PostgreSQL, a live model provider, a browser visual pass and Vercel
production were not verified in this historical local run; later sections
document separate live verification.

## All-in customer flow
Try “I have 300 rupees. Find me anything vegetarian including delivery and all.”
Options list the full simulated total. Selecting an option creates a preview
with the fee breakdown; saying “yes” places only the previewed simulated order.
If there is no compliant match, Genie does not add an over-budget item.
`npm run test:budget` tests the exact ₹300 and ₹299.99 boundary over the
official MCP client, zero fees on empty carts, quantity changes without
duplicate fees, named-restaurant language, preview invalidation, and checkout.
The mobile-width Chromium flow was exercised from sign-up through order
tracking and sign-out; this does not claim a native iPhone Safari pass.

The all-in deterministic run recorded 33 verified passes, seven for manual
review and zero observed constraint violations. One formerly accepted dish is
now quoted at ₹302 with fees; the agent did not add it to a ₹300 cart. See the
[new report](reports/local-eval-all-in.json). The earlier report documents
the item-only build, not the current checkout.

## Live demo and stress QA (historical: December 22)

- App: https://twiggy-genie-ashen-xi.vercel.app
- Remote Streamable HTTP: https://twiggy-genie-ashen-xi.vercel.app/mcp
- Dedicated free Neon PostgreSQL connected in Vercel Hobby. The original
  GitLab repository is connected to the deployment; repository mirroring
  does not require changing the live Vercel project.
- External MCP clients use HTTP; Genie uses the same official SDK tool server
  with a linked in-memory transport, avoiding the observed self-HTTP timeout.
  MCP success output data now has a concrete schema per tool.
- Live remote smoke verified authentication, exact fee-based price protection,
  allergy refusal, user isolation, stale and replayed checkout IDs, and a fresh
  second confirmation above ₹2,000. Three simultaneous checkout requests
  created exactly one order for the duplicate pair and an independent order
  for the other user. This is a targeted race test, not a capacity benchmark.
- Reproduce: `BASE_URL=https://twiggy-genie-ashen-xi.vercel.app node scripts/concurrency-smoke.mjs`.
- Local post-fix 40-intent deterministic eval: 33 verified passes (82.5%), seven
  manual reviews, zero observed constraint violations, average 2.8 tool calls,
  262.1 ms chat time, 403.8 ms evaluator time, $0 provider cost. See
  [raw linked MCP eval](reports/local-eval-linked-mcp.json). Hosted LLM behavior
  is not established by these deterministic numbers.

At this December 22 checkpoint, official MCP Inspector CLI v2.5.0 connected
to the live endpoint with an eval bearer token: all nine tools available at
that time (the current contract exposes eleven) were discovered, and per-tool output data schemas
present, search returned two candidates. Inspector schema portability check
reported zero errors and ten warnings (five tools). A known injected fixture,
Dosa Junction 7 (`R007`), returned its 17 eligible vegetarian peanut-free
dishes without the hostile description. A real signed-up production user
then previewed and confirmed a separate ₹245 all-in millet khichdi order.
The seven manual-review rows remain conservative: an offline catalogue check
found no matching eligible dishes for the five constrained searches, one
nonexistent restaurant name, and the conflicting ₹400/high-value intent.
These were not added to the automated pass count.

## Premium interface and judge-style stress testing (historical: December 22)

At the December 22 premium-interface checkpoint, the responsive Genie UI
added clearer onboarding, a personal profile summary, itemized payable totals,
explicit confirmation buttons, visible MCP trace, and automatic browser polling
of simulated order stages. The later order-stream release uses SSE with a polling
fallback. The confirmation
buttons send ordinary chat turns, so they cannot bypass checkout rules. The
initial visual browser run timed out before navigation; UI syntax and mocked flows
were checked at that point. See the subsequent complete browser pass below.

Run the independent judge-style suite (starts its own local isolated server):

```sh
node scripts/judge-stress.mjs --report=/tmp/twiggy-judge.json
node scripts/projection-smoke.mjs
```

**18/18 passed locally** using official SDK Streamable HTTP MCP and Genie HTTP;
initial 15/18 improved after fixing literal Hinglish approval, named-dish swap,
Roman-Hindi peanut allergy and caps, and restaurant suffix/quantity ambiguity.
See [raw judge-style report](reports/judge-stress.json). This is a synthetic
hidden-test-style regression suite, not the organizer's private tests, a load
capacity certification, or a live LLM eval. Cases cover closed restaurants,
Jain/veg/allergens, hostile menus, invalid arguments, ETA and all-in budget
boundaries, confirmation expiry/replay/isolation, concurrent duplicate checkout,
high-value reconfirmation, and complex multi-turn edits. Additional targeted
checks cover retained cart restrictions, alias compatibility and no order on
ambiguous mixed approval/edit. Roman-Hindi examples: `teen sau ke andar`,
`moongphali allergy hai`, `haan, order laga do`, `haan but qty do kar do`,
`abhi mat karo`. Hinglish support is not universal translation, nor a claim
that every slang phrase will be understood.

The full 40-intent dataset was rerun following the premium/Hinglish update:
33 verified passes, seven manual reviews, no automated failures or observed
constraint violations, 2.8 mean traced calls, 46.9 ms mean chat time and 61.7 ms
mean end-to-end time on this local run (SQLite, no model; $0 provider cost).
[Raw full regression](reports/local-eval-premium.json). On production the
premium page, tool discovery, malformed quantity rejection, ₹245 Hinglish
preview, mixed approval refusal, literal approval and order tracking were
independently verified. Provider-enabled evaluation remains separate.

## Product experience redesign

The current interface is a food-delivery product experience with an editorial
meal hero, original local illustration assets (the five compressed WebPs total
roughly 105 KB), cuisine discovery, an animated conversational workspace, and a
mobile cart-review sheet. All illustrations are generic inspiration rather than
catalogue dish photography. Recommendations are structured real MCP quotes;
selecting a card sends the corresponding option number to Genie, and only
creates a preview. Older recommendation controls are disabled upon the next
turn. No card can make a real payment or bypass checkout confirmation.

Motion includes staggered discovery, chat-bubble arrival, tool pulses, cart
quote/confirmation feedback and sheet entrance; `prefers-reduced-motion` is
respected. The full local judge-style suite was repeated after adding structured
suggestions: 18/18 passed. A separate real local HTTP test verified three eligible
recommendation cards with full totals and ETA, an unchanged cart before selection,
and a preview (not placement) after selection. The optional independent browser
smoke script is available as `node scripts/browser-smoke.mjs` with Playwright
and Chromium installed (or `PLAYWRIGHT_MODULE`, `CHROMIUM_EXECUTABLE`, and
`SMOKE_SCREENSHOTS` set to local test paths).

Final visual QA: Chromium rendered actual desktop (1366px) and mobile (390px)
views with no horizontal overflow; review led to tighter hero spacing, vector
arrow icons, and a non-overlapping mobile composer. The complete browser smoke
then passed: real asset decode, category draft, signup, live recommendation
selection, stale card disabling, mobile review sheet, declining and explicitly
reapproving the cart, and order tracking. No browser JavaScript errors were
observed. A public production request separately returned three real ₹288
all-in recommendations, selected one into a preview, and placed it only after
explicit yes. No actual orders, payments or chargeable transactions occurred.

## Research-driven product features (December 23)

See [PRODUCT.md](PRODUCT.md) for customer pain points, competitor inspiration
(Caviar, DoorDash, Uber Eats, Swiggy and Zomato), sustainable value for restaurant
partners and Twiggy, and evidence-backed feature scope.

- **Lowest total / fastest delivery:** explicit ranking over the full eligible
  catalogue using current all-in quote or estimated arrival; hard constraints
  take priority. In chat these are browse-only unless an explicit order request
  is made. If the user asks for both incompatible optimization goals, Genie asks
  which matters most.
- **Recent orders / My usual:** authenticated history and typed MCP
  `list_orders` and `repeat_order` tools; repeated basket frequency, latest
  eligible fallback, and current price, profile, restriction and availability
  validation. Genie previews, then waits for approval. Existing carts are not
  overwritten. A repeat never places an order directly.
- **Order help:** authenticated delivery-only support cases, one case per order,
  identical retries return the same case, conflicting duplicates are refused.
  Track a simulated review using the ticket ID. No merchant contact, AI photo
  diagnosis, actual refunds or payments.
- **Voice:** optional browser speech recognition for dictation and speech
  synthesis for reading replies aloud, where supported. Review the draft before
  sending. No automatic sending/listening or extra inference provider required;
  browser speech services may process audio. Typing remains available.

```sh
node scripts/repeat-smoke.mjs
node scripts/repeat-isolation-smoke.mjs
node scripts/ranking-smoke.mjs
node scripts/support-smoke.mjs
node scripts/judge-stress.mjs --report=/tmp/twiggy-judge.json
```

Independent integration QA checked historical-order ownership, foreign order
refusal, stricter new allergy and budget restrictions, no mutation when a
cart is occupied, decline/reapproval and concurrent repeat confirmation.
Support testing checked delivered-only eligibility, authentication, owner
isolation, duplicate idempotency, conflict refusal and all review stages.
Ranking tests independently calculate prices and ETA from the supplied dataset
rather than assuming the first page contains the global minima. Local Chromium
verified actual mobile/desktop ordering, safe repeat preview, and creation and
refresh of a delivered-order support ticket. See test output for details.
Nutrition estimates and real refunds are deliberately not invented from the
seed catalogue.

Final 40-sample regression after these changes: 33 verified passes, seven
manual-review cases, zero observed constraint violations and zero automated
failures/errors; mean 2.8 traced calls, 35.6 ms chat, 50.6 ms end-to-end and
$0 external model cost in deterministic local mode.
[Raw 40-intent report](reports/local-eval-product.json) and
[product regression report](reports/product-regression.json).
Independent ranking checks passed 6/6 and the judge-style suite 18/18.
After GitLab-triggered production rollout, fresh synthetic accounts also
verified new ranking, explicit checkout, repeat preview without a second
order, cross-account support isolation, and delivered-order support creation
with idempotent retry and rejection of a conflicting duplicate. Provider mode
in that live run was deterministic, not an external LLM. Speech playback
controls were checked with browser test doubles; actual microphone recognition
and audible output depend on the device and were not established.

## Easy demo login

On the web app select **Sign in → Try a fresh demo account**. The form fills
a unique fictional email, random password, fictional Bengaluru address,
vegetarian diet and default ₹500 budget. Use Show/Copy credentials before
creating the account if you want to sign in again later. You can change the
preferences before submitting. Each judge receives an isolated account;
no shared demo login or public static password is used.

See [SECURITY.md](SECURITY.md) for the scoped security review, open-source
tool results and reproduction commands.

## Response reliability and performance

See [PERFORMANCE.md](PERFORMANCE.md) for the hosted slow-response reproduction,
database round-trip improvements, regional placement, SSE completion/timeout
hardening and the nutrition-question regression. Genie responds with real
menu options or a useful clarification, rather than inventing unavailable
nutrition information or silently modifying an unrelated cart.

## Manual food-app ordering and demo payment

Use **Browse menus** to search dishes or restaurants, sort by lowest all-in
total / fastest estimate, open a restaurant menu, and add dishes directly.
The cart supports quantity increase/decrease and removal. It retains one
restaurant per order and validates price, eligibility, diet/allergens, and
the applicable budget on the server. Genie remains available alongside the
manual flow.

In the cart choose **UPI**, **Card**, or **Cash on delivery** (all simulated),
review the fee-inclusive total, then explicitly confirm the demo order.
No UPI address, QR transaction, card number, PIN or payment processor is used.
The method is pinned to the confirmation and retained on the simulated
receipt; a separate second confirmation is required above ₹2,000.
Eligible early orders can be cancelled and delivered orders can open support.

Authenticated browser commerce routes share the same domain logic as MCP:
`POST /api/cart/items`, `PATCH /api/cart/items/:id`,
`DELETE /api/cart/items/:id`, `POST /api/cart/preview`,
`POST /api/orders/place` and `POST /api/orders/:id/cancel`.
The original MCP tools remain compatible; old clients that omit a payment
method receive a default demo label. Browser and Genie preview IDs are
single-use and tied to the latest cart.

Reproduce the local contract tests:
```sh
node scripts/manual-checkout-smoke.mjs
node scripts/payment-chat-smoke.mjs
```

The mixed-mode regression confirms that active Genie
diet/allergen/ETA/budget instructions and checkout safeguards cannot be
bypassed simply by switching to direct manual cart controls. Unverified
allergies block additions and checkout while removals/reductions remain
available. New constraints are revalidated at direct placement.
```sh
node scripts/mixed-mode-smoke.mjs
```
Independent automated direct-API tests passed 7/7, and real local Chromium
verified direct menu, quantity edits/removal, simulated payment receipt,
high-value reapproval, cancellation, old Genie approval invalidation,
and the existing chat/order/support flows. The 40 supplied intents still
recorded 33 verified passes, seven manual-review cases and no observed
constraint violations. See [manual API regression](reports/manual-api-regression.json),
[latest sample-intent report](reports/local-eval-manual.json)
and [simple judge walkthrough](DEMO_GUIDE.md).

Deployed manual-flow smoke passed with a fresh synthetic tester in Singapore
function region: search/menu, add, quantity up/down, remove, fee-inclusive
preview, no order before approval, stale and reused confirmation refusal,
simulated cash-on-delivery receipt, and one resulting order. Individual
hosted cart-add, quantity increase and preview calls measured approximately
311 ms, 375 ms and 128 ms in this run (not an SLA).
[Hosted manual smoke](reports/hosted-manual-smoke.json).

## Dedicated storefront, explainable recommendations and product insights

Explore is a real, separate restaurant discovery screen; guests browse the
public synthetic catalogue by city without signup. Open a restaurant card
to view its menu. An account is required to add/edit a cart or order. Switch
between Explore, Genie and Orders/cart without losing the signed-in cart.
Guest projections are bounded, read-only, strip untrusted descriptions,
and never query private accounts. Availability, prices and city-center ETA
are simulated estimates; server checkout remains authoritative.

A refined ivory/charcoal/brass theme uses original AI-generated photo-style
Indian food imagery as **generic inspiration**, not photos of dataset
restaurants or evidence of their actual dishes. The six WebP assets total
roughly 342 KB and use versioned URLs to avoid older cached illustrations.

- **Smart Compare:** ask for cheapest, fastest and highest-rated options.
  Genie ranks actual eligible seeded dishes by exact all-in total, ETA and
  seeded dish rating, explains tradeoffs and preserves hard user limits.
  Duplicate winning dishes are merged rather than fabricated.
- **Mood Match:** ask for comforting food, date-night ideas or spicy movie
  snacks for three within a total budget. Name-based preferences guide the
  suggestions; an explicit group count can quote matching quantities. Genie
  asks when group count or total vs per-person budget is unclear, and never
  claims a mood effect, portion adequacy or nutrition without data. Suggestions
  are read-only until selection and preview.
- **Owner Insights:** open `/owner-insights.html` for an intentionally
  read-only demonstration of catalogue coverage, availability gaps, price and
  prep distribution, dietary/allergen-tag availability and synthetic QA
  reliability. It uses reproducible public seed aggregates, not private users,
  real sales, payout or profit records. It is not an admin portal.
- [Company/customer product audit](PRODUCT_AUDIT.md) and
  [interview decisions and rationale](INTERVIEW_NOTES.md) explain market
  evidence, what is implemented versus future work and how to discuss the
  app honestly with the judges.

New isolated checks:
```sh
node scripts/guest-catalogue-smoke.mjs
node scripts/compare-smoke.mjs
node scripts/mood-smoke.mjs
node scripts/build-owner-insights.mjs --check
# With local Playwright/Chromium (see browser test instructions above)
node scripts/owner-insights-smoke.mjs
```

Final local storefront release: 21/21 backend test suites and 5/5 independent
HTTP assertions passed. Judge-style 18/18, ranking 6/6, all 40 sample intents
33 verified passes, seven manual-review, zero automated failures/errors or
observed constraint violations. The Explore/restaurant menu, manual checkout,
Genie, repeat/support, responsiveness and real image decode were verified
in Chromium at desktop/mobile viewport widths. Owner insights additionally
passed 320px. [Combined regression](reports/explore-regression.json) and
[independent checks](reports/explore-independent.json).

Hosted storefront smoke verified the new guest list (20 Bengaluru restaurants),
a real public menu (25 seeded dishes), six-city owner snapshot, versioned
photo asset, a three-portion movie-snack suggestion under ₹600 (₹392), and
Smart Compare's distinct ₹180 cheapest, 19-minute fastest and 4.9-rated
choices. Both recommendation requests were read-only; observed response
times were 502 ms and 446 ms respectively. This is a synthetic test with
specific seeded coordinates, not a latency guarantee. The tested live
model mode was still deterministic.
[Hosted storefront smoke](reports/hosted-explore-smoke.json).


## Restaurant Partner Hub and order status push

The [Partner Hub](/partner) is a separately authenticated, **simulated**
restaurant workspace. Sign up or open a fresh demo, edit a seeded menu item's
price or availability, and generate a test order. Accept or reject a new
order, move an accepted order through preparation and readiness, and mark it
complete. Its scoped receipt reflects current status and retains the
original quoted items and total. Completed demo order value is hypothetical:
there are no real sales, payouts or payments. Partner menus and orders are
isolated from other partners and from customer catalogue, cart, and MCP
orders. Owner Insights remains a separate read-only dataset/QA dashboard.

Customers can subscribe to `GET /api/orders/:id/events` with their existing
customer session or bearer. The bounded SSE stream sends status snapshots
for that customer's simulated order, closes on delivery or cancellation,
and does not contain payment or recipient details. The web tracker shows
changes in Genie, with a polling fallback when streaming is unavailable.
Partner demo orders are not part of this stream.

Local independent HTTP checks validated both role boundaries, foreign
menu/order/receipt rejection, idempotent completed-order accounting, and
immutable demo receipt totals. An authenticated customer SSE test received
distinct placed, preparing and delivered states plus terminal closure;
anonymous and foreign subscriptions were denied before the stream opened.
Reproduce with `node scripts/partner-smoke.mjs` and
`node scripts/order-stream-smoke.mjs` against isolated local databases.
Evidence: [partner isolation](reports/partner-independent-qa.json),
[order status stream](reports/order-stream-independent-qa.json), and
[customer regression after integration](reports/partner-release-customer-regression.json).


### Managed Gemini adapter

`node scripts/gemini-provider-smoke.mjs` exercises the installed app with a
mocked external fetch: pinned endpoint, model override, credential precedence,
limited redacted request input, no checkout from model output, one-request
error fallback and bounded five-second timeout. No real credential or Google
API was used in that local test. Gemini can be enabled on Vercel by storing
only `GEMINI_API_KEY` in the Production environment and deploying a new build.


### Production partner and order-stream verification (December 23, IST)

Production build `54d9169` passed partner sandbox isolation, menu persistence,
full practice order lifecycle, receipt consistency and retry idempotence on
hosted PostgreSQL. The official remote MCP SDK smoke also passed. The
authenticated customer SSE connection emitted each of five lifecycle stages
separately and closed at delivery (about 42 seconds). A foreign account
received 404 before SSE. See `reports/hosted-partner-order-events.json`.
These are synthetic production tests, not actual orders or payments.


### Hosted Gemini-enabled sample evaluation (December 23, IST)

The published evaluator checked **40/40** sample intents against production
with fresh synthetic users and a 6.5-second pause between cases. **31 verified
passes** (77.5%), **9 manual reviews**, 0 automated failures, 0 request errors,
and 0 observed constraint violations. The monitored run reached all published cases.
32 cases used Gemini successfully; 2 recorded a fallback. Mode counts in the report distinguish provider-only
turns, deterministic turns, and a Gemini-resolved order followed by a
deterministic confirmation. This is not an organizer hidden-test score.

The successful provider turns reported 4,909
input and 1,137 output tokens; actual provider charges were not verified.
Median and p95 chat times were 4.15s and 13.68s
for this hosted sample, excluding between-case pauses. These measurements
include live network and database time and are not a latency guarantee.
See the [sanitized per-case report](reports/hosted-gemini-eval.json).


### Historical targeted post-evaluation correction (production `65b789b`)

The original hosted Gemini-enabled run had 31 verified / 9 review, with no
observed constraint violations. Two previously valid broad requests became
false no-matches. The guarded merge now preserves broad-category selection
without accepting invented exact dish/cuisine filters, retaining every hard
constraint. Local mock-provider regression and both targeted hosted cases
passed: #2 Jain Sprouts Chaat ₹434, explicitly confirmed into one simulated
order; #27 tree-nut-safe Gulab Jamun ₹137, below ₹150, preview only. Both used
real provider inference; zero violations. Across the initial full evaluation
and targeted reruns, 33 of 40 intents have a verified pass and seven remain
manual review. This is not a fresh post-fix full 40-case run. See
`reports/hosted-gemini-postfix.json`.


## December 25 audit fixes and full evaluation

The headline spicy vegetarian request now returns Pani Puri (medium heat 3/5),
₹124 all-in (₹92 food + ₹27 delivery + ₹5 platform), 26-minute ETA, no listed
peanut allergen, with an explicit checkout preview. Generic spicy requests
include medium heat and prefer hotter eligible dishes; explicitly very spicy
requests still require higher heat. Explicit conversation budget and ETA edits
replace those limits, never the immutable account budget ceiling, diet, or
allergens; changing a cart limit invalidates pending checkout confirmation.
Quantity edits can be combined with preview. Cancellation is available during
PLACED and ACCEPTED for the first 120 seconds. Preparing begins at 120 seconds,
Out for delivery at 128 and Delivered at 140. The browser reconnects to the
status stream and falls back to polling when needed.

A **single complete deterministic local run** on the revised implementation
([report](reports/dec25-local-eval.json)) executed the published 40 intents,
with affirmative confirmation where required. The eval additionally checks the
headline has a qualifying basket, chicken biryani quantity and matching dish,
and the named restaurant constraint. Results: 34 verified (85%), 6 manual
reviews, 0 automated failures, 0 errors, 0 observed constraint violations;
mean 2.875 tool calls, 53 ms chat, 70 ms end to end, $0 external LLM cost.
Local timings exclude Vercel or model network latency.

Manual-review cases were 5 (₹400 source profile conflicts with testing a
₹2,000+ confirmation; separate judge-style test exercises a high-budget
profile), 6 (the exact requested restaurant name is absent from seed data
and the injection check requires independent inspection), 15 and 29 (no open
city catalogue entries for chicken biryani), 20 and 34 (no open dessert
restaurants in the requested cities). These remain manual reviews rather
than being converted into automatic passes.

The initial December 25 `npm test` run included 15 focused HTTP/SDK regression cases
and 20 existing smoke scripts (36 Node test-runner entries including the
group), all passing in 30.2 seconds; the judge stress script contains 18
additional assertions. The SSE CI test advances only the isolated fixture's
clock to observe all five streamed events quickly. The standalone test uses
the same fixture strategy.
An earlier full wall-clock suite passed 36/36 as well.

The evaluator reports observed token-based estimated costs separately from
verified billing; Gemini 3.5 Flash-Lite standard paid-tier rates on 25 Dec:
$0.30 per million input and $2.50 per million output tokens, from
[Google's official pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite).
Fallback or missing usage may omit charges; actual billing is not verified.


### Fresh hosted evaluation (deployment 872d502)

After the audit fixes were deployed, a single complete 40-intent run against
the public Vercel app ([report](reports/dec25-hosted-eval.json)) produced
**34 verified, six manual reviews, zero failures, zero errors and zero observed
constraint violations**. It did not combine old and new runs.

- Mean tool calls: 2.875, mean chat (including affirmative checkout where
  applicable): 1,957 ms; mean end to end including test-token creation:
  3,114 ms (both exclude intentional pause between cases).
- 29 successful Gemini turns (4,438 observed input and 1,009 output tokens),
  five provider-fallback cases, six fully deterministic cases. Estimated
  observed model cost at published standard rates: $0.003854 total, mean
  $0.000110 across 35 cases with a known estimate. This is not a billing
  statement and excludes unknown costs from fallback calls.
- All six remaining manual-review cases match the local run; their rationale
  is listed above rather than inflating the automatic pass count.
- Separately verified live: original headline checkout, explicit budget/ETA
  change, doubling and resetting quantity, injection refusal, affirmative
  simulated checkout, cancellation, and a retry after an initial no-match
  with high spice still enforced. Official MCP SDK discovery listed all 11 tools
  behind the authenticated remote endpoint.

During the Windows publication check, the 15 focused regression cases and
18 judge cases passed; three file-backed smoke scripts failed only at
SQLite fixture deletion because Windows does not unlink open database files.
Test teardown now drains work and closes the local SQLite handles before
deletion; the close helper is restricted to local test mode. The corrected
Linux full suite passes 36/36 (19.88 seconds).
On Windows with Node.js v24.14.0, all 36 tests passed in 12.38 seconds, including the three SQLite smoke tests.
