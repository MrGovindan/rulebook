import { Array, Effect, FileSystem, IgnoreFile, Option, Order, Path, PathFilter, Schema, SchemaIssue } from 'effect'
import type { PlatformError } from 'effect'
import { Yaml } from 'effect/encoding'
import {
  BrokenRulebookFile,
  DEFAULT_PASS_THRESHOLD,
  Margin,
  NoFilesGiven,
  NoRulebookFile,
  OnlyAndRuleConflict,
  PassThreshold,
  Reruns,
  Rule,
  RuleAndRulebookConflict,
  RuleName,
  UnknownRuleNames,
  UnreadableFile,
} from './rulebook.ts'
import type { Rerunning, RulebookRule } from './rulebook.ts'

export const PATTERN_OUTSIDE_DIRECTORY =
  'A pattern must be relative to the Rulebook file\'s directory, without ".." segments or an escaped "/"'

const isRelativePattern = Schema.makeFilter((pattern: string) =>
  Option.isSome(Option.liftThrowable(PathFilter.select)([pattern])) ? undefined : PATTERN_OUTSIDE_DIRECTORY,
)

const RulebookFileRule = Schema.Struct({
  name: RuleName.check(Schema.isPattern(/^[^\r\n]*$/u)),
  rule: Rule,
  'pass-threshold': PassThreshold,
  margin: Schema.OptionFromOptionalKey(Margin),
  reruns: Schema.OptionFromOptionalKey(Reruns),
  files: Schema.Array(Schema.String.check(isRelativePattern)).check(Schema.isMinLength(1)),
})

const hasUniqueNames = Schema.makeFilter((rules: ReadonlyArray<{ readonly name: RuleName }>) =>
  Array.flatMap(rules, ({ name }, index) => {
    const isRepeat = Array.findFirstIndex(rules, (other) => other.name === name).pipe(
      Option.exists((first) => first < index),
    )
    return isRepeat ? [{ path: [index, 'name'], issue: `Duplicate name ${JSON.stringify(name)}` }] : []
  }),
)

const RulebookFile = Schema.Struct({
  rules: Schema.Array(RulebookFileRule).check(Schema.isMinLength(1), hasUniqueNames),
})

type RulebookFileError =
  | NoRulebookFile
  | RuleAndRulebookConflict
  | OnlyAndRuleConflict
  | UnknownRuleNames
  | UnreadableFile
  | BrokenRulebookFile

export interface RuleSource {
  readonly maybeRule: Option.Option<Rule>
  readonly maybeGivenRulebookFilePath: Option.Option<string>
  readonly onlyRuleNames: ReadonlyArray<RuleName>
  readonly maybePassThreshold: Option.Option<PassThreshold>
  readonly maybeMargin: Option.Option<Margin>
  readonly maybeReruns: Option.Option<Reruns>
}

export interface RulesRead {
  readonly rules: ReadonlyArray<RulebookRule>
  readonly maybeRulebookFilePath: Option.Option<string>
  readonly listFilesTheRulesSelect: Effect.Effect<
    ReadonlyArray<string>,
    NoFilesGiven | UnreadableFile,
    FileSystem.FileSystem | Path.Path
  >
}

export const RULEBOOK_FILE_NAME = 'rulebook.yml'

