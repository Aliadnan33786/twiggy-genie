# Twiggy Genie: customer and business product audit

December 23, 2026 (IST). This is a hackathon-scale simulation, not an actual
food-delivery or payment company. See README and DEMO_GUIDE for the technical
contract and reproduction.

## What the organizers actually asked for

| Requirement | Implementation and evidence | Honest boundary |
| --- | --- | --- |
| M1 Authentication & profile | Isolated signup/login, fictional demo credentials, city/address, diet, allergy, default budget, private cart/order/support history. | Profile is captured at signup; account editing, address book, real OTP and OAuth are not full production features. |
| M2 Commerce backend | All 120 restaurants and 3,000 dishes seeded; filters, exact price/fees, prep+distance ETA, typed menu/cart operations, explicit mock checkout, simulator, early cancellation. Real restaurant browsing and direct UI cart actions. | Six real city names with seeded demo venues, no real merchant inventory, GPS, riders, payment processor, or delivery. |
| M3 MCP | Official Streamable HTTP SDK, authenticated per-user bearer, eight required typed tools, plus cart editing, history and repeat. Test-token contract, live SDK and earlier Inspector tests. | Native third-party clients must surface user approval appropriately; no production multi-tenant OAuth or partner marketplace. |
| M4 Genie | Multi-turn English/Hinglish requests, safe edits, read-only browse, truthful nutrition limitation, explicit checkout, real MCP trace. | Production verified Gemini 3.5 Flash-Lite for model-assisted intent extraction. Some requests intentionally take deterministic paths, and timeout/error can fall back. The model cannot approve or place orders. |
| M5 Server guardrails | Hard diet/allergy/budget/ETA, open restaurant and user checks; injection text stripped, cart-scoped expiring single-use confirmation; ₹2,000 second confirmation. Direct/cart and chat restrictions aligned. | No guarantee of real-world cross-contamination, no external hidden test leaks, not a production security certification. |
| M6 Evals | All 40 sample intents run with 34 verified/6 review/0 observed violation; 18 judge-style cases and separate ranking, auth, checkout, concurrency and browser checks. 40 hosted samples on December 25 yielded 34 verified and 6 for review with zero observed violations. [Evidence](reports/dec25-hosted-eval.json). | Must distinguish provider-backed eval from rules-only; organizer hidden tests are not known. |
| G1 Streaming/trace | SSE connected/heartbeat, observable actual tools and terminal result, frontend bounded recovery. | Streams tool events and a final result, not a live model-token transcript. |
| G2 Memory | Recent orders and "my usual" replay with current quote and confirmation. | Limited to this account’s order history, not universal personalization. |
| G3 Tracking | Authenticated order status SSE pushes distinct simulator stages into the customer tracker and chat; terminal status closes the stream, with bounded retry and polling fallback. Local HTTP confirmed ownership, status transitions, and stream closure. | Push carries simulated order status, not GPS, real courier events, or merchant order state. |
| Bonus | Speech input/read-aloud where browser supports it; Hinglish; support tickets. | Mood Match quotes group portions, but shared friend carts/links, weather personalization, verified calories, photo-based claim processing and actual refunds are not implemented. |

## What the customer wants

A real app needs more than a bot: selection, delivery location, search,
restaurant pages, direct item add, editable cart, price breakdown, trusted
checkout, tracking, repeat orders, support, plus an optional assistant.
The new Explore/restaurant view is deliberately separate from Genie so a diner
can shop manually or switch to the conversational path without losing cart.

## Real platform problems and how Twiggy addresses them

