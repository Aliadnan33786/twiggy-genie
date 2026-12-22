# Twiggy Genie: simple walkthrough for judges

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
database. GitLab is the working source repository. The brief explicitly asks
for a fresh public GitHub repository for submission.

Data: 120 restaurants, 3,000 dishes, six cities, 40 published test intents.

## Try the demo

1. Open https://twiggy-genie-ashen-xi.vercel.app, select Sign in, then
   Try a fresh demo account. Copy the generated fictional credentials if
   you want to return; submit signup. Do not enter real personal data.
2. Ask: "Show me South Indian vegetarian options under ₹500 including fees."
   Choose a recommendation. The cart is previewed, but no order exists yet.
3. Try "make it two" or "remove it." Check the new exact all-in quote.
4. Ask for a spicy meal under ₹300 and within 30 min, avoiding peanuts.
   If nothing fits, the agent refuses or asks which constraint could change.
5. Ask "i need something under 400 with high protien and low caloeries".
   Genie discloses missing verified macro data and suggests actual menu
   alternatives within your other constraints. No auto-selection.
6. Use Browse menus for the non-chat path. Search a dish or restaurant,
   select Add, adjust quantity using plus/minus or Remove.
7. Choose demo UPI, card, or cash on delivery; review full total and confirm
   explicitly. No actual credentials, payments, or real deliveries.
8. Watch simulated status progress. Cancel an eligible early-stage order;
   otherwise let a demo order reach Delivered and open its support case.
9. Try Recent orders → Repeat order, or ask "Order my usual." It rebuilds
   a cart at current prices and still needs confirmation.
10. Use voice dictation or Listen on a supporting browser; review the
    transcript before sending. Audio capability depends on the device.

## Original eight required MCP tools

`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`,
`preview_order`, `place_order`, `track_order`, `cancel_order`.
Additional typed tools: `update_cart`, `list_orders`, `repeat_order`.
Get a fresh test bearer with `POST /api/eval/token` as shown in README;
never put an active token in public screenshots or a README.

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
enforced tool actions remain authoritative. The hosted provider is not yet
verified; deterministic local and hosted flows have been tested.

**An eval failure and fix?** The all-in fee upgrade revealed a dish was
₹302 when the user capped ₹300. The older item-price-only logic could not
represent the full checkout budget. We now compare server-generated
all-inclusive totals, decline an invalid basket and report constrained
no-match cases honestly. A separate live slow-query case was the misspelled
nutrition request; we moved compute near the database, removed redundant
round trips, made SSE completion bounded, and recognized the request as
read-only with a truthful data limitation.

## Results and limitations

See README, SECURITY.md, PERFORMANCE.md and reports/ for verifiable
test details. The 40-intent deterministic run has 33 verified passes,
seven manual-review cases and no observed constraint violations; it is not
a claim of passing the organizer's hidden tests. The 18 judge-style tests
are our synthetic regression cases. Voice and Hinglish are implemented;
tracking is browser polling, not a server-pushed tracking channel.
Group links, weather-based suggestions, genuine nutrition data and real
refunds/payments aren't implemented. External free model setup and the
required public GitHub submission remain pending.
