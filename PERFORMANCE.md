# Genie response and responsiveness investigation

Date: December 23, 2026 (IST).

## Reproduction

Actual hosted SSE request, using a new synthetic test user's Bengaluru veg
profile with ₹500 default budget and no declared allergens:

```
i need something under 400 with high protien and low caloeries
```

Baseline was HTTP 200, first headers 3.289 s, four tool events, final event at
11.174 s and total 11.179 s. It incorrectly built a Dabeli cart preview rather
than address nutritional intent. A subsequent hello took 5.033 s and a cheapest
search 5.981 s. These are individual observations, not p95 statistics.
The production response ID reported the serving edge in Mumbai and the
function in Washington D.C. (iad1), far from the project's Singapore database.

## Changes

- Set Vercel's single function region to Singapore (sin1), close to Neon,
  following [Vercel's regional configuration guidance](https://vercel.com/docs/functions/configuring-functions/region).
  The repository change is intended for the existing Hobby deployment and
  doesn't move the database or require a paid multi-region plan.
- Read-only MCP tools use an owned account snapshot instead of unnecessary
  write transactions; mutations still serialize and validate. Existing chat
  rows avoid a redundant insert and unchanged chat state avoids a write.
  Already-created PostgreSQL schema avoids repeating all DDL for every cold
  isolate. Keep pooled connections warm a little longer, and cache only
  public illustrations.
- SSE sends a real connected marker, periodic heartbeat and actual tool
  events. The UI finishes on the valid final event; it no longer waits for
  connection EOF. A 24-second client deadline restores input with a clear
  safe recovery path. Stopping waiting does not cancel or reverse a server
  action. There is no automatic re-submission of a checkout.
- Show immediate user message and meaningful actual tool progress, subtle
  short transitions, and slower-wait indication. Respect reduced motion.
  Avoid needless parallel history refreshes and background polling.
- Treat misspelled nutrition as a read-only request. The dataset provides
  dish labels/price/ETA but lacks per-portion calories and macros. Offer
  actual menu options under the other constraints, clearly label nutrition
  unverified and wait for the user to choose. No irrelevant cart preview.
- Provide useful help, catalogue and general food clarifications for vague
  queries; refuse to invent unverifiable dietary/sourcing details; preserve
  exact spending limits, allergy guards and explicit confirmation. Without
  an externally authorized model, this is a scoped ordering assistant and
  not a general-purpose chatbot.

## Local evidence

The browser regression intentionally keeps a stream open after a good final
event and confirms completion, tests a failed response, 24-second timeout and
order-safe stop; desktop/mobile and normal checkout flows passed in Chromium.
The exact typo regression covers all six supported cities, read-only pricing,
clarification, allergies/diet, and nutrition disclosure with no cart mutation.
Independent stream smoke tested a normal final event and a deliberately
unresponsive fake model service on localhost; the latter exposed a heartbeat
and deterministic fallback after the existing eight-second model timeout.
No actual model cost or real food/payment involved.

Reproduce:

```sh
node scripts/question-smoke.mjs
node scripts/chat-stream-smoke.mjs
node scripts/judge-stress.mjs
PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs CHROMIUM_EXECUTABLE=/path/to/chromium node scripts/browser-responsiveness.mjs
PLAYWRIGHT_MODULE=/path/to/playwright-core/index.mjs CHROMIUM_EXECUTABLE=/path/to/chromium node scripts/browser-smoke.mjs
```

Production latency must be measured after deployment separately from these
local loopback timings; cloud cold starts, user connection and provider calls
can change overall timing.

Integrated local run: 15/15 functional suites passed, including 18/18
judge-style tests and 6/6 ranking checks. December 25 local 40-intent evaluation: 34
verified passes, six manual-review cases, no automated failures, request
errors or observed constraint violations. Independent 5/5 HTTP checks
include exactly the user's typo, preserved pre-existing cart, signup/login,
general questions, normal terminal SSE, and a fake hung model that emitted
heartbeats and a final fallback in 8.2 seconds. Actual Chromium normal and
artificial streaming/recovery tests passed without JS errors.
See [raw response regression](reports/response-regression.json) and
[40-intent report](reports/local-eval-response.json).

## Hosted retest

The updated deployment returned Vercel response IDs with the Singapore
function region (sin1), via Mumbai edge. Repeated the same normal synthetic
requests:

| Prompt | Before | After |
| --- | ---: | ---: |
| Exact misspelled nutrition request | 11.179 s | 4.518 s |
| Hello | 5.033 s | 2.331 s |
| Cheapest vegetarian under ₹400 | 5.981 s | 0.624 s |

The nutrition request returned three actual budget-compliant alternatives
with a clear caveat, two tool events instead of four, and no preview/order.
[Raw hosted timing observations](reports/hosted-response-timing.json).
These are individual sequential network observations, not an SLA; cold
starts and traffic vary. All 15 functional suites and actual local browser
flows passed. The additional headless browser navigation to the public URL
returned a network error in that runner; do not claim a hosted browser pass
from it. Direct hosted SSE and region checks did succeed.
