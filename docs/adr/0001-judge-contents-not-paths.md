# Jev judges a file's contents, not its path, and Verdicts are cached by contents

Rulebook used to send Jev each file's path along with its contents. That meant a renamed file was a new question, and a cache keyed on contents could hand a path-dependent Rule a Verdict judged at another path. We dropped the path from the request so that what Jev sees and what the **Verdict cache** keys on are the same thing: the contents, the **Rule** text and the model. A Rule that depends on where a file lives (for example "files under `test/` ...") now says so through its `files:` patterns, which decide where the Rule applies, rather than through its wording.

## Considered options

- **Key the cache on path and contents.** Always correct, but a rename costs a fresh call. Avoiding that cost was half of the goal.
- **Key on contents but keep sending the path.** Saves the call, but a path-dependent Rule could silently reuse a Verdict judged at another location.
- **Track renames through git.** Ties Rulebook to git and to the pre-commit case, and doesn't help repeat runs over unchanged files.

## Consequences

- The cache stores Scores, not pass or fail. The **Pass threshold** isn't part of the request, so changing it reuses the cached Scores.
- The cache key includes a format version that is bumped by hand whenever the request to Jev changes. Otherwise an entry for an old request would be reused for a new one.
- The cache is SQLite through `node:sqlite`, so Rulebook needs Node 22.13 or later.
