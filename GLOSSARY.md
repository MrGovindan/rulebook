# Rulebook

A command-line checker that asks a decision model whether code files follow a project's plain-English rules.

## Language

**Rule**:
A single plain-English statement about how code in a project should be written, judged by the decision model rather than by code.
_Avoid_: Lint rule, check, policy

**Rulebook**:
The one set of **Rules** a project keeps; a file passes when it follows every **Rule** in the **Rulebook**.
_Avoid_: Ruleset, config, policy file
