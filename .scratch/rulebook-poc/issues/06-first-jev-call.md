# Prototype: one rule, one file, one real Jev call

Type: prototype
Status: resolved
Assignee: Jesse Govindan
Blocked by: 04, 05
Map: ../map.md

## Question

Make a throwaway script that sends one real rule and one real file through Effect's decision model to Jev and prints the raw answer. Use the definition from How does a Jev answer become pass/fail plus a reason? (05). The aim is to react to it: are the probabilities sensible, is the 0.5 cut-off right, how long does a call take? Try a file that clearly follows the rule and one that clearly breaks it.

## Answer

Run live against Jev through OpenCode Go on 2026-12-02, then reviewed with the user. Prototype: branch `prototype/first-jev-call` (never merged), `bun .scratch/rulebook-poc/prototype-first-jev-call/probe.ts` from the repo root.

- **The wiring works unchanged:** `TypeSafeClient.layerConfig` with Go's `apiUrl`, `OPENCODE_API_KEY` and a custom `User-Agent`, plus `TypeSafeDecisionModel.model("jev-1.14")`, decode the response with the definition from How does a Jev answer become pass/fail plus a reason? (05).
- **The probabilities make sense:** 7 of 7 clear cases were right. Clear cases land at ≤ 0.06 or ≥ 0.93. "any" in a comment or a string scored 0.94; a single hidden `any` scored 0.05; a real 20 KB file that follows the JSDoc rule scored 0.80. Repeats drift by at most 0.01. A vague rule ("Functions are short and each does one thing") gives middle values (0.75, 0.31).
- **Cut-off: 0.5 confirmed.** The user's view: the engine is what matters. Middle values come from vague rules, and moving the cut-off wouldn't fix them.
- **Latency:** about 0.3–0.7 s per call (typically 0.4 s), nearly flat from 150 characters to 27 KB (~7k input tokens). The output is always 22 tokens; a small file costs about 400 input tokens.
- **Concurrency:** no separate decision is needed. Effect makes it a one-line choice (`Effect.forEach` with `concurrency`), so the spec ticket picks the number.
- **Model id:** only `jev-1.14` is accepted. `jev-latest`, `jev-1.14.0` and unknown ids get HTTP 400 → `AiError` / `InvalidRequestError` ("Model … isn't included in OpenCode Go"). Pin `jev-1.14`.
- **No-answer path:** a failed call is an `AiError` whose `reason._tag` and `description` carry the provider's short message. The full error object is large, so the spec must choose what to print on exit `2`.
- The response `metadata` is empty; usage arrives as `DecisionUsage { inputTokens, outputTokens }`.
