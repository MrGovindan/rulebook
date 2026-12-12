# Rulebook

Rulebook checks whether code files follow rules written in plain English. A linter can't check a rule like "Comments explain why, never what". Rulebook asks Jev, a decision model, how likely it is that each file follows each **Rule**. A file passes a Rule when that **Score** is at or above the Rule's **Pass threshold**.

You can run it by hand, or as a pre-commit or CI check that reads its Rules from a `rulebook.yml` in the repo.

```sh
$ rulebook src/*.ts --rule "The file contains no switch statement."
5 files follow all 1 rules.
```

The terms in bold are defined in [`GLOSSARY.md`](GLOSSARY.md).

## Install

Rulebook needs Node 22.13 or later. Install it as a dev dependency of the repo it checks:

```sh
npm install --save-dev @constrained/rulebook
```

Or run it without installing: `npx @constrained/rulebook <files...> --rule "<rule>"`.

Then put the Jev credentials in a `.env` in the directory you run it from, or in your environment:

```sh
RULEBOOK_JEV_API_URL=https://opencode.ai/inference/go/systemone/v1
RULEBOOK_JEV_API_KEY=<your key>
RULEBOOK_JEV_MODEL=jev-1.14
```

Rulebook needs all three of `RULEBOOK_JEV_API_URL`, `RULEBOOK_JEV_API_KEY` and `RULEBOOK_JEV_MODEL`. If any is unset or blank, it warns on stderr which ones are missing, judges no files and exits `0`, so a missing `.env` doesn't block a commit or a CI run. Rulebook reads `.env` from the directory you run it in, and a variable set in the environment wins over the same one in `.env`.

## Usage

```sh
rulebook [files...] [--rule "<rule>" | --rulebook <path>] [--only "<rule name>"...] [options]
```

