# Jev: what is it and how does Effect talk to it?

Type: research
Status: resolved
Map: ../map.md

## Question

What is Jev (TypeSafe), and how does an Effect program call it? Find: the provider package (for example an `@effect/ai-*` package) and the versions it is compatible with; the API key's environment variable and how a layer is configured with it; model ids and the default; what one request can hold (several decisions per request? input size or token limits?); what comes back (probability or label, any reason text, refusals or unanswered decisions); and the error types, rate limits and pricing that matter for a CLI.

## Answer

Findings: branch `research/jev-provider`, file `research/jev-provider.md`. A minimal program type-checks; no live call was made.

- Jev is TypeSafe's decision model, not an LLM: it takes a `state` plus named typed questions and returns probabilities. **It never generates text, so there is no reason field.**
- Provider: `@effect/ai-typesafe@4.2.0` (needs `effect` ^4.2.0). Layers: `TypeSafeClient.layerConfig()` + `FetchHttpClient.layer` (`effect/http`) + `TypeSafeDecisionModel.model("jev-latest")`. You must name a model; there is no default.
- **API key env var: `TYPESAFE_API_KEY`** (a missing key fails the layer with `ConfigError`).
- Models: `jev-latest`, `jev-preview` (both currently → `jev-1.14.0`), `jev-1.14.0`, `jev-1.13.0`.
- Limits: 64k tokens per request and 32k per question (262k with a long-context header); 32 MiB body. Going over returns `400 max_tokens_exceeded`; tokens can't be counted before sending.
- Probability answers are 0–1, rounded to 2 decimals. There is no refusal type; a missing answer → `InvalidOutputError`.
- Errors are all `AiError`: 401 → `AuthenticationError`, 400/404/422 → `InvalidRequestError`, 429 → `RateLimitError`, 5xx → `InternalProviderError`, connection failures → `NetworkError`. The client does not retry.
- Price: $0.042 per million input tokens; output is free.
