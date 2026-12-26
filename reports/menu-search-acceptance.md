# Final hosted acceptance

Runtime [6b75053](https://gitlab.com/adilnajeem678/twiggy-genie/-/commit/6b750532bf643cd0ad65bac1d33b5d35aa155d89) on [Vercel](https://twiggy-genie-ashen-xi.vercel.app). Clean headless Edge and HTTP checks used isolated fictional profiles. All orders, payments, partner menus and support reports were simulations.

| Feature | Result | Evidence |
| --- | --- | --- |
| Mood Match | Pass | In Bengaluru, a vegetarian profile excluding dairy used the Date night and Comfort food buttons. Two-portion date options were Chole Bhature ₹410, Veg Hakka Noodles ₹497 and Veg Manchurian ₹497. The comfort search found three rice dishes at ₹226–269. Mumbai also returned three choices per theme. |
| Sweet cravings | Pass | With dairy excluded, “Craving something sweet” offered only Peanut Chikki at ₹146. The chat disclosed the single match and left the cart empty. This contains peanuts. The regression suite separately tests excluding both dairy and peanuts. |
| Party and movie | Pass | “Party with friends” clarified the split. Three people at ₹200 each led to a ₹308 Vada Pav preview. Ten portions previewed at ₹952. With a peanut exclusion, spicy and 30-minute preferences blocked movie snacks. Genie offered to remove just the ETA. Explicit consent returned one spicy pick. |
| Explorer | Pass | All 15 results for dosa contained dosa in the dish name. The restaurant field independently opened Urban Junction 109. Its menu added one Pani Puri, increased to two (₹184 subtotal), decreased and removed it. Sorting dish results by lowest total showed the ₹124 quote. |
| Light and Smart Compare | Pass | The ₹250 search returned distinct Dabeli, Bhel Puri and Pani Puri. The subsequent Jain comparison disclosed dropping the earlier cap. Fruit Custard was ₹146 and faster Rava Upma cost ₹439. A closed restaurant request identified Spice Junction 13 as closed without a substitution. |
| Hindi and meal boundaries | Pass | The Hindi ₹200 request previewed a ₹154 meal. After removal, 25 Regular Pani Puri from Urban Junction 109 previewed at ₹2,332. One yes only requested reconfirmation. Cancelling dismissed checkout. The earlier [boundary test](round5-acceptance.md) also exercised second approval. |
| Signup, live cart, tool trace | Pass | Initial and consecutive signup succeeded without the obsolete session message. Hindi preview populated the desktop cart. The expanded trace showed the cart lookup and result without sensitive labels. Local tests check the argument allowlist. |
| Mobile | Pass | Browser checks found zero horizontal overflow at 1366×900, 390×844, 500×800 and 390×667. Mobile cart sheets opened and closed, and the composer had about 73 px clearance. |
| Budget and mock payments | Pass | ₹123 blocked a ₹124 order. The exact ₹124 cap allowed mock UPI. Simulated card and cash orders each placed at ₹124 and were cancelled early. |
| Live tracking | Pass | The SSE client reconnected across bounded streams and observed Placed, Accepted, Preparing, Out for Delivery and Delivered at normal simulator speed. |
| Support and isolation | Pass | After delivery, a simulated missing-item ticket was created and retrieved by its owner. Another user received 404 for order, event stream, support read and support write. |
| My usual | Pass | The delivered meal was quoted again at ₹124. An explicit yes placed the repeat. |
| Partner Hub | Pass | Browser demo saved an edit and opened a practice receipt. Partner HTTP signup, logout and login persisted a ₹275.50 hidden item. It was excluded from new practice orders. Status and receipt agreed at Accepted, Preparing, Ready and Completed. A separate Pune workspace got 404 for the receipt. These edits affect only the partner sandbox. |
| Owner Insights | Pass | Six city rows, 111/120 restaurants open and 3,000 dishes. Mumbai changed the dashboard to 18/20 and 500 dishes. Allergen filtering updated. Synthetic metrics showed 34/40, six reviews, zero violations and 18/18 local cases. |
| Voice | Partial | Edge exposed both APIs. Mock recognition populated a Hinglish draft without sending it. Manual Send produced a Pav Bhaji cart line, and Listen invoked mocked synthesis. Microphone access, real transcription and audible output were not tested. |
| MCP and evaluation | Pass with six reviews | Official Inspector CLI 2.5.0 listed all 11 tools. Windows passed 58/58 tests. [Evaluation evidence](menu-search-evaluations.json) separates local, initial hosted and full hosted repeat. The initial hosted run received a non-JSON response on case 15. The repeat verified 34/40, with cases 5, 6, 15, 20, 29 and 34 requiring human review. |

These checks do not establish production uptime, actual payment or delivery behavior, OAuth interoperability or organizer scores.
