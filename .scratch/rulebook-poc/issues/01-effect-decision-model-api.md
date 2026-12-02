# Effect's decision-model AI module: what is the API?

Type: research
Status: resolved
Map: ../map.md

## Question

Does Effect (current release) ship a decision-model AI module, and what exactly is its API? Find: the package and import path and the Effect version it needs; the decision kinds it offers (probability, classify, rate, or others) and the answer shape of each, in particular whether an answer can carry a reason or explanation; the service or tag a program needs, and how a provider layer plugs in; how to swap in a fake model for tests; and its stability (unstable or experimental markers).

## Answer

Findings: branch `research/effect-decision-model`, file `research/effect-decision-model.md` (read from source; not compiled or run).

- The module exists in core `effect` 4.2.0: `import { Decision, DecisionModel } from "effect/ai"`. Every declaration is marked `@stability unstable`, so pin `~4.2.0`.
- `Decision.make({ input: Schema, decisions })` builds named questions that are sent in one provider call. Kinds: `probability` → `{ probability }`; `classify` → `{ label, probabilities, confidence? }`; `rate` → `{ rating, label, probabilities, confidence? }`; `locate` (images only).
- **No answer kind carries a reason or explanation.** Jev does not generate text.
- `DecisionModel.decide(def, { input })` fails with `AiError`; `decideSettled` returns a result for each decision separately.
- Fake for tests: `Layer.effect(DecisionModel.DecisionModel, DecisionModel.make({ decide: ... }))`.
- Jev provider: `@effect/ai-typesafe@4.2.0` → `TypeSafeDecisionModel.model("jev-latest")` + `TypeSafeClient.layerConfig()` (reads `TYPESAFE_API_KEY`) + `FetchHttpClient.layer`. Wiring inferred, not run.
- Unverified: the text size limit per request.
