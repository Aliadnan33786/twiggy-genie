# Production feature acceptance

Tested runtime commit [03c06f8](https://gitlab.com/adilnajeem678/twiggy-genie/-/commit/03c06f8cab3c646ac8bf25bf8e2fab4a6daab0da) on the [hosted simulator](https://twiggy-genie-ashen-xi.vercel.app). The Windows suite passed 55/55. Clean headless Edge sessions and HTTP checks used isolated fictional accounts. No real payments, customer contacts, merchant changes or live deliveries.

| Check | Result | Observed behavior |
| --- | --- | --- |
| Sign-in and signup | Pass | Delayed the script by two seconds. The control waited for readiness and opened the dialog on its first enabled click. Two consecutive signups showed no stale logout message. |
| Browse and manual cart | Pass | Searched Urban Junction 109, opened its menu, added Regular Pani Puri, increased one to two (₹92 to ₹184 subtotal), decreased and removed it. Searching dishes by name and sorting by lowest total showed ₹124 including fees. |
| Genie and languages | Pass | Hindi produced a ₹154 Pav Bhaji preview. A Hinglish draft led to a Pav Bhaji cart line after Send. Expanded tool details exposed the cart lookup and result without credential labels. The local regression separately checks the argument allowlist. |
| Meal boundaries | Pass | A Hindi ₹200 request left an active cart. A separate office order required clarification until removal. With an empty cart and ₹5,000 profile cap, Genie disclosed dropped transient limits and quoted 25 Regular Pani Puri for ₹2,332. The first yes requested approval again. The second placed it. Early cancellation succeeded. |
| Light and quick | Pass | Without a peanut restriction, three distinct ₹124 picks were Dabeli, Bhel Puri and Pani Puri at 24, 24 and 26 minutes. This is an ETA ranking with menu-name cues, not a nutrition check. |
| Smart Compare | Pass | A new Jain comparison disclosed removal of the earlier ₹250 meal cap. Fruit Custard cost ₹146 at 47 minutes. Rava Upma cost ₹439 at 22 minutes. The reply explained the ₹293 and 25-minute trade-off and reported the top seeded rating. |
| Mood Match | Pass | Party clarification for three at ₹200 each led to a ₹308 preview. A 30-minute spicy movie request found Vada Pav for three at ₹308 without a peanut exclusion. With peanut excluded, Genie offered to drop only ETA and kept spice after opt-in. Mumbai returned three comfort and three date-night options. Inventory differs by city. |
| All-in cap and payments | Pass | ₹123 blocked the ₹124 order. ₹124 passed exactly. Mock UPI, card and cash placed simulated orders. Card and cash were cancelled early. |
| Tracking | Partial | Live SSE reached Delivered after reconnect. A network interruption skipped Preparing on this run. A separate reconnect run saw three stages ending at Delivered. The prior 0f26f6c run observed all five stages including Preparing. No accelerated production clock. |
| Support and isolation | Pass | Created and retrieved a simulated missing-item ticket after delivery. Another account received 404 for the order, event stream, ticket read and ticket write. |
| My usual | Pass | Returned a ₹124 preview for the delivered order and placed a repeat after yes. |
| Partner Hub | Pass | Browser demo edited price and availability, created an order and opened a receipt. HTTP checks covered signup, logout, login, persistence, a separate Pune demo, hiding an item at ₹275.50, exclusion from practice orders, and receipt status at Accepted, Preparing, Ready and Completed. The other workspace could not read the receipt. |
| Owner Insights | Pass | Six city rows, 111/120 open and 3,000 dishes. Mumbai changed to 18/20 open and 500 dishes. The allergen selector updated. The dashboard labels the 34/40 and 18/18 checks as synthetic. |
| Responsive layout | Pass | At 1366×900, 390×844, 500×800 and 390×667 there was no horizontal overflow. Mobile composer clearance was about 73 px. Cart sheet and desktop controls worked. |
| Voice | Partial | Edge exposed recognition and synthesis interfaces. Mock recognition populated a draft without sending. After manual Send, Listen invoked mocked speech synthesis with reply text. Physical microphone, permissions, recognition quality and audible playback were not tested. |

A partner request and a browser cart update timed out during intermittent connectivity. Clean repeats were run separately. [All three hosted evaluations](round5-evaluations.json) retain the earlier five and one fetch errors separately. Results apply to the sample accounts and catalogue only. No OAuth interoperability, uptime guarantee or hidden organizer scoring was tested.
