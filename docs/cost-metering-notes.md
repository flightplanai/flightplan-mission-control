# Cost metering in `HttpModelHandler` (W13)

`HttpModelHandler` now attaches a finite, non-negative `float` `cost_usd` into
`HandlerResult.usage` whenever cost information is available or a pricing lookup
is applicable. Both `handle_message` and `handle_task` share `_complete()`, so both
paths report `cost_usd` automatically and `AgentRuntime` already forwards
`usage['cost_usd']` to run events and `post_usage_event` payloads.

## Resolution priority

Cost is computed in `_complete()` and placed in a freshly built per-call `usage`
dict (shared dicts are never mutated):

1. **Operator-configured prices** — if `model.input_price_per_m` or
   `model.output_price_per_m` is finite and `> 0`, cost is
   `(tokens_in * input_price_per_m + tokens_out * output_price_per_m) / 1_000_000`.
   A single configured positive price is enough (the other defaults to `0.0`).
   Config prices always win and skip external `/models` lookups.
2. **LiteLLM response headers** — `x-litellm-response-cost`, falling back to
   `x-litellm-response-cost-original` when the primary header is absent/empty.
   Parsed with `float()`; must be finite and `>= 0`. An explicit but invalid
   header (NaN, inf, negative, non-numeric) resolves to `0.0` rather than silently
   switching to a lower-priority source.
3. **Response JSON cost fields** — first non-null among top-level `cost`,
   `cost_usd`, `usage.cost`, `usage.cost_usd`. Must be numeric, finite and `>= 0`
   (booleans rejected); invalid explicit values resolve to `0.0`.
4. **`GET {base_url}/models` catalog lookup** — uses the handler's existing
   `httpx.Client` (so custom transports / `httpx.MockTransport` work unchanged),
   sends `Authorization: Bearer <api_key>` only when an API key is configured,
   never follows redirects, and caps the per-request timeout at `5s`
   (`min(model.timeout, 5.0)`). The `/models` URL is derived from `base_url`
   (stripping any trailing `/chat/completions` and `/` before appending `/models`).
   - Model entry matched by `id == model.model`.
   - Pricing fields checked in order: `pricing.prompt` / `pricing.completion`
     (strings or numbers, USD per token), then top-level
     `input_cost_per_token` / `output_cost_per_token`.
   - Cost = `tokens_in * prompt_price + tokens_out * completion_price`.

## Caching, failure behavior and safety

- **Cache:** module-level `_MODEL_PRICING_CACHE` keyed by `(base_url, model)` storing
  `(time.monotonic(), (prompt_price, completion_price))` tuples with a **900s TTL**,
  guarded by a lock (lock is never held during HTTP requests). Only positive
  pricing hits are cached, so a transient `/models` outage or missing model does
  not poison pricing for subsequent completions once upstream recovers.
- **Failure handling:** non-200 `/models` responses, timeouts, transport errors and
  invalid JSON never raise into the completion path and return `cost_usd == 0.0`
  (creating a `usage` dict with `tokens_in`/`tokens_out` if the response omitted
  `usage`). Nothing is logged on lookup failure, so API keys can never leak.
- **Non-catalog 200 responses:** if `/models` answers `200` with a body that is not
  a model catalog (`{"data": [...]}`) — e.g. a completion-only proxy or a mock
  transport that returns chat JSON for every route — and no higher-priority cost
  signal exists, `cost_usd` is omitted rather than fabricating `$0.00`. For the same
  reason, `provider == "flightplan"` (FlightPlan's managed model proxy, which is
  not a public OpenAI model catalog) skips step 4 entirely after checking
  configured prices and header/JSON cost fields.
- **Sanitizer and scope:** `_clean_model_text`, `build_handler` and all other
  handler classes are untouched. Only `HttpModelHandler` and module-level cost
  helpers were added in `handlers.py`.
