# What do Bun and Effect 4.2 offer for reading a Rulebook file?

Research for [#7](https://github.com/MrGovindan/rulebook/issues/7). Question: which parsers can rulebook use to read a Rulebook file, how does it decode the result into typed Rules, and how can a Rule be scoped to files by glob?

Versions checked: Bun runtime `1.4.5` (`bun --version`), `bun-types` `1.4.5` (`node_modules/bun-types/package.json`, pulled in by `@types/bun` `1.4.5`), `effect` `4.2.0` (`package.json`; vendored source at `repos/effect`). Every behaviour marked "checked" was run with `bun` against those versions on 2026-12-02.

## Summary

- **Parsing.** Both Bun and Effect parse YAML, TOML, JSONC and JSON5 with no extra dependency. They differ on two points that matter to a user-facing config file:
  - **Error positions.** Effect's `Yaml`, `Toml` and `Jsonc` parsers put the line (and usually the column) in the error message. `Bun.YAML.parse`, `Bun.TOML.parse` and `Bun.JSONC.parse` throw a `SyntaxError` with **no position**. Bun only gives a position when the file is loaded with `import()`, which throws a `BuildMessage` with `position.line`, `position.column` and `position.lineText`.
  - **Strictness.** Effect's YAML parser rejects duplicate keys. Bun's keeps the last one without a word. Effect's `Jsonc` rejects trailing commas. `Bun.JSONC` accepts them.
- **Decoding.** `Schema.decodeUnknownEffect(Rulebook, { errors: "all", onExcessProperty: "error" })` turns the parsed `unknown` into typed Rules. Its `SchemaError.message` lists every problem with a path such as `at ["rules"][1]["name"]`. It cannot map a path back to a line number: no parser here returns source positions for values.
- **Config files.** `ConfigProvider` has no YAML, TOML or JSON-file provider. `fromUnknown` wraps an already-parsed object, and `fromDir` reads one file per key. For a list of Rules, read the file, parse it and decode it with `Schema`. `ConfigProvider` is not worth using here.
- **Globs.** `Bun.Glob#match` is plain string matching. `./src/a.ts` does not match `src/**/*.ts`, absolute paths only match absolute patterns, dotfiles always match, and the only negation is a leading `!` on a single pattern. Effect 4.2's `Glob` and `PathFilter` drop `./` segments, skip dotfiles unless `dot: true`, and take ordered `["src/**/*.ts", "!**/*.test.ts"]` lists. That is the include-plus-exclude scoping a Rule needs, and it needs no file system.

## 1. Bun's built-in parsers

### APIs

| Format   | Runtime API                                                                         | Import                                   | Source                                                                        |
| -------- | ----------------------------------------------------------------------------------- | ---------------------------------------- | ----------------------------------------------------------------------------- |
| YAML 1.2 | `Bun.YAML.parse(input)` returns `unknown`; a multi-document stream returns an array | `import x from "./f.yaml"` (also `.yml`) | `docs/runtime/yaml.mdx` "Runtime API", "Multi-document YAML"; `bun.d.ts:1492` |
| TOML 1.1 | `Bun.TOML.parse(input)` returns an object; dates come back as `Temporal.*` values   | `import x from "./f.toml"`               | `docs/runtime/toml.mdx` "Runtime API", "Date/times"; `bun.d.ts:1069`          |
| JSONC    | `Bun.JSONC.parse(input: string)`: `//` and `/* */` comments, trailing commas        | `import x from "./f.jsonc"`              | `bun.d.ts:1366-1392`; `docs/bundler/loaders.mdx` "jsonc"                      |
| JSON5    | `Bun.JSON5.parse(input)`                                                            | `import x from "./f.json5"`              | `docs/runtime/json5.mdx`; `bun.d.ts:2060`                                     |
| JSON     | `JSON.parse`                                                                        | `import x from "./f.json"`               | standard                                                                      |

Paths are relative to `node_modules/bun-types/`.

- An import attribute overrides the loader for any extension: `import cfg from "./my.config" with { type: "toml" }`, or dynamically `await import(path, { with: { type: "yaml" } })` (`docs/runtime/file-types.mdx` lines 15-17; `docs/bundler/loaders.mdx` "To specify a loader explicitly").
- `YAML.parse` and `TOML.parse` take a string or UTF-8 bytes. A `Bun.file()` Blob throws, so pass `await file.text()` (`bun.d.ts:1082`, `bun.d.ts:1499`).
- Bun's YAML can return cyclic objects through anchors and aliases (`yaml.mdx` "Supported YAML Features"). Effect's parser rejects recursive aliases (see section 2).

### Error reporting

The docs say only that each `parse` "throws a `SyntaxError`" (`yaml.mdx` "Error Handling", `toml.mdx` "Error Handling", `json5.mdx` "Error Handling", `bun.d.ts:1379`). Checked:

| Input                        | `Bun.*.parse` error message                                                  |
| ---------------------------- | ---------------------------------------------------------------------------- |
| YAML, bad indent on line 5   | `YAML Parse error: Unexpected token`                                         |
| TOML, `rule = ` on line 3    | `TOML Parse error: Missing value after '='; values must be on the same line` |
| TOML, duplicate key          | `TOML Parse error: Cannot redefine key 'name'`                               |
| JSONC, missing `:` on line 4 | `JSONC Parse error: Expected ":" but found ""b""`                            |

- The thrown `SyntaxError` has no document position. Its `line` and `column` properties are those of the **JavaScript call site**, not the YAML or TOML source. Checked: two different inputs gave the same `line 12, column 41`, which was the line of the `parse` call in the test script.
- **Loading the file with `import()` does report the position.** It throws a `BuildMessage` (`globals.d.ts:1060`: `position: Position | null`, `message`, `level`). Checked:
  - bad.yaml gives `{ line: 5, column: 4, lineText: "   rule: bad indent", offset: 47 }`, "Unexpected token"
  - bad.toml gives `{ line: 3, column: 8, lineText: "rule = " }`
  - bad.jsonc gives `{ line: 4, column: 13, length: 3 }`

  The catch with `import()` is that it caches modules: a long-running process cannot re-read an edited file. That is fine for a one-shot CLI, but it runs outside Effect, so the call needs `Effect.tryPromise`.

### Semantics (checked)

- **YAML**: `a: yes` and `b: on` stay strings, as the YAML 1.2 core schema says. `a: 1\na: 2` gives `{ a: 2 }` with **no error**. An empty document, or one holding only a comment, gives `null`.
- **TOML**: a duplicate key is an error.

## 2. Effect 4.2.0

### Parsers in `effect/encoding`

`import { Yaml, Toml, Jsonc, Json5, Ini } from "effect/encoding"` (`packages/effect/package.json` `"./encoding"`; `packages/effect/src/encoding/index.ts`). Each `parse(input: string)` returns `Result<unknown, EncodingError>` and never throws. `EncodingError` is a `Data.TaggedError("EncodingError")` with `{ kind: "Decode" | "Encode", module, input, message }` (`src/encoding/EncodingError.ts`).

- **`Yaml.parse` and `Yaml.parseAll`** (`src/encoding/Yaml.ts:1537`, `:1572`; module doc lines 1-40, stability `unstable`): YAML 1.2 core schema, anchors and aliases, merge keys. It rejects custom tags, `? key` explicit keys, recursive aliases and YAML 1.1. `parse` fails on a multi-document stream; use `parseAll` for that.
- **`Toml.parse`** (`src/encoding/Toml.ts:568`, `unstable`): TOML 1.1. Offset date-times come back as `Date`, and local dates and times as strings (docs at lines 548-552; checked: `d = 1979-05-27` gives `"1979-05-27"`).
- **`Jsonc.parse`** (`src/encoding/Jsonc.ts:113`, since 4.1.2): JSON plus comments only. **Trailing commas are rejected**, which is the `jsonc-parser` default profile (module doc lines 1-11; "Gotchas" lines 95-98). Its messages give a 1-based line and column.
- **`Json5.parse`** (`src/encoding/Json5.ts:46`).

Error messages (checked, same inputs as the Bun table):

| Input              | `EncodingError.message`                                    |
| ------------------ | ---------------------------------------------------------- |
| YAML bad indent    | `Unexpected indentation of 3 spaces at line 5`             |
| YAML duplicate key | `Duplicate key 'a' at line 2`                              |
| YAML unclosed `[`  | `Expected ',' at flow offset 9` (an offset, not a line)    |
| TOML `rule = `     | `Expected a value at line 3, column 8`                     |
| TOML duplicate key | `Cannot redefine existing key 'name' at line 3, column 11` |
| JSONC missing `:`  | `Invalid JSONC at line 4, column 18`                       |

Effect's own CLI uses exactly these parsers to read config files. `cli/Primitive.ts:694-702` picks `ini`, `json`, `toml` or `yaml` from the file extension (`Primitive.FileParse`, `cli/Primitive.ts:757`). That is a precedent for choosing a parser by extension.

### Schema decoding of the parsed value

- `Schema.decodeUnknownEffect(schema, options?)` (`src/Schema.ts:1535`) returns an `Effect` that fails with `SchemaError`. `decodeUnknownResult` (`:1736`) and `decodeUnknownSync` (`:1883`) are the non-Effect variants. `ai-docs/src/01_effect/02_schema/10_schema-basics.ts` shows the recommended pattern: build the decoder once with `Schema.decodeUnknownEffect(User)`, then `Effect.mapError` into a domain `TaggedError`. `src/rulebook.ts` already decodes this way with `Schema.decodeEffect`.
- `ParseOptions` (`src/SchemaAST.ts:485-540`):
  - `errors: "first"` is the default and stops at the first problem; `errors: "all"` collects every one.
  - `onExcessProperty: "ignore"` is the default and **silently strips unknown keys**; `"error"` fails on them. Use `"error"` so a misspelled key such as `fiels:` is reported.
- `SchemaError.message` is `SchemaIssue.defaultFormatter(issue)` (`src/Schema.ts:1219-1234`; `src/SchemaIssue.ts:1429-1434`). `makeFormatterStandardSchemaV1` (`SchemaIssue.ts:1303`) gives structured `{ message, path }` issues when we need to build our own output. Checked output for `{ rules: [{ name: "a", rule: "x" }, { name: "", files: "src/**" }], extra: 1 }` with `errors: "all", onExcessProperty: "error"`:

  ```
  Expected no excess property
    at ["extra"]
  Expected a value with a length of at least 1
    at ["rules"][1]["name"]
  Missing key
    at ["rules"][1]["rule"]
  Expected array | undefined
    at ["rules"][1]["files"]
  ```

- `Schema.fromJsonString(schema)` (`Schema.ts:9831`) parses and decodes a JSON string in one step. It uses `JSON.parse`, so no comments are allowed. There is no `fromYamlString` or `fromTomlString`.
- Neither Bun nor Effect gives source positions for parsed **values**, so a schema error can only say `["rules"][1]["name"]`, not "line 7".

### ConfigProvider

`src/ConfigProvider.ts` exports `fromUnknown` (`:797`), `fromEnv` and `fromEnvRecord`, `fromDotEnv` and `fromDotEnvContents`, and `fromDir` (`:1307`, one file per key, built on `FileSystem`). There is **no YAML, TOML or JSON-file provider**. `fromUnknown(parsedObject)` would let `Config` read a parsed file. But `Config` is built for scalar settings looked up by path (with empty strings treated as missing; `fromUnknown` docs lines 760-770), not for decoding a list of records. A Rulebook file is a list of Rules, so read, parse and decode with `Schema`. `ConfigProvider` adds nothing.

### FileSystem

- `FileSystem.readFileString(path, encoding?)` returns `Effect<string, PlatformError>` (`src/FileSystem.ts:321`). `src/rulebook.ts:80-92` already uses it, mapping `reason._tag` and `description` into `UnreadableFile`. `BunServices.layer` provides it (`src/main.ts:22`).
- `FileSystem.glob(input: PathFilter.Input, { root })` returns `Effect<Array<string>, PlatformError>` (`src/FileSystem.ts:136-181`). It lists root-relative, `/`-separated, sorted paths. A list such as `["**/*.ts", "!**/*.test.ts"]` mixes includes and excludes, and dotfiles are skipped unless `PathFilter.select(..., { dot: true })` is used.

## 3. Globs for scoping Rules to files

### `Bun.Glob`

API: `new Bun.Glob(pattern)`, then `.match(str): boolean`, and `.scan()` or `.scanSync()` with `{ cwd, dot, absolute, followSymlinks, onlyFiles }` (`docs/runtime/glob.mdx` "Quickstart"; `bun.d.ts:9370-9424`). Syntax: `?`, `*`, `**`, `[ab]`, `[!a]`, `{a,b}`, `{1..3}`, extglobs `?(...)` `*(...)` `+(...)` `@(...)` `!(...)`, a leading `!` that negates the whole pattern, and `\` to escape (`glob.mdx` "Supported Glob Patterns"; `bun.d.ts:9340-9362`). `node:fs` `glob` accepts an array of patterns and an `exclude` option (`glob.mdx` "Node.js fs.glob() compatibility").

`match` checked:

| Pattern             | Path                         | Result                                                          |
| ------------------- | ---------------------------- | --------------------------------------------------------------- |
| `src/**/*.ts`       | `src/a.ts`, `src/x/y/a.ts`   | true                                                            |
| `src/**/*.ts`       | `./src/a.ts`                 | **false**: no normalisation                                     |
| `src/**/*.ts`       | `/abs/repo/src/a.ts`         | false                                                           |
| `/abs/repo/**/*.ts` | `/abs/repo/src/a.ts`         | true                                                            |
| `**/*.ts`           | `/abs/a.ts`, `./a.ts`        | true: a leading `**` swallows anything                          |
| `**/*.ts`           | `.hidden/a.ts`, `src/.a.ts`  | **true**: `match` has no `dot` option, so dotfiles always match |
| `*.ts`              | `src/a.ts`                   | false                                                           |
| `!**/*.test.ts`     | `src/a.test.ts` / `src/a.ts` | false / true                                                    |
| `**/!(*.test).ts`   | `src/a.test.ts` / `src/a.ts` | false / true                                                    |
| `src/**`            | `src` / `src/a.ts`           | false / true                                                    |
| `./src/*.ts`        | `src/a.ts` / `./src/a.ts`    | false / true                                                    |
| `SRC/*.ts`          | `src/a.ts`                   | false: case-sensitive                                           |

`scan` checked: it returns cwd-relative paths without `./`, skips dot entries by default (`dot: false`), and returns absolute paths with `absolute: true`.

**What this means for rulebook.** `match` compares raw strings. Before matching, rulebook would have to make every path given on the command line relative to the Rulebook file's directory and strip `./`. A Rule's include and exclude would also have to be two separate `Glob` objects, or a `!` pattern that negates the whole pattern.

### Effect `Glob` and `PathFilter` (4.2.0)

- `Glob.make(pattern, { dot? })` and `Glob.match(glob, path)` (`src/Glob.ts:98`, `:134`; stability `experimental`). Same core syntax as `Bun.Glob`, plus POSIX classes. There are **no extglobs and no leading `!`** (`Glob.ts` make "Gotchas"). `match` ignores empty and `./` segments, and wildcards skip dot names unless `dot: true` (`Glob.ts` match "Details").
- `PathFilter` (`src/PathFilter.ts`, `unstable`) is an ordered list of include and exclude rules in which the last match wins. `PathFilter.select(["src/**/*.ts", "!**/*.test.ts"], { dot? })` (`:340`) keeps only included paths. `PathFilter.excludes(filter, path)` (`:666`) and `PathFilter.match` (`:603`) test a path without touching the disk. `IgnoreFile.gitignore(source)` and `IgnoreFile.dockerignore` (`src/IgnoreFile.ts:121`, `:193`) build a filter from ignore files. The same `PathFilter.Input` feeds `FileSystem.glob`.

Checked against the same paths:

| Call                                                 | Path                                              | Result              |
| ---------------------------------------------------- | ------------------------------------------------- | ------------------- |
| `Glob.make("src/**/*.ts")`                           | `./src/a.ts`                                      | **true**            |
| `Glob.make("src/**/*.ts")`                           | `/abs/repo/src/a.ts`                              | false               |
| `Glob.make("**/*.ts")`                               | `.hidden/a.ts`, `src/.a.ts`                       | **false** (dot off) |
| `Glob.make("**/*.ts")`                               | `/abs/a.ts`                                       | false               |
| `PathFilter.select(["src/**/*.ts","!**/*.test.ts"])` | `src/a.ts` / `./src/a.ts`                         | kept / kept         |
| same                                                 | `src/a.test.ts` / `README.md` / `src/.cache/a.ts` | excluded            |
| same                                                 | `/abs/src/a.ts`                                   | excluded (no throw) |

**What this means for rulebook.** A Rule's `files: ["src/**/*.ts", "!**/*.test.ts"]` maps directly onto `PathFilter.select`. Rulebook still has to make each path relative to the Rulebook file's directory first: both libraries match relative patterns against relative paths only, and `PathFilter.match` treats a `..` segment as a defect (`PathFilter.ts` match "Gotchas"). Both Effect modules are marked `unstable` or `experimental`, so their APIs may change in a minor release. Pin the version and cover the behaviour with tests.

## Open choices (not decided here)

- **File format.** YAML reads best for multi-line plain-English Rules, using `|` block scalars. TOML has multi-line strings too and stricter duplicate handling in both parsers. JSONC has no multi-line strings.
- **Parser.** Effect's `effect/encoding` gives line numbers in a typed `Result` and catches duplicate YAML keys. Bun's parsers are native and faster, but give no position unless the file is loaded through `import()`.
- **Matcher.** `PathFilter.select` handles include-plus-exclude lists, `./` and dotfiles in a way that suits Rule scoping. `Bun.Glob` is stable but needs more normalising around it.
