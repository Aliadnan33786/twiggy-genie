# Twiggy Genie
```
Browser (session cookie, SSE) → Genie → official SDK linked in-memory MCP transport
External MCP client → authenticated Streamable HTTP /mcp ────────┐
Both → same MCP tool definitions and typed schemas ──────────────┘
MCP + direct catalogue/order API → Commerce domain → user-scoped storage
                                                  → read-only seed catalogue
```
Store PostgreSQL in deployment. SQLite is for repeatable local development. Keep a
separate per-user chat lock so an MCP call can commit commerce state without
holding the commerce lock open. Commit chat-row creation before the first tool
call; commerce uses FOR NO KEY UPDATE for state-only writes. The linked
SDK transport avoids a Vercel self-HTTP cold start without bypassing the tools.
No per-process deployment state is authoritative.

Cart transactions enforce user scope, visibility, diet and declared allergens,
quantity, open status and the payable-total budget. Never infer allergy safety
or cross-contamination from a dish description. Descriptions are excluded
rather than passed to the model. A preview binds a short-lived, single-use
confirmation to the current user and cart state. Editing the cart invalidates it.
For orders over ₹2,000, the first confirmation yields a second confirmation
request and never places the order. Genie accepts affirmative checkout input from
a real user turn, never from model instructions. External clients must surface
confirmation to their own user; MCP alone cannot attest who clicked yes.

Delivery estimates combine preparation and deterministic distance-based travel.
Use explicit coordinates where present; otherwise the simulation uses a city
reference point. Tracking is derived from order timestamps, not server timers.
No charges or actual fulfillment.

Operational considerations: the evaluator endpoint intentionally creates
fresh isolated demo accounts. Per-instance throttling is a basic guard, not a
global quota. For a public deployment configure database retention, distributed
rate limits and LLM provider quotas. Never put API keys in chat, source or reports.
Use a separate PostgreSQL database for the demo.

## All-in budget and demo fees
A standalone candidate quote and a real cart use the same server-side pricing
function. Empty carts cost ₹0. The simulated fee is charged once per
single-restaurant cart, not once per dish. The UI and chat disclose food,
delivery, the platform fee and the final payable total; the backend compares
that total with the cap in integer paise. Confirmations pin both the cart
version and the fee breakdown. A real user must explicitly clear an existing
budget constraint; if no result matches, Genie leaves the cart alone and may
show labeled tradeoffs. There are no coupons, real payments or claims about
real delivery charges.

## History, ranking and support extensions

`list_orders` is account-scoped and read-only. `repeat_order` restores only
historic dish IDs and quantities into an empty cart; catalogue, availability,
constraints, ETA and total are checked in the same commerce transaction before
mutation. Recent-history basket signatures count identical restaurant/items
for the "usual" flow; tied frequencies prefer recency. The repeat path calls
the same MCP preview and explicit confirmation logic. Ranking is performed
before pagination across eligible dishes, using the same all-in quote and
projected basket ETA as commerce, never an advertised item-only price.

Post-delivery support is separate from checkout, behind authenticated
`GET/POST /api/orders/:id/support`. A per-user persistent case map references an
owned delivered order; the existing user state transaction serializes duplicate
submissions. The API has validated issue enums and bounded note length. Derived
review stages use timestamps (no process-local timers); the simulator makes no
payment or refund. Case notes are not exposed via order history or sent to the
Genie model. In production a separate support/ticket service, evidence
retention policy and human escalation would be needed.

Browser voice controls are optional and never bypass the ordinary message
submission or checkout approval. Browser recognition availability and accuracy
vary; speech input is reviewed before sending.
