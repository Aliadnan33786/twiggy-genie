# Twiggy Genie: simple walkthrough for judges

## Try these in separate Bengaluru demo chats

- Send “200 रुपये में कुछ तीखा चाहिए”. Expand the tool calls to check spice and the all-in cap. Inspect the live cart before confirming.
- Ask for “cheapest, fastest and highest rated jain dish”. Compare fees, delivery time and rating. A dish can win more than once.
- Ask “show me spicy food in 30 minutes”, then “Snacks for movie night for 3 under 600”. Check the inherited limits. If offered, reply “relax those preferences”. Account restrictions remain active.
- With a ₹5,000 demo budget, ask “order 25 pani puri regular from urban junction 109 for the office party”. Verify quantity and variant. The first yes requires another confirmation. Cancel to avoid placing the simulated order.

## Problem in plain English

Make a Swiggy/Zomato-style simulated commerce service that an AI can operate
through the Model Context Protocol (MCP). A customer should be able to express
multiple needs in ordinary language rather than manually applying filters.
Twiggy's own Genie chat and an external MCP-capable assistant share the same
commerce logic. The challenge is not just UI or language recognition; the
backend must reliably respect safety, price and user authorization.

## Architecture

Browser (HTML/CSS/JS) → Express API / Genie → shared typed MCP tools →
commerce domain → SQLite (local) or Neon PostgreSQL (production).
External clients connect to remote Streamable HTTP `/mcp` with account-scoped
bearer auth. Vercel hosts the UI and API, Singapore function region near the
database. The original GitLab source and its chronological development
history remain intact. Any submission mirror should preserve that history,
subject to the organizer's eligibility instructions.

Data: 120 restaurants, 3,000 dishes, six cities, 40 published test intents.

## Try the demo

1. Open https://twiggy-genie-ashen-xi.vercel.app, select Sign in, then
   Try a fresh demo account. Copy the generated fictional credentials if
   you want to return; submit signup. Do not enter real personal data.
2. Start with the brief's example: "Find me something spicy, vegetarian,
   under ₹300 including fees, within 30 minutes, no peanuts." Review the
   candidate's spice level, exact all-in price, ETA and allergy information.
3. Try "Change the budget to ₹400 and make it within 40 minutes." Check
   that the prior diet, allergy and spice preferences are preserved. If no
   menu item meets the requirements, ask which preference could change.
4. Select a recommendation to create a preview, then try "make it two" or
   "keep it at one and preview my cart". Verify the exact new quote; do not
   place the order yet. Clear the cart before testing unrelated requests.
5. Ask "i need something under 400 with high protien and low caloeries".
   Genie discloses missing verified macro data and suggests actual menu
   alternatives within your other constraints. No auto-selection.
6. Use Browse menus for the non-chat path. Search a dish or restaurant,
   select Add, adjust quantity using plus/minus or Remove.
7. Choose demo UPI, card, or cash on delivery; review full total and confirm
   explicitly. No actual credentials, payments, or real deliveries.
8. Keep the tab visible. The order card and Genie thread receive the simulated
   stage updates without asking for a refresh. The current simulator delivers
   in about 140 seconds. Try saying “cancel” within the first two minutes,
   before preparation starts. Let another reach Delivered and open its support case.
9. Try Recent orders → Repeat order, or ask "Order my usual." It rebuilds
   a cart at current prices and still needs confirmation.
10. Use voice dictation or Listen on a supporting browser; review the
    transcript before sending. Audio capability depends on the device.

## Try the restaurant desk

This is a separate sandbox. Use the customer's tab for a normal public menu
and open `/partner` on the same demo host in another tab when the latest build
is deployed (or at `http://localhost:3000/partner` under the default local port).

1. Select **Open demo workspace** for a fresh practice kitchen, or
   **Create workspace** with fictional restaurant details and a fictional
   email/password to test signing out and back in. Your customer login is not
   a partner login.
2. On **Order queue**, select an existing New order or **Create practice order**.
   Accept it, start preparation, mark it ready, then complete it. A fresh New
   order can be rejected instead. Invalid stage jumps are not accepted.
