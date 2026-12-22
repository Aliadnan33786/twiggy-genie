# Twiggy Genie — interview preparation and product decisions

This record captures the project decisions, evaluation and product thinking
from the build discussions. It is intended for Adil to study and explain in
his own words, not a claim that every line was written without AI assistance.

## Opening pitch (30 seconds)

Twiggy is a simulated food-delivery marketplace with a conventional restaurant
storefront and an AI concierge. A customer can either browse a restaurant
and edit a cart manually or ask Genie in natural language. Both paths use
the same commerce domain, and remote MCP lets compatible outside assistants
use the same operation contract. We turn a vague craving into a verified
recommendation, but the code—not the language model—enforces allergy/diet,
full budget, availability, user isolation and checkout approval.

## Product decisions Adil raised

- Real users want to know whether **₹300 covers everything**, not just food.
  We use a shared pricing function for food + delivery + platform fee; exact
  payable amount is enforced on the server, including after quantity edits.
  Business hypothesis: trust and less checkout abandonment rather than
  surprise charges or forced upsells.
- Users should be able to **shop like a normal Swiggy/Zomato app**, not only
  type into chat. The separate restaurant storefront, restaurant menus,
  direct Add/+/-/Remove, cart receipt, mock payment and order screens are
  the result of this feedback.
- **Mood, people and occasion** help someone who doesn't even know what dish
  to search for: comfort food, movie-night snacks with friends, date night.
  Suggest a few real options and show reasons; for an explicit number of
  people use server-quoted quantities and group total, clarify ambiguous
  counts/budgets. Always respect profile and request limits. Don't claim
  emotional or medical effects, verified nutrition, or an actual shared
  checkout when those capabilities don't exist.
- **Think like both customer and operator.** A customer wants discovery,
  affordability, speed, control and easy support. An app owner wants fewer
  abandoned checkouts, repeat ordering, better relevant restaurant exposure,
  fewer duplicate support contacts, efficient delivery and new AI-channel
  acquisition. The separate owner insights demo uses actual catalogue
  aggregates and synthetic QA measures, not fabricated sales or customer data.
  The separate Partner Hub tests how a simulated merchant edits price and
  availability, handles its queue, and shows a receipt following that order.
  It demonstrates merchant workflow, not a real feed into the customer app.
- **High protein / low calorie** was explicitly discussed. The brief's
  supplied catalogue lacks recipes, portions, calories and protein values;
  the responsible choice is to show a limitation and suggest actual meals
  satisfying other preferences, not hallucinate macro data.
- **Photo-assisted complaint/refund** was considered. We implemented order-linked
  trackable support with duplicate protection. Real photo review, fraud
  decisions and money movement require evidence, consent and human review;
  a photograph alone cannot prove food safety or missing items.
- **Snappy feel** is not merely an animation. A real request took 11.179 s
  and made an unrelated cart preview. We measured it, noticed US function /
  Singapore database separation, moved the Vercel function, reduced DB trips,
  bounded streaming completion/timeout, and added immediate visible tool
  progress. Exact retest 4.518 s; cheapest search 0.624 s (individual observed
  network times, not a broad SLA).
- **Premium but realistic design** means a conventional restaurant app with
  separate navigation, restrained colors, real data, appropriate imagery and
  accessible responsive controls; not more decorative steps.

## Competitive evidence

