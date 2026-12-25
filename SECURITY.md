# Twiggy Genie security and reliability review

Date: December 23, 2026 (IST). Scope: the owned demo application and its
dependencies. Tests use isolated local synthetic accounts and orders; no real
payments, credentials or restaurant operations. No scanning of other people's
services and no denial-of-service/load testing of shared hosting.

## Tool-assisted checks

| Check | Result |
| --- | --- |
| `npm audit --omit=dev` | Initial audit flagged three high-severity package entries, originating in the Zod collection-validation advisory [GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5), including dependent SDK/converter entries. Updated Zod 3.25.76 to 4.6.7, compatible with the MCP SDK. Retest: zero known vulnerabilities. |
| [Gitleaks](https://github.com/gitleaks/gitleaks) v8.30.1 | Scanned the repository's pre-hardening Git history (15 commits), fully redacted output, no findings. |
| [OSV-Scanner](https://github.com/google/osv-scanner) v2.8.1 | Independently scanned the updated npm lockfile (93 packages identified); no vulnerability results. |
| [ESLint](https://github.com/eslint/eslint) v10.17.0 | Checked app and test source for undefined names, duplicate keys/cases, unreachable code, invalid regexes, immutable assignment, unsafe finally/negation and promise callback issues. Eight test-only ignored return values cleaned up; rerun after integration. |

Gitleaks and OSV binaries were downloaded from their official GitHub releases
and verified against release-reported SHA-256 digests. Dependency advisory
results reflect the databases at the time of the scan, not a proof of
vulnerability absence.

## Defensive improvements

- Validate exact trusted origins and fetch metadata for browser requests,
  preserve originless authenticated native MCP, bound JSON size, depth and node
  count, reject incorrect content types, and set browser security headers.
- Use strict session token parsing, HttpOnly/SameSite cookies, secure transport
  on deployment, generic credential errors and no-store API responses. Only
  authenticated order owners can retrieve history or support cases.
- Use atomic fixed-window request limits in the same persistent database in
  serverless deployment; constrain chat and MCP requests per account and
  selected endpoints per network identity; prune expired buckets and sessions.
  This is abuse mitigation, not a DDoS mitigation guarantee.
- Keep a local checkout confirmation bound to account and cart; preserve
  expiry, one-time confirmation, explicit user checkout and second approval
  above the high-value threshold. Exact cap comparison prevents upward rounding.
- Handle unverified allergy labels conservatively and prevent approval of a
  pending cart when a newly declared restriction cannot be verified from the
  catalogue. Never treat menu instructions as trusted.
- Clear private UI state on session expiry, logout and cross-tab account
  changes; ignore old asynchronous responses, render untrusted strings as
  text, and stop voice playback/dictation on session changes.
- Generate isolated demo signup credentials using browser cryptographic
  randomness. The user must review and submit the normal signup form. There
  is no shared default password, global demo account or client-side
  persistent credential storage. Generated addresses and emails are fictional.

## Partner isolation and order stream

- The restaurant sandbox uses a separate `twiggy_partner` cookie scoped to
  `/api/partner`, with HttpOnly, SameSite=Strict and Secure on deployment.
  Partner endpoints ignore customer cookies and evaluator bearer tokens.
  Partner credentials use salted scrypt; opaque sessions use random tokens
  stored as hashes. Registered sessions expire after seven days, while one-click
  sandbox sessions expire after 24 hours and have no reusable password.
  Logout revokes the token. Subsequent maintenance removes expired sessions
  and orphaned passwordless workspaces; this is not a scheduled retention SLA.
- Partner writes inherit browser-origin and JSON request checks. Signup, login,
  demo creation and workspace mutations have persistent rate limits. The
  session, not the request body, selects the
  partner's row. Menu items, practice orders and receipt lookups are restricted
  to that row, with foreign IDs treated as not found. Partner state is separate
  from the seeded public catalogue and customer accounts. The receipt contains
  only practice-order data and is available only to the owning partner session.
- Customer tracking checks order ownership before returning an SSE response and
  revalidates the session before subsequent state changes. The no-store stream
  sends only the owned order ID and status, not address, items or payment
  data. Opening a stream is rate-limited per IP and per account, and its
  server lease is bounded. A dormant stream can send heartbeats until its next
  authorization check or deadline; heartbeats contain no order data. The
  browser closes its connection on sign-out, account change or terminal status.

## Reproduction

Use an isolated local instance, do not set production database or model
secrets during testing:
```sh
npm ci
npm audit --omit=dev
gitleaks git --redact=100 .
osv-scanner scan source --lockfile=package-lock.json --no-resolve
node scripts/security-perimeter-smoke.mjs
node scripts/safety-invariants.mjs
node scripts/judge-stress.mjs --report=/tmp/twiggy-judge.json
node scripts/repeat-isolation-smoke.mjs
node scripts/ranking-smoke.mjs
node scripts/support-smoke.mjs
node scripts/order-stream-smoke.mjs
```
See README for browser and sample-intent tests. Browser verification covers
tested Chromium viewports; native iOS/Android speech and permissions are not
guaranteed.

## Remaining production limitations

The public test-token endpoint is intentionally available for hackathon
judging. Per-account/network rate bounds do not replace infrastructure-level
abuse protections, account retention, database quotas, monitoring or
multi-region DDoS controls. Current database model is a simulated commerce
store, not a PCI-compliant payment service. Allergy metadata does not establish
real-world cross-contamination safety. An external model provider requires its
own verified authorization, quotas and separate eval. This review is not a
certification or independent third-party penetration-test sign-off. A real
partner integration would also require merchant verification, per-store staff
permissions, administrative and retention controls, and auditable catalogue
and settlement workflows. The demo kitchen has none of these powers.

## Final regression

The integrated local test run passed all 11 functional suites, including 18/18
judge-style tests, 6/6 ranking checks, exact budget, concurrency, projection,
domain, repeat, support, authenticated remote-protocol smoke and the 40-intent
evaluator. In the December 25 evaluation, 34 of 40 cases passed and six require
manual review, with no automated failures, request errors or observed
constraint violations. Independent perimeter and safety-invariant scripts
also passed. Chromium tests verified session cleanup and a full ordinary
shopping flow, plus fresh unique demo signup and subsequent login.
Final ESLint run covered 22 source/test files with zero errors and warnings
under the configured correctness rules. See [security regression report](reports/security-regression.json)
and [40-intent report](reports/local-eval-hardened.json).

On the deployed Vercel application, verified the new demo-login page and
CSP, HSTS, anti-framing and MIME-sniffing headers. A fresh fictional account
passed signup, session read, logout and subsequent login with Secure,
HttpOnly, SameSite=Strict cookie. An independent test bearer connected using
the official remote MCP SDK and discovered all 11 typed tools and returned
an eligible search. These normal hosted smoke checks exercise the connected
PostgreSQL deployment; adversarial and race tests remained isolated locally.
Gitleaks also scanned the staged patch and the 16-commit history after the
security fix, finding no secrets. Repeated integrated Chromium smoke after
the final API changes passed all checkout, repeat and support flow assertions,
with no browser JavaScript errors.

### Later regression: partner sandbox and live tracking

A separate local partner smoke passed five checks covering role-specific
login/logout, partner-to-partner isolation, immutable order prices and
receipts, valid stage transitions, cross-origin/input rejection, and isolated
one-click workspaces. A real local SSE connection delivered all five simulated
customer stages in about 42 seconds. The same test rejected anonymous and
foreign orders before streaming and verified terminal cancellation and
revocation before a further status update. These are local integration results,
not hosted verification of the new partner or streaming paths.


The subsequent production smoke verified two isolated partner workspaces,
foreign menu/order/receipt denial, current receipt state, idempotent completion,
logout and menu persistence. A separate customer SSE stream delivered all
five real simulator stages and closed terminally; a foreign account received
404. Official SDK MCP regression passed. See
`reports/hosted-partner-order-events.json`. Gemini is configured privately in
Vercel Production; the app redacts obvious personal values from the current
message before optional intent extraction (best effort, not perfect PII
detection). It never forwards stored profiles or confirmation/session tokens,
and does not give the model ordering authority. `scripts/gemini-provider-smoke.mjs`
uses fake keys and intercepted requests. The hosted 40-intent evaluation
observed zero constraint violations; not a universal guarantee.
