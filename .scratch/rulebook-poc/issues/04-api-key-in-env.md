# Put the Jev API key in .env

Type: task
Status: resolved
Blocked by: 02, 08
Map: ../map.md

## Question

Add the Jev credentials to `.env` under the variable names that "Jev: what is it and how does Effect talk to it?" (02) and "Jev through OpenCode Go: which endpoint and provider?" (08) find, and make sure `.env` is gitignored. HITL: the user adds the key. Resolved once the variable name is recorded and the key is present.

## Answer

Done. `.env` at the repo root holds `OPENCODE_API_KEY` (checked present without reading the value) and is gitignored. No other variables are needed: the base URL `https://opencode.ai/inference/go/systemone/v1` and the model `jev-1.14` go in code.