- [Swiggy WhatToEat](https://blog.swiggy.com/news/swiggys-industry-first-whattoeat-feature-helps-users-order-food-attuned-to-their-moods-and-cravings/)
  confirms mood/craving-based decision fatigue is a real product need.
- [DoorDash Ask](https://about.doordash.com/en-us/news/ask-doordash) combines
  natural language, group size, budgets, dietary needs and past orders.
  Our differentiator is explicit server-enforced limits and explainable
  all-in alternatives in a simulated open MCP marketplace, not claiming
  to invent mood-based ordering.
- [Swiggy Food MCP](https://mcp.swiggy.com/builders/docs/reference/food/)
  documents a commercial tool server, including restaurant discovery,
  menus, payment options and tracking. Our 11 typed tools are the brief's
  narrower required interface plus history/edit/repeat.
- [Swiggy Guru](https://www.swiggy.com/corporate/press-release/say-hello-to-guru-swiggys-24x7-ai-business-partner-built-for-indias-restaurant-industry/)
  shows how owner insights and menu performance matter. Our operator demo
  shows catalogue quality/coverage and evaluation reliability; real
  profit, sales funnels and payout data require authorized production
  telemetry.
- [Swiggy FY26 shareholder letter](https://www.swiggy.com/corporate/wp-content/uploads/2026/05/Q4-FY2026-Shareholder-letter.pdf)
  discusses affordability and efficiency. Don't claim competitor-level
  growth or margin results from a simulation.
- [MCP Apps](https://blog.modelcontextprotocol.io/posts/2026-01-26-mcp-apps/)
  is a strong future extension: render interactive restaurant/cart widgets
  inside compatible external assistants. A shared group cart is future work;
  customer status already pushes simulator stages over authenticated SSE.
  Real courier and merchant events remain outside the demo.

## Technical and evaluation Q&A

**Why not trust an AI prompt for safety?** The model can misunderstand
language or be affected by untrusted text. The commerce domain checks
catalogue data, profile, cart and money in code. We omit hostile restaurant
descriptions from trusted tool input, and treat dishes as data, not instructions.

**Why MCP?** It standardizes discovery and invocation of account-scoped
commerce operations so the same backend can serve our web assistant and
other compatible clients. Tool schemas describe valid arguments and results;
the domain remains independent from the UI and model.

**Why confirmation IDs?** A preview produces a short-lived single-use ID
bound to the account and current cart version, the exact price breakdown,
and simulated payment selection. Edits invalidate it. High-value orders
require a second explicit approval. A retry or foreign account cannot place
the order. Both the chat and direct storefront share these invariants.

**What does the partner demo prove?** Partner sign-in is separate from
customer sign-in. Each workspace owns only its seeded menu and synthetic
orders. An accept/prepare/ready/complete transition updates the same scoped
receipt without rewriting its original quote. Finished simulated order
value is not actual revenue or a payout. Customer orders follow a separate
simulator, so partner actions do not mutate a customer or MCP order.

**What does live tracking mean?** A signed-in customer opens a bounded SSE
stream for their own order. The server sends distinct simulator states and
closes on delivery or cancellation. Invalid or foreign sessions cannot
subscribe, and the browser can fall back to polling. No courier geolocation
or real-time merchant feed is claimed.

**How do we decide ask vs act?** Explicit search/compare/mood questions
browse and show alternatives. Vague requests ask one useful clarifier.
Unsupported nutrition, allergies and sourcing restrictions don't get
invented checks. User selection stages a quote, but only an explicit
approval places it. A new direct edit invalidates old chat approval.

**Tell us a failure and fix.** Exact ₹300 initially meant item price in
some cases; one item became ₹302 with fees. We corrected the shared quote
and cap, tested the ₹300 / ₹299.99 boundary and refused out-of-budget baskets.
A different failure was slow/stale SSE and spelling in the user nutrition
question. We reproduced and measured, then fixed the region, query count,
end-of-stream handling and intent route.

**Results?** The supplied 40 deterministic intents have 33 verified passes,
seven manual reviews, zero observed constraint violations. 18 judge-style
tests passed; these are not the organizer’s hidden tests. Dedicated
ranking, security, cart/payment, repeat, support, browser and hosted
tests also pass in the documented runs. No actual users, revenue or
paid transactions are measured. Production has verified Gemini 3.5
Flash-Lite for intent extraction; direct checks, clarification and
confirmation may remain deterministic. Quote provider-backed measurements
separately from the earlier rules-only run. The hosted sample run recorded 31 verified passes and 9 manual reviews across 40 attempts, with 0 observed rule violations. 32 cases used Gemini successfully; 2 recorded a fallback. Actual charges are unverified.

**What would be measured in a real product?** Preview→placed conversion,
time to first valid quote, ordering frequency, repeat rate, acceptance
of recommendations, no-match rate by constraint, support ticket volume
and resolution time, cancellation rate, delivery cost/order, inference
cost/order and contribution margin. Evaluate before/after or A/B with
guardrail checks; never optimize profit by overriding an allergy or
hidden budget cap.

## Judge demo checklist

Start with the storefront, open a seeded restaurant menu, add and manually
edit an item. Switch to Genie, try a cheap/spicy request and a mood/friends
request; show transparent alternatives and tool trace. Review mock payment
and explicit yes, track and optionally cancel/support/repeat. Then show MCP
Inspector/client and owner insights as additional evidence. Use fresh demo
credentials; never expose actual authentication tokens. For submission the
brief requires a new public GitHub repository; GitLab is the working repo.


**Live model failure example:** The full 40-intent production run exposed two
false no-match responses (Jain lunch and dessert under ₹150). Broad category
requests could become unnecessarily exact dish/cuisine filters when the
provider supplied speculative keywords. Tightened the merge for clearly
broad requests while keeping every hard constraint, preserved named-dish
queries, and retested the same two cases on the live Gemini deployment.
Both passed, including ₹434 Jain lunch and ₹137 tree-nut-safe dessert.
No unconfirmed order or safety violation was observed. The original
40-case report remains unchanged and targeted reruns are separately saved.
