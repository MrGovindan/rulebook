# Rulebook

A command-line checker that asks **Jev**, a decision model, whether code files follow a project's plain-English rules.

## Language

**Jev**:
The decision model Rulebook asks whether a file follows a **Rule**. Each user chooses which of its models answers.
_Avoid_: The decision model, the model, the LLM, the AI

**Rule**:
A single plain-English statement about how code in a project should be written, judged by **Jev** rather than by code. It applies to the files its **Rulebook file** entry selects.
_Avoid_: Lint rule, check, policy

**Rulebook**:
The one set of **Rules** a project keeps; a file passes when it follows every **Rule** in the **Rulebook** that applies to it.
_Avoid_: Ruleset, config, policy file

**Rulebook file**:
The file in a project that holds its **Rulebook**.
_Avoid_: Config file, rules file

**Rule name**:
The short label a **Rule** carries in the **Rulebook file**, unique within it and shown in reports in place of the **Rule**'s text.
_Avoid_: Id, title, label

**Verdict**:
The outcome for one file against one **Rule**: **pass** or **fail**, with its **Score**, or **not judged** when a **Fail fast** run stopped before reaching it. Its **Score** is the mean of its samples, one or more answers from **Jev**. It passes when its **Score** is at or above the **Pass threshold**. A file **Jev** left unanswered has no **Verdict**.
_Avoid_: Result, finding, violation

**Score**:
How likely **Jev** judges it that one file follows one **Rule**, from 0 to 1. When **Jev** is asked more than once, the mean of its answers.
_Avoid_: Probability, confidence, mark

**Pass threshold**:
The **Score** at or above which a **Verdict** passes. Every **Rule** in the **Rulebook file** sets its own.
_Avoid_: Cut-off, threshold (alone), confidence

**Uncertain**:
A **Verdict** whose averaged **Score** is still within the margin of the **Pass threshold** after its reruns. Reported for tuning; it doesn't change pass or fail.
_Avoid_: Flaky, borderline

**Fail fast**:
A run that stops judging at the first failing **Verdict**; the **Verdicts** it had not reached are **not judged**.
_Avoid_: Bail, early exit

**Verdict cache**:
The Scores Rulebook keeps from earlier runs, one entry per file's contents, **Rule** text and **Jev** model, so that a file that is unchanged or only renamed isn't sent to **Jev** again. Pass or fail is decided again on every run, from the current **Pass threshold**.
_Avoid_: Cache (alone), memo, history