export const readRules = ({
  maybeRule,
  maybeGivenRulebookFilePath,
  onlyRuleNames,
  maybePassThreshold,
  maybeMargin,
  maybeReruns,
}: RuleSource): Effect.Effect<RulesRead, RulebookFileError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const isRuleAndRulebookConflicting = Option.isSome(maybeRule) && Option.isSome(maybeGivenRulebookFilePath)
    if (isRuleAndRulebookConflicting) {
      return yield* new RuleAndRulebookConflict()
    }
    const isOnlyAndRuleConflicting = Option.isSome(maybeRule) && Array.isReadonlyArrayNonEmpty(onlyRuleNames)
    if (isOnlyAndRuleConflicting) {
      return yield* new OnlyAndRuleConflict()
    }
    if (Option.isSome(maybeRule)) {
      const passThreshold = Option.getOrElse(maybePassThreshold, () => DEFAULT_PASS_THRESHOLD)
      const rules = [makeRuleFromFlags(maybeRule.value, passThreshold, toRerunning(maybeMargin, maybeReruns))]
      return { rules, maybeRulebookFilePath: Option.none(), listFilesTheRulesSelect: Effect.fail(new NoFilesGiven()) }
    }
    const rulebookFilePath = yield* Option.match(maybeGivenRulebookFilePath, {
      onNone: () => findRulebookFile,
      onSome: Effect.succeed,
    })
    const { rules, listFilesTheRulesSelect } = yield* readRulebookFile(rulebookFilePath, onlyRuleNames)
    return { rules, maybeRulebookFilePath: Option.some(rulebookFilePath), listFilesTheRulesSelect }
  })

const findRulebookFile = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const currentDirectory = process.cwd()
  const directories = Array.unfold(Option.some(currentDirectory), (maybeDirectory) =>
    Option.map(maybeDirectory, (directory) => {
      const parent = path.dirname(directory)
      return [directory, parent === directory ? Option.none() : Option.some(parent)] as const
    }),
  )
  const candidates = Array.map(directories, (directory) => path.join(directory, RULEBOOK_FILE_NAME))
  const maybeFound = yield* Effect.findFirst(candidates, (candidate) => isRegularFile(fileSystem, candidate))
  const found = yield* Effect.fromOption(maybeFound).pipe(
    Effect.mapError(() => new NoRulebookFile({ directory: currentDirectory })),
  )
  return path.relative(currentDirectory, found)
})

const isRegularFile = (fileSystem: FileSystem.FileSystem, candidate: string) =>
  fileSystem.stat(candidate).pipe(
    Effect.map(({ type }) => type === 'File'),
    Effect.orElseSucceed(() => false),
  )

const makeRuleFromFlags = (
  rule: Rule,
  passThreshold: PassThreshold,
  maybeRerunning: Option.Option<Rerunning>,
): RulebookRule => ({
  name: RuleName.make(rule),
  rule,
  passThreshold,
  maybeRerunning,
  appliesTo: () => true,
})

const toRerunning = (maybeMargin: Option.Option<Margin>, maybeReruns: Option.Option<Reruns>) =>
  Option.all({ margin: maybeMargin, reruns: maybeReruns })

const readRulebookFile = (rulebookFilePath: string, onlyRuleNames: ReadonlyArray<RuleName>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path
    const text = yield* readRulebookFileText(rulebookFilePath)
    const parsed = yield* parseYaml(text, rulebookFilePath)
    const rulebookFile = yield* decodeRulebookFile(parsed, rulebookFilePath)
    const entries = yield* selectNamedRules(rulebookFile.rules, onlyRuleNames, rulebookFilePath)
    const directory = path.dirname(path.resolve(rulebookFilePath))
    const rules = Array.map(entries, (entry) => toRulebookRule(entry, directory, path))
    const listFilesTheRulesSelect = listFilesSelectedBy(entries, directory)
    return { rules, listFilesTheRulesSelect }
  })

const selectNamedRules = (
  entries: ReadonlyArray<typeof RulebookFileRule.Type>,
  onlyRuleNames: ReadonlyArray<RuleName>,
  rulebookFilePath: string,
) => {
  if (Array.isReadonlyArrayEmpty(onlyRuleNames)) {
    return Effect.succeed(entries)
  }
  const knownNames = Array.map(entries, ({ name }) => name)
  const unknownNames = Array.difference(Array.dedupe(onlyRuleNames), knownNames)
  if (Array.isReadonlyArrayNonEmpty(unknownNames)) {
    return Effect.fail(new UnknownRuleNames({ path: rulebookFilePath, unknownNames, knownNames }))
  }
  return Effect.succeed(Array.filter(entries, ({ name }) => Array.contains(onlyRuleNames, name)))
}

