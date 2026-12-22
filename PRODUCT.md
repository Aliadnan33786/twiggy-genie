# Twiggy product decisions: usefulness and sustainable economics

Research pass: December 23, 2026 (IST). This is a simulated ordering product,
not Swiggy or Zomato and not a real merchant/payment platform.

## Evidence and product response

| User need | Public evidence | Twiggy response / decision |
| --- | --- | --- |
| Know the real cost before committing | [LocalCircles consumer survey](https://m-www.localcircles.com/a/press/page/zomato-swiggy-food-delivery-survey); [Trivandrum discussion](https://www.reddit.com/r/Trivandrum/comments/1jbsbct) | Already enforced: item price, delivery, platform fee, total and explicit confirmation. No surprise fee, misleading discount or over-budget suggestion. |
| Find a meal without scrolling endlessly | [Swiggy search/filter discussion](https://www.reddit.com/r/chennaicity/comments/16zoy6d); [Caviar recommendation collections](https://developer.squareup.com/blog/caviars-food-recommendation-platform/); [Uber Eats recommendations](https://www.uber.com/in/en/blog/next-gen-restaurant-recommendation/) | Cuisine shortcuts, preference-aware Genie discovery and live catalogue options with comparable totals and ETA. Curated collections and concise visual hierarchy rather than endless results. |
| Order a familiar favorite faster | [DoorDash text ordering announcement](https://about.doordash.com/en-us/news/text-doordash); [Uber Eats recommendation engineering](https://www.uber.com/in/en/blog/next-gen-restaurant-recommendation/) | Recent order history and repeat-order memory. Re-quote using current catalogue and profile; never silently place an order. |
| Resolve missing, wrong or damaged food | [CCPA Swiggy order, October 2024](https://www.ccpa.doca.gov.in/checkuploaddocs.php?unique_id=&updocs=.%2Fuploads%2F1729844421-CCPA+Swiggy+Order+dated+16.10.2024.pdf); [Moneycontrol, March 2026](https://www.moneycontrol.com/artificial-intelligence/comfortably-dumb-why-ai-support-at-swiggy-and-zomato-frustrates-users-article-13865995.html); [Zomato restaurant partner terms](https://www.eternal.com/policies/online-ordering/) | Order-linked, trackable support case. Structured categories, notes and status; ownership and duplicate protection. Simulated review, not an actual refund or human escalation. |
| Filter high-protein or lower-calorie meals | [Swiggy Low Cal launch, driven by consumer feedback](https://www.swiggy.com/corporate/press-release/swiggy-unveils-low-cal-category-for-health-conscious-consumers/); [EatRight adoption](https://www.swiggy.com/corporate/press-release/1-in-9-orders-on-swiggy-now-an-eatright-order-as-healthy-eating-becomes-increasingly-mainstream/) | Strong future opportunity, but dataset has no portions, recipes, nutrition values or verified cooking methods. Never invent grams/calories or claim a health label. Dietary and declared-allergen filters already work. |
| A premium, calm interface | [Caviar premium positioning](https://merchants.doordash.com/en-us/products/caviar); [Talabat 2024 annual report](https://ir.talabat.com/wp-content/uploads/2025/04/20250404_Talabat-Annual-Report-2024-En.pdf) | Editorial imagery, clear type, curated food cards, clear mobile cart and progress. Keep actions useful and make motion secondary to the task. |

Reddit threads are qualitative examples, not representative population studies.
Company announcements are feature/strategy evidence, not independent efficacy
measurements. The design is original, inspired by patterns, not copied branding.

## Business and restaurant perspective

Swiggy's [May 2026 shareholder letter](https://www.swiggy.com/corporate/wp-content/uploads/2026/05/Covering-Letter_Letter-to-Shareholders_Signed.pdf)
discusses affordability, more ordering occasions, order density, advertising
and stronger delivery economics. Its [Q3 FY26 letter](https://www.swiggy.com/corporate/wp-content/uploads/2026/01/Q3-FY2026-Shareholder-letter.pdf)
also discusses average basket size and fleet utilization. [Eternal/Zomato's
Q3 FY26 letter](https://www.eternal.com/blog/q3fy26/) discusses food-delivery
profitability. These are reasons to pursue repeatable, efficient ordering,
not reasons to disguise fees or deprioritize users' restrictions.

- **Conversion and retention:** price and ETA certainty can prevent abandonment;
  memory reduces steps and encourages the next order. Measure preview-to-order
  rate, repeat purchase rate and time to a valid preview. Never assume uplift.
- **Lower variable costs:** route simple post-order issues into a structured
  case with order ID and category; prevent duplicate tickets and refund abuse.
  Measure support contact rate, resolution time and duplicates. In a real
  business, provide human escalation for disputed/unsafe food cases.
- **Restaurant and delivery efficiency:** a single-restaurant cart avoids
  multiple pickups and preserves one delivery charge. Ranking should honor
  availability/ETA; density and travel-cost improvements need real operational
  data. Track cancellation and pre-delivery failure rates.
- **Average basket value:** an opt-in compatible add-on within the existing
  all-inclusive cap could improve basket size without breaking trust. Do not
  add anything automatically or pressure customers to increase their budget.
- **Pricing integrity:** keep actual charges visible. A platform fee, merchant
  service fee, paid membership or sponsored listings may generate revenue in a
  real service; sponsored listings must be labelled and never override hard
  dietary, allergy, price or ETA constraints. No mock discount engine is needed.
- **AI cost:** deterministic protections and tool-first retrieval reduce unsafe
  actions and unnecessary model calls. Evaluate cost/order and latency alongside
  accuracy, with separate model-backed and rules-only reports.

Illustrative future unit economics:
`contribution/order = merchant service revenue + disclosed user fees + attributable ad/subscription revenue − courier cost − payment cost − funded discounts − support/refund cost − inference and other variable cost`.
Gross order value is not revenue or profit. Dataset lacks real commissions,
settlement, courier pay, processing costs, ads and refunds, so the app does
not report actual profit or present simulated fee collections as profit.

## Future scope

Nutrition requires attributable partner data per portion; photo-assisted support
needs consent, restricted retention, verified evidence, and human review. A
photo cannot establish allergen safety, food contamination, or conclusively
prove a missing item. Do not automatically approve refunds based on AI guesses.
Group meal planning, scheduled ordering and optional basket additions are
promising but should not jeopardize the contract or guardrail tests.
