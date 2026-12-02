# How does a Jev answer become pass/fail plus a reason?

Type: grilling
Status: resolved
Assignee: Jesse Govindan
Blocked by: 01, 02, 08
Map: ../map.md

## Question

Which decision kind does the POC ask Jev for one rule against one file, and how does the answer map to a **pass** or **fail** with a one-line reason? For example: a probability with a fixed cut-off, or a classify with pass/fail labels. And where does the reason come from if the answer has no reason field?

## Answer

Settled by grilling with the user (2026-12-02).

- **Decision kind:** one `probability` question per file, named `follows`.
- **Definition:** input `{ path: string, content: string }`; `follows: probability({ instructions: <the rule, verbatim>, criteria: { true: "The file follows the rule.", false: "The file breaks the rule." } })`.
- **Verdict:** pass when `probability >= 0.5`, fail below. 0.5 is a constant in the code for the POC; making it configurable is a later extension. The prototype may adjust the constant.
- **Reason:** none generated. Jev returns no text, so a failing file is printed with its probability of following the rule (e.g. `src/foo.ts: fails (follows the rule: 0.12)`; the exact format is for the spec ticket). A text model writing a reason is a later extension.
- **No answer:** an unanswered decision (`AiError`) gives no **Verdict**; it is a tool error, exit `2`. No retries for now; retries are a later extension.
- Glossary: added **Verdict**.