const toUnreadableFile =
  (path: string) =>
  ({ reason: { _tag, description } }: PlatformError.PlatformError) =>
    new UnreadableFile({ path, reason: _tag, description: description ?? 'could not read the file' })

const listFilesSelectedBy = (entries: ReadonlyArray<typeof RulebookFileRule.Type>, directory: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const ignored = yield* readGitignore(directory)
    const pathsByRule = yield* Effect.forEach(entries, ({ files }) =>
      fileSystem
        .glob(PathFilter.restrict(PathFilter.select(files), ignored), {
          root: directory,
        })
        .pipe(Effect.mapError(toUnreadableFile(directory))),
    )
    const currentDirectory = process.cwd()
    const pathsFromCurrentDirectory = Array.map(Array.flatten(pathsByRule), (selected) =>
      path.relative(currentDirectory, path.join(directory, selected)),
    )
    return Array.sort(Array.dedupe(pathsFromCurrentDirectory), Order.String)
  })

const readGitignore = (directory: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const gitignorePath = path.join(directory, '.gitignore')
    const text = yield* fileSystem.readFileString(gitignorePath).pipe(
      Effect.catchIf(
        ({ reason: { _tag } }) => _tag === 'NotFound',
        () => Effect.succeed(''),
      ),
      Effect.mapError(toUnreadableFile(gitignorePath)),
    )
    // oxlint-disable-next-line effecttsgo/experimental-api-usage -- IgnoreFile is the only gitignore parser Effect ships
    return IgnoreFile.gitignore(text)
  })

const readRulebookFileText = (rulebookFilePath: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    return yield* fileSystem.readFileString(rulebookFilePath).pipe(Effect.mapError(toUnreadableFile(rulebookFilePath)))
  })

const parseYaml = (text: string, rulebookFilePath: string) =>
  Effect.fromResult(Yaml.parse(text)).pipe(
    Effect.mapError(({ message }) => new BrokenRulebookFile({ path: rulebookFilePath, problems: [message] })),
  )

const decodeRulebookFile = (parsed: unknown, rulebookFilePath: string) =>
  Schema.decodeUnknownEffect(RulebookFile, {
    errors: 'all',
    onExcessProperty: 'error',
    reportInput: true,
  })(parsed).pipe(
    Effect.mapError(
      ({ issue }) => new BrokenRulebookFile({ path: rulebookFilePath, problems: describeProblems(issue) }),
    ),
  )

const toRulebookRule = (entry: typeof RulebookFileRule.Type, directory: string, path: Path.Path): RulebookRule => ({
  name: entry.name,
  rule: entry.rule,
  passThreshold: entry['pass-threshold'],
  maybeRerunning: toRerunning(entry.margin, entry.reruns),
  appliesTo: appliesToFilesOf(entry.files, directory, path),
})

const describeProblems = (issue: SchemaIssue.Issue) =>
  Array.map(SchemaIssue.makeFormatterStandardSchemaV1()(issue).issues, ({ message, path }) => {
    const hasPath = path !== undefined && path.length > 0
    return hasPath ? `at ${describePath(path)}: ${message}` : message
  })

const describePath = (path: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>) =>
  Array.map(path, (segment) => {
    const key = typeof segment === 'object' ? segment.key : segment
    return typeof key === 'string' ? `[${JSON.stringify(key)}]` : `[${String(key)}]`
  }).join('')

const isOutsideDirectory = (relativePath: string, path: Path.Path) =>
  Array.head(relativePath.split(path.sep)).pipe(Option.exists((firstSegment) => firstSegment === '..'))

const appliesToFilesOf = (patterns: ReadonlyArray<string>, directory: string, path: Path.Path) => {
  const filter = PathFilter.select(patterns)
  return (givenPath: string) => {
    const relativePath = path.relative(directory, path.resolve(givenPath))
    if (isOutsideDirectory(relativePath, path)) {
      return false
    }
    return !PathFilter.excludes(filter, relativePath)
  }
}
