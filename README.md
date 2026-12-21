# Twiggy Genie
A simulated food ordering assistant, catalogue and remote MCP server. Built
from the India AI Open Twiggy dataset: 120 restaurants, 3,000 dishes, six cities
and 40 published sample requests. No payments or real deliveries.

## Local setup
With Node 22.13+ (Node 24 recommended):
```sh
npm ci
npm run dev
```
Open http://localhost:3000, make a demo profile, and try a meal under a price and
ETA. The local SQLite database is ignored by Git. For a deployed instance set
`DATABASE_URL` to a dedicated PostgreSQL connection and `PUBLIC_BASE_URL`
to its public HTTPS origin. Optional OpenAI-compatible chat: set
`LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`. Without it, Genie uses its
limited local ordering logic; live model and deterministic evals are different.

## MCP Inspector and evaluator
```sh
BASE=http://localhost:3000
curl -s "$BASE/api/eval/token" -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```
In MCP Inspector select Streamable HTTP, endpoint `$BASE/mcp`, and send
`Authorization: Bearer <token>`. Start with `search_restaurants`, followed by
`get_menu`, `add_to_cart`, `view_cart`, `preview_order`, confirmed
`place_order`, `track_order`, or eligible `cancel_order`.
Do not paste an active test token into screenshots or commits.

```sh
BASE_URL=http://localhost:3000 npm run smoke
BASE_URL=http://localhost:3000 npm run eval -- --report=/tmp/twiggy-eval.json
```
Report automated verdicts separately from manual-review cases, and provider cost
only when attributable. See [ARCHITECTURE.md](ARCHITECTURE.md).