| Problem | Research signal | Twiggy solution | Company hypothesis (not measured uplift) |
| --- | --- | --- | --- |
| Too much choice; newcomers struggle to discover relevant food | [Swiggy Explore](https://blog.swiggy.com/press-release/find-your-next-favorite-dish-with-swiggys-explore-your-guide-to-new-flavours/); [Uber Eats generative recommendations](https://www.uber.com/in/en/blog/next-gen-restaurant-recommendation/) | Dedicated city-aware restaurant discovery plus Genie filters; compare real all-in price/ETA/rating, rather than opaque ranking. | More relevant discovery and conversion; lesser-known eligible restaurants receive exposure. Measure impressions to menu/cart/order conversion, time to first valid meal. |
| Costs become unclear; price-sensitive users abandon | [Swiggy FY26 shareholder letter](https://www.swiggy.com/corporate/wp-content/uploads/2026/05/Q4-FY2026-Shareholder-letter.pdf) discusses affordability, order density and delivery efficiency. | Exact total including fees ranked under the cap. Cart review shows the cost components; no surprise fees. | Higher trust and qualified checkout, fewer failures and complaints; compare conversion/abandonment and contribution per order without hiding charges. |
| Repeat shoppers spend time rebuilding the same cart | [DoorDash texting and usual orders](https://about.doordash.com/en-us/news/text-doordash) | History and safe "my usual" with current price/diet/allergen checks. | Less friction, possible higher repeat frequency; measure 30-day repeat rate and time to reorder. |
| Missing/wrong/damaged food and inaccessible assistance | [CCPA's Swiggy order](https://www.ccpa.doca.gov.in/checkuploaddocs.php?unique_id=&updocs=.%2Fuploads%2F1729844421-CCPA+Swiggy+Order+dated+16.10.2024.pdf); [2026 support reporting](https://www.moneycontrol.com/artificial-intelligence/comfortably-dumb-why-ai-support-at-swiggy-and-zomato-frustrates-users-article-13865995.html) | Owned order-linked support cases with a ticket and idempotency, clearly simulated review. | Reduced repeated contacts and duplicate claims; measure support contacts/order, resolution time and legitimate escalation outcomes. Real human review required if disputed or unsafe. |
| Restaurants have limited insights on operations and selection | [Swiggy Guru](https://www.swiggy.com/corporate/press-release/say-hello-to-guru-swiggys-24x7-ai-business-partner-built-for-indias-restaurant-industry/) offers partner funnel, menu and performance insights. | Read-only Owner Insights uses seed catalogue and synthetic QA. The separately authenticated Partner Hub lets a restaurant demo edit menu price/availability, work a synthetic order queue and read a receipt reflecting its current stage. | Learn where merchant adoption and order handling might improve. No linkage to customer orders or catalogue changes, no actual conversion, revenue or payouts. |
| New AI distribution channels need trustworthy commerce | [Swiggy Food MCP](https://mcp.swiggy.com/builders/docs/reference/food/) documents actual search, menus, payments and ordering; [DoorDash office ordering connector](https://about.doordash.com/en-us/news/doordash-ordering-connector) uses workplace AI. | Typed account-scoped tools; same commerce code for web and AI; expiring confirmation and server safety. | Incremental qualified orders through assistant discovery, potentially lower dependency on app acquisition. Measure channel conversion and tool success; don't assume uplift. |
| Customer expects quick, predictable feedback | [Zomato's Pulse engineering article](https://www.eternal.com/blog/pulse/) describes moving away from costly periodic HTTP polling for real-time updates. | Faster Singapore-region data path, observable chat SSE and authenticated simulator status SSE with recovery. | Less abandonment and repetitive status checks. Real delivery events require actual carrier infrastructure. |

The financial objective is not gross order value by itself. A real platform
would evaluate contribution after delivery, payment, funded offers, support
and inference costs, and track retention and restaurant partner outcomes.
Our simulator has no actual revenue/cost ledger, so the insights demo
does not invent sales, profit, real customers, or commissions.

## Ranked next-generation opportunities

1. **Explainable choice across cost, speed and rating** — immediate useful
   "wow": show cheapest, fastest and best-rated eligible options with why
   each ranks and exactly what trade-off the user makes. No nutrition claims
   or automatic purchases.
2. **Interactive MCP Apps widgets** — [official MCP Apps extension](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/)
   can render restaurant/cart controls inside compatible external hosts.
   Production Swiggy [documents widgets](https://mcp.swiggy.com/builders/docs/build/).
   This would be a strong future external-client demo; maintain the required
   typed contract first, and confirm host compatibility, consent and sandbox.
3. **Shared meal/group planning** — [DoorDash group and office meal ordering](https://about.doordash.com/en-us/news/doordash-ordering-connector)
   ties group preference and budget to an actual basket. Useful for roommates,
   offices and families: combine requests into one compatible restaurant/cart,
   per-person constraints, designated payer and one final approval. Shared
   links need scoped membership permissions, expiry, safety and concurrency.
4. **Verified nutrition / evidence-based support** — [Swiggy EatRight](https://www.swiggy.com/corporate/press-release/swiggy-launches-eatright-in-50-cities-offers-healthier-everyday-food-choices-to-users/)
   shows demand for healthy discovery. Add verified per-portion data from
   merchants before displaying calories/macros. A photo can assist evidence
   collection, but cannot establish food safety or guarantee a refund.
5. **Production merchant and courier integration** — the simulator already
   pushes customer status over SSE, and the separate Partner Hub demonstrates
   a merchant work queue. Linking those to real order/delivery events requires
   authorized merchant ownership, inventory, courier identity, and payment
   reconciliation. Don't fabricate a moving courier location or actual sales.

Prioritize a working end-to-end storefront, the explicit comparison flow,
and confirmed organizer-approved repository hosting and separately measured
provider-backed behavior above additional speculative features.


## Before submission versus after the hackathon

**Do first:** keep the tested production build available; publish the required
fresh public GitHub repo created after unlock (exclude secrets, use accurate
authorship), verify README/test-token and external MCP instructions, and record
a short end-to-end demo and interview story. Avoid spending remaining time
adding features that put mandatory safety or deployment at risk.

**Useful next:** account/profile/address editing with cart revalidation, genuinely
shared group carts with scoped guest membership and one designated payer, and
interactive MCP Apps in supporting external clients. Move merchants from the
training sandbox to actual shared tenant-scoped catalogue and order records
only after proper verification, permissions and auditing. Those are meaningful
steps toward a real service, not mandatory for the supplied challenge.

**Do not claim without data/integrations:** accurate calorie/macronutrient
counts, guaranteed allergy cross-contact safety, automated photo refunds, real
profit/payouts, live courier GPS, or paid order processing.


Historical post-eval targeted fix: both newly identified Gemini false no-matches passed
on the updated production build, taking verified coverage across the original
run and two targeted retests to 33 of 40, with seven manual reviews remaining.
See [targeted report](reports/hosted-gemini-postfix.json). This is not a new
full 40-intent run.
