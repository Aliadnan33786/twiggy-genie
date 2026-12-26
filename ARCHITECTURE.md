# Twiggy Genie
```
Browser (customer session cookie, streaming chat) → Genie → official SDK linked in-memory MCP transport
External MCP client → authenticated Streamable HTTP /mcp ────────┐
Both → same MCP tool definitions and typed schemas ──────────────┘
MCP + direct catalogue/order API → Commerce domain → user-scoped storage
                                                  → read-only seed catalogue
Customer order SSE → same account-scoped track_order lookup
/partner → partner cookie / API → separate partner accounts and practice orders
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
reference point. Customer delivery state is derived from stored order timestamps;
the SSE stream transports those states, not advances them. No charges or actual
fulfillment.

Operational considerations: the evaluator endpoint intentionally creates
fresh isolated demo accounts. Persistent fixed-window rate counters cap selected
API traffic, but do not replace gateway quotas, retention, monitoring or LLM
provider quotas. Never put API keys in chat, source or reports. Use a separate
PostgreSQL database for the demo.

## Data model and runtime trade-offs

Each restaurant has many dishes keyed by restaurant ID. The supplied catalogue
provides availability. A customer row owns profile, cart, pending approval and
order history in its state. Sessions reference that customer, and a separate
chat row holds conversation state per customer. Partner accounts and sessions
use separate tables. See [storage code](src/store.js).

Updating one customer state atomically simplifies cart and confirmation checks,
but serializes writes for that user and makes cross-order reporting harder.
SQLite keeps local tests self-contained. PostgreSQL shares durable state across
serverless instances. Timestamp-derived order stages avoid a background worker
but cannot reflect real courier movements.

## Customer live tracking

`GET /api/orders/:id/events` verifies authentication and order ownership before
opening a Server-Sent Events (SSE) response. The initial snapshot and subsequent
changes use the same commerce lookup as MCP `track_order`. Each `status` event
contains only the order ID and stage. The server rechecks the session before
sending another change. It reads the order on a roughly two-second cadence,
sends idle heartbeats and ends at Delivered, Cancelled, disconnect or a
52-second lease. No checkout transaction or DB connection is held open for the
stream's lifetime.

The order card and Genie thread consume the same events; the browser ignores
duplicates, backwards updates and events from a previous account or order.
The connection pauses in a hidden tab, closes on terminal status/sign-out and
falls back to bounded polling when streaming is unavailable. Manual refresh
remains available. This is actual SSE to the browser, backed by short reads of
a timed simulator: there is no courier feed, WebSocket, message broker or
durable event replay. Reconnects give the current state and can skip interim
updates; a real fleet integration would emit events from a durable order source.

## Restaurant partner sandbox

`/partner` is a separate simulated kitchen workspace with its own signup, login,
and a passwordless **Open demo workspace** option. The `/api/partner` API derives
the workspace ID from the authenticated partner session and never from an
untrusted client-supplied restaurant ID. Partner accounts and hashed session
tokens use dedicated `twiggy_partner_accounts` and `twiggy_partner_sessions`
tables in either PostgreSQL or SQLite. Registered partners have seven-day
sessions; one-click workspaces have 24-hour sessions and are pruned on later
rate-limited traffic once no session remains. Neither session can authorize the
customer or MCP flow.

Each workspace receives a copy of sample menu items from its city. It can edit
prices and availability, create practice orders, and progress its own queue:
New → Accepted → Preparing → Ready → Completed, or New → Rejected. A per-workspace
transaction serializes changes and makes a retry at the already-applied stage
safe. Orders snapshot their items and prices at creation; subsequent menu
changes affect only new practice orders. The **Preview receipt** is an
owner-authorized, read-only view of the same synthetic order, not a linked
customer account or live checkout. Completed practice order totals drive a
clearly simulated workspace summary, not real revenue or profit.

The isolation is intentional: restaurant edits do not change the seeded public
catalogue, customer carts, or customer order status. The owner's read-only seed
analytics are separate from both. A real merchant integration needs verified
onboarding, staff permissions, audit logs, and a production catalogue/order
handoff contract before the kitchen can act on a real customer order.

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