To see how different wordings of a Rule score the same files, use [`rulebook compare`](#comparing-wordings-of-a-rule).

Rules come from one of three places:

- `--rule "<rule>"` checks every file against this one Rule. It can't be combined with `--rulebook`.
- `--rulebook <path>` reads the Rules from that Rulebook file.
- With neither flag, Rulebook uses the nearest `rulebook.yml` in the current directory or one of its parents.

`--only "<rule name>"` runs just the named Rules from the Rulebook file. Repeat it to name several. It can't be combined with `--rule`, and a name the file doesn't have is a tool error that lists the names it does have. Each Rule keeps its own pass threshold, margin, reruns and `files`, and the run shares the Rulebook file's [Verdict cache](#verdict-cache), so it reuses the Scores a full run stored.

With no files, Rulebook checks the files the Rules select. It needs a Rulebook file for that: `--rule` has no `files` patterns to list from, so `--rule` without files is a tool error. Rulebook lists the files under the Rulebook file's directory that each Rule's `files` patterns select, and skips the paths that directory's `.gitignore` ignores. It reads only that one `.gitignore`. Paths are shown relative to the current directory, as given paths are. When you give files, Rulebook checks those and doesn't list anything.

| Option                 | Default     | Meaning                                                                                                                                                                                               |
| ---------------------- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--pass-threshold <n>` | `0.5`       | Pass threshold for the `--rule` Rule, greater than 0 and less than 1. A Rulebook file ignores it, with a warning.                                                                                     |
| `--margin <n>`         | none        | How close to the pass threshold a Score must be to rerun the `--rule` Rule, from 0 to 0.5. Needs `--reruns`. A Rulebook file ignores it, with a warning. See [Borderline Scores](#borderline-scores). |
| `--reruns <n>`         | none        | How many more times to ask Jev about a file within the margin, a whole number from 0. Needs `--margin`. A Rulebook file ignores it, with a warning.                                                   |
| `--concurrency <n>`    | `8`         | How many files are judged at once.                                                                                                                                                                    |
| `--fail-fast`          | off         | Stop at the first failing file. The Verdicts it hadn't reached are reported as not judged.                                                                                                            |
| `--cache-dir <dir>`    | `.rulebook` | Where to keep the Verdict cache. By default it goes next to the Rulebook file, or in the current directory for a `--rule` run. See [Verdict cache](#verdict-cache).                                   |
| `--no-cache`           | off         | Ask Jev about every file even when the Verdict cache has its Scores, and store the new Scores in the cache.                                                                                           |

### Exit codes

| Code | Meaning                                                                                                                                               |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | Every file passes every Rule that applies to it, no Rule applies to any file, or the Jev credentials are missing.                                     |
| `1`  | At least one file breaks a Rule.                                                                                                                      |
| `2`  | Tool error: a broken Rulebook file, a `--only` name the file doesn't have, an unreadable file, a request Jev didn't answer or a broken Verdict cache. |

### Output

Failing files are grouped under the Rule they break, with their Score:

```text
No switch statements
  src/report.ts: fails (follows the rule: 0.12)
1 of 5 files break 1 of 3 rules.
```

When some Verdicts came from the [Verdict cache](#verdict-cache), a line such as `12 of 40 Verdicts reused from cache.` follows the summary.

When a Rule reruns borderline files, an **Uncertain** section follows; see [Borderline Scores](#borderline-scores).

Errors and warnings go to stderr, prefixed with `rulebook:`. A bad flag value is the exception: rulebook prints the usage and the parser's error for that flag, and exits `2`.

When Jev answers that you are rate limited, Rulebook waits and asks again, up to 5 attempts in all for each request (a rerun counts as its own request). It waits as long as Jev asks, or, when Jev doesn't say, backs off from about a second up to a minute. Each wait prints a `rulebook: rate limited by Jev, retrying ...` line on stderr. If the fifth attempt is rate limited too, the run stops with a tool error and caches nothing. Other errors from Jev aren't retried.

## The Rulebook file

```yaml
rules:
  - name: No switch statements
    pass-threshold: 0.5
    files: ['src/**/*.ts']
    rule: >-
      The file contains no switch statement.

  - name: Only the entry point prints
    pass-threshold: 0.5
    files: ['src/**/*.ts', '!src/main.ts']
    rule: >-
      Outside the program's entry point, code never writes output or ends the process.
```

Each entry needs the four keys below, may add the two optional keys after them, and any other key is an error:

- **`name`** is a short, single-line label shown in reports. Each name must be unique.
- **`rule`** is the Rule itself, in plain English. YAML's `>-` lets it span lines.
- **`pass-threshold`** is the lowest Score that passes, greater than 0 and less than 1. Write Rules so that a model can judge them confidently, then tune this number against real files.
- **`margin`** and **`reruns`** are optional, have no default, and work only together. `margin` is from 0 to 0.5 and `reruns` is a whole number from 0. See [Borderline Scores](#borderline-scores).
- **`files`** is a list of glob patterns, relative to the Rulebook file's directory. A pattern that starts with `!` excludes, and the last pattern a path matches decides. Rulebook ignores files outside the Rulebook file's directory, and a pattern that starts with `/`, has a `..` segment or has an escaped `/` makes the Rulebook file broken.

You can pass Rulebook more files than its Rules cover: a file is judged only against the Rules whose `files` match it. When the Rulebook file is broken, Rulebook lists every problem before it judges any file.

This repo's own [`rulebook.yml`](rulebook.yml) is a working example.

## Borderline Scores

Jev's Score for the same file and Rule varies a little between runs, by about ±0.05. A file that scores close to its pass threshold can pass one run and fail the next, which makes a pre-commit check flaky.

For such a Rule, set a `margin` and a number of `reruns`. When a file's first Score is within `margin` of the pass threshold, edges included, Rulebook asks Jev `reruns` more times, one after another, and the mean of all the Scores decides pass or fail. A file whose first Score is further away is judged once, so reruns cost extra calls only for borderline files.

```yaml
rules:
  - name: Code reads top-down
    pass-threshold: 0.55
    margin: 0.1 # rerun first Scores from 0.45 to 0.65
    reruns: 2 # three Scores in all, averaged
    files: ['src/**/*.ts']
    rule: >-
      Helpers come after the code that uses them.
```

A Rule needs both keys to rerun; with neither, or only one, each file is judged once. Each Rule sets its own, so you can steady the Rules that flip and leave the rest alone. For a `--rule` run, use the flags instead:

```sh
rulebook src/*.ts --rule "Helpers come after the code that uses them." --pass-threshold 0.55 --margin 0.1 --reruns 2
```

A file whose mean is still within the margin after its reruns is **Uncertain**. Uncertain files, passing or failing, are listed after the summary with every Score Jev gave:

```text
3 files follow all 11 rules.
Uncertain (still within the margin of the pass threshold after reruns):
Code reads top-down (pass-threshold 0.55, margin 0.10)
  src/jev.ts: passes (follows the rule: 0.57; samples 0.52, 0.60, 0.59)
```

The section is information only: an Uncertain file still passes or fails on its mean, and the exit code doesn't change. Use it to tune. A file that keeps showing up there is one Jev can't judge confidently against this Rule. Reword the Rule so it's clearer, or move the pass threshold if the file is truly fine (or truly not). More reruns make the mean steadier but cost a call each.

## Verdict cache

Rulebook remembers the Scores Jev gave, so a run over files it has already judged makes no calls. Each entry is keyed on the file's contents, the Rule's text and the Jev model (`RULEBOOK_JEV_MODEL`). The path isn't part of the key: Jev is shown only the contents, so a renamed or moved file reuses its Scores. Editing the file, rewording the Rule or changing the model makes Rulebook ask Jev again.

Pass or fail is decided again on every run, so changing a Rule's `pass-threshold` reuses the cached Scores. When a cached file has a single Score that now falls within a Rule's `margin`, Rulebook judges it again, with its reruns, and replaces the entry. A request Jev didn't answer is never cached.

The cache is `.rulebook/cache.sqlite`, next to the Rulebook file, or in the current directory for a `--rule` run. `--cache-dir <dir>` keeps it in `<dir>` instead, which lets several repos share one cache or a CI job save and restore it. Add `.rulebook/` to your `.gitignore`: Rulebook doesn't do it for you, and a committed cache would let anyone make a file pass by editing it.

Entries never expire. To clear the cache, delete `.rulebook/`. To re-judge files once without clearing it, pass `--no-cache`, which asks Jev again and stores the new Scores. If the cache can't be opened, read or written, Rulebook stops with a tool error rather than run without it.

## Comparing wordings of a Rule

Rewording a Rule can move many files across its pass threshold. `rulebook compare` shows how: it asks Jev about each file under two or more wordings and prints each file's Score under each one, side by side, so you can get a feel for the wordings before you set a pass threshold.

```sh
rulebook compare --only "<rule name>" --rule "<another wording>" [--rule "<a third wording>"...] [files...] [--rulebook <path>] [--concurrency <n>]
rulebook compare --rule "<wording>" --rule "<another wording>" [--rule "<a third wording>"...] <files...> [--concurrency <n>]
```

- With `--only`, Rule 1 is the entry of that name in the Rulebook file, found as in a check run: `--rulebook <path>`, or the nearest `rulebook.yml`. Each `--rule` is a further Rule, numbered 2, 3 and so on, and at least one is needed. With no files, `compare` uses the files the entry's `files` select. With files, it keeps only those the entry selects. An unknown name is the same tool error as in a check run.
- Without `--only`, the `--rule`s are Rules 1, 2, 3 in the order given. At least two are needed, files are required, and `--rulebook` is a tool error.

The first lines print each Rule's number and text. A table follows, with one row per file sorted by path, one column per Rule, and a final `Mean` row:

```text
Rule 1: Never use the any type.
Rule 2: Never use any.
                 Rule 1  Rule 2
src/a.ts           0.61    0.48
src/long/b.ts      0.59    0.58
Mean               0.60    0.53
```

`compare` doesn't judge. It has no pass threshold, margin or reruns, and reports no pass, fail or **Uncertain**: each Score is a single answer from Jev, so an entry's own pass threshold, margin and reruns are ignored. It never reads or writes the [Verdict cache](#verdict-cache), so every Score is a fresh answer. Comparing a Rule with its own text therefore shows how much Jev's Scores vary from run to run.

It exits `0` whatever the Scores. A file Jev doesn't answer is a tool error and exits `2`, as in a check run, and so do the errors above. Rate limits, `--concurrency` and missing Jev credentials work as they do in a check run. `compare` accepts only `--rule`, `--only`, `--rulebook` and `--concurrency`; `--fail-fast`, `--pass-threshold`, `--margin`, `--reruns`, `--cache-dir` and `--no-cache` are rejected.

Because the first argument that isn't a flag picks the subcommand, a check run on a file literally named `compare` must give it first as `./compare`.

## As a pre-commit check

Pass the staged files. Rulebook skips the ones no Rule applies to, and a file that was only renamed costs no call because its Scores are in the [Verdict cache](#verdict-cache):

```sh
npx rulebook $(git diff --cached --name-only --diff-filter=ACMR)
```

The exit code fails the commit when a file breaks a Rule or Rulebook can't finish. If a Rule fails commits at random on files that score near its pass threshold, give it a `margin` and `reruns` (see [Borderline Scores](#borderline-scores)).

## Development

```sh
bun install
cp .env.example .env   # then fill in RULEBOOK_JEV_API_KEY, for live runs
```

```sh
bun check              # format check, lint, types and tests
bun check --no-script  # types only
bun test               # tests only
bunx oxfmt             # format
bun run rulebook       # check the files this repo's rulebook.yml selects (live, needs .env)
bun run build          # bundle the CLI for Node into dist/rulebook.js
```

The tests run offline against a fake decision model.

To publish, bump `version` in `package.json` and run `npm publish`. Its `prepack` step builds `dist/rulebook.js`, which bundles every dependency, so the published package installs nothing else. Read [`CODING_STANDARDS.md`](CODING_STANDARDS.md) before changing code.