3. Choose **Preview receipt** to see the same practice order's status, item
   quantities, order total and timeline. The receipt is a read-only view inside
   this desk, not a second customer account, payment or delivery.
4. Under **Menu management**, edit a list price or turn off availability, then
   save. The practice menu updates; existing practice order prices are
   unchanged. New practice orders only use available items. Try refreshing the
   customer tab: the public seeded catalogue and ordinary customer simulation
   are unchanged.
5. Return to **Overview** for counts and completed practice-order totals.
   These are simulated amounts, not real sales, settlements or profit.

## Original eight required MCP tools

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`,
`preview_order`, `place_order`, `track_order`, `cancel_order`.
Additional typed tools: `update_cart`, `list_orders`, `repeat_order`.
Get a fresh test bearer with `POST /api/eval/token` as shown in
[the MCP client instructions](README.md#mcp-inspector-and-evaluator).
MCP Inspector and the official SDK have been exercised against the live
endpoint. Claude Desktop supports private custom request headers per its
documentation; native ChatGPT OAuth integration has not been implemented.
Never put an active token in public screenshots or a README.

## Explain the three important judge questions

**Why does the confirmation ID live in code?** The backend binds it to
the authenticated user, latest cart version, exact fee breakdown and
expiry; it's single-use. A cart edit or new quote invalidates it.
Above ₹2,000, a separate second confirmation is mandatory. The mock
payment label is pinned to the preview. Neither the model nor a guessed
"yes" can create an order without an active valid quote.

**How does Genie ask versus act?** It recognizes intent and constraints,
uses read-only tools to browse, and asks a clarifying question if details
are missing or unverified. It can stage a cart preview but only the user's
explicit affirmative advances checkout. All hard rules execute in commerce,
not in a prompt. The optional external LLM extracts intent; deterministically
enforced tool actions remain authoritative. Production Gemini 3.5 Flash-Lite
was verified using real provider token counts. Clear authorization and safety
checks remain deterministic, with a bounded fallback when inference fails.

**An eval failure and fix?** The all-in fee upgrade revealed a dish was
₹302 when the user capped ₹300. The older item-price-only logic could not
represent the full checkout budget. We now compare server-generated
all-inclusive totals, decline an invalid basket and report constrained
no-match cases honestly. A separate live slow-query case was the misspelled
nutrition request; we moved compute near the database, removed redundant
round trips, made SSE completion bounded, and recognized the request as
read-only with a truthful data limitation.

**Bonus tradeoff: why separate two order screens?** Customer delivery is a
timed simulation that emits authenticated SSE changes. The partner desk is a
separate manual kitchen workflow: stage buttons advance that workspace's
practice orders, and a paired receipt shows the same state. Mixing them would
let one demo kitchen edit the shared catalogue or mislead users about real
merchant fulfillment. A production connection would need shared, tenant-scoped
order IDs and a durable event log.

## Results and limitations

See README, SECURITY.md, PERFORMANCE.md and reports/ for verifiable
test details. The 40-intent deterministic run has 34 verified passes,
six manual-review cases and no observed constraint violations; it is not
a claim of passing the organizer's hidden tests. The 18 judge-style tests
are our synthetic regression cases. Voice and Hinglish are implemented. Customer
tracking now pushes five simulated delivery stages over SSE into the order
card and chat, with a polling fallback. All five stages were observed on a
previous 42-second simulator run; the separate partner API smoke passed
locally and on hosted PostgreSQL. The full production Gemini-enabled eval
completed 40 cases: 31 verified, 9 manual reviews, zero observed violations;
see the dated raw report and separate targeted post-fix checks in README.

Group links, weather-based suggestions, genuine nutrition data, real
restaurant integration and real refunds/payments aren't implemented. The external Gemini model is enabled and was exercised in production; actual
provider charges were not verified. Refer to the organizer for submission
repository eligibility; publication of source alone is not proof of
submission or acceptance.
