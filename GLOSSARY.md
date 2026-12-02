# Rulebook

A command-line checker that asks a decision model whether code files follow a project's plain-English rules.

## Language

**Rule**:
A single plain-English statement about how code in a project should be written, judged by the decision model rather than by code.
_Avoid_: Lint rule, check, policy

**Rulebook**:
The one set of **Rules** a project keeps; a file passes when it follows every **Rule** in the **Rulebook**.
_Avoid_: Ruleset, config, policy file

**Verdict**:
The decision model's judgment of whether one file follows one **Rule**: **pass** or **fail**, with the probability it gave. It passes when that probability is at or above the **Pass threshold**. A file the model left unanswered has no **Verdict**.
_Avoid_: Result, finding, violation

**Pass threshold**:
The probability at or above which a **Verdict** passes; one value applies to every **Rule** in a run.
_Avoid_: Cut-off, threshold (alone), confidence
