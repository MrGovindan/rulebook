# Jev through OpenCode Go: which endpoint and provider?

Type: research
Status: resolved
Map: ../map.md

## Question

The user has an OpenCode Go account, which they say gives access to Jev. How does an Effect program reach Jev through OpenCode Go instead of through TypeSafe directly? Find: whether OpenCode Go exposes Jev and under which model id; the endpoint shape (TypeSafe-compatible decision API, OpenAI-compatible, or something else) and base URL; the auth header and env var; whether `@effect/ai-typesafe`'s client accepts a custom base URL and key, or whether another `DecisionModel` provider in `effect/ai` (OpenAI, OpenRouter) fits; any limits, pricing or terms that matter for a CLI; and whether the same account also offers a text LLM that could write the one-line reason Jev can't.

## Answer

Findings: branch `research/jev-via-opencode-go`, file `research/jev-via-opencode-go.md`. Both wirings type-check against effect 4.2.0; no live call was made.

- OpenCode Go serves Jev as **model id `jev-1.14`** (canonical `typesafe/jev-1.14.0`; no `jev-latest` alias listed).
- **Env var: `OPENCODE_API_KEY`** (an `oc_sk_...` Console key with "Models › Request" permission), sent as `Authorization: Bearer`.
- Endpoint: TypeSafe System One shape at `https://opencode.ai/inference/go/systemone/v1/systemone`. Wiring: `TypeSafeClient.layerConfig({ apiKey: Config.Redacted("OPENCODE_API_KEY"), apiUrl: Config.succeed("https://opencode.ai/inference/go/systemone/v1") })` + `TypeSafeDecisionModel.model("jev-1.14")`. Don't call `listModels()` against Go.
- Fallback: `@effect/ai-openai` against `https://opencode.ai/inference/go/openai/v1` with `OpenAiDecisionModel.model("jev-1.14")`.
- Scripts may call decision requests with a Go key (no `x-opencode-session` needed); send our own `User-Agent`.
- Price: $0.042 per million input tokens. Monthly limits: Go $10, Go Plus $40, Go Teams $15 per member; 64k context; Jev is region-limited.
- The same key offers text models (e.g. `claude-haiku-5-5`, `gpt-6-luna`) that could write a reason, but text traffic needs a stable `x-opencode-session` header and should look like a coding agent.
- Confirm live: the response's `model` field, alias acceptance, the error returned when the allowance is used up.
