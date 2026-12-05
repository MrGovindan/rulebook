import { Array, Duration, Match, Option } from 'effect'
import { failingJudgment, RATE_LIMIT_MAX_ATTEMPTS, uncertainJudgment } from './rulebook.ts'
import type {
  Judgment,
  Margin,
  MissingCredentials,
  PassThreshold,
  RateLimited,
  RuleName,
  RulebookRule,
  ToolError,
  Verdict,
} from './rulebook.ts'

interface FailingVerdict {
  readonly path: string
  readonly ruleName: RuleName
  readonly score: number
}

export const formatVerdicts = (
  verdicts: ReadonlyArray<Verdict>,
  fileCount: number,
  rules: ReadonlyArray<RulebookRule>,
): ReadonlyArray<string> => {
  if (Array.isReadonlyArrayEmpty(verdicts)) {
    return [formatNoRuleApplies(fileCount)]
  }
  return [...formatOutcome(verdicts), ...formatReusedFromCache(verdicts), ...formatUncertain(verdicts, rules)]
}

const formatOutcome = (verdicts: ReadonlyArray<Verdict>): ReadonlyArray<string> => {
  const ruleNames = Array.dedupe(Array.map(verdicts, (verdict) => verdict.ruleName))
  const files = Array.dedupe(Array.map(verdicts, (verdict) => verdict.path))
  const failing = Array.getSomes(Array.map(verdicts, toFailingVerdict))
  const notJudged = Array.filter(verdicts, (verdict) => Option.isNone(verdict.judgment))
  const notJudgedLines = Array.isReadonlyArrayNonEmpty(notJudged)
    ? [formatNotJudged(notJudged.length, verdicts.length)]
    : []
  const hasFailingFile = Array.isReadonlyArrayNonEmpty(failing)
  if (!hasFailingFile) {
    return [`${files.length} files follow all ${ruleNames.length} rules.`]
  }
  const brokenRuleNames = Array.filter(ruleNames, (ruleName) =>
    Array.some(failing, (verdict) => verdict.ruleName === ruleName),
  )
  const failingFiles = Array.dedupe(Array.map(failing, (verdict) => verdict.path))
  return [
    ...Array.flatMap(brokenRuleNames, (ruleName) => formatBrokenRule(ruleName, failing)),
    `${failingFiles.length} of ${files.length} files break ${brokenRuleNames.length} of ${ruleNames.length} rules.`,
    ...notJudgedLines,
  ]
}

const formatReusedFromCache = (verdicts: ReadonlyArray<Verdict>) => {
  const judged = Array.filter(verdicts, (verdict) => Option.isSome(verdict.judgment))
  const reused = Array.filter(judged, (verdict) => verdict.isReusedFromCache)
  return Array.isReadonlyArrayNonEmpty(reused) ? [formatReused(reused.length, judged.length)] : []
}

export const formatReused = (reused: number, judged: number) => `${reused} of ${judged} Verdicts reused from cache.`

export const formatNoRuleApplies = (fileCount: number) => `No rule applies to any of the ${fileCount} files.`

const toFailingVerdict = (verdict: Verdict) =>
  Option.map(failingJudgment(verdict), ({ score }): FailingVerdict => ({
    path: verdict.path,
    ruleName: verdict.ruleName,
    score,
  }))

export const formatNotJudged = (notJudged: number, total: number) =>
  `Stopped at the first failing file (--fail-fast): ${notJudged} of ${total} verdicts not judged.`

const formatBrokenRule = (ruleName: RuleName, failing: ReadonlyArray<FailingVerdict>) => {
  const failingForRule = Array.filter(failing, (verdict) => verdict.ruleName === ruleName)
  return [ruleName, ...Array.map(failingForRule, (verdict) => `  ${formatFailingVerdict(verdict)}`)]
}

const formatFailingVerdict = ({ path, score }: FailingVerdict) =>
  `${path}: fails (follows the rule: ${score.toFixed(2)})`

export const UNCERTAIN_HEADING = 'Uncertain (still within the margin of the pass threshold after reruns):'

const formatUncertain = (verdicts: ReadonlyArray<Verdict>, rules: ReadonlyArray<RulebookRule>) => {
  const uncertainRules = Array.flatMap(rules, (rule) => formatUncertainForRule(rule, verdicts))
  return Array.isReadonlyArrayNonEmpty(uncertainRules) ? [UNCERTAIN_HEADING, ...uncertainRules] : []
}

const formatUncertainForRule = (rule: RulebookRule, verdicts: ReadonlyArray<Verdict>) => {
  const verdictsForRule = Array.filter(verdicts, (verdict) => verdict.ruleName === rule.name)
  const uncertainLines = Array.getSomes(
    Array.map(verdictsForRule, (verdict) =>
      Option.map(uncertainJudgment(verdict), (judgment) => `  ${formatUncertainVerdict(verdict.path, judgment)}`),
    ),
  )
  const { name, passThreshold, maybeRerunning } = rule
  return Option.match(maybeRerunning, {
    onNone: () => [],
    onSome: ({ margin }) =>
      Array.isReadonlyArrayNonEmpty(uncertainLines)
        ? [formatUncertainRule({ name, passThreshold, margin }), ...uncertainLines]
        : [],
  })
}

export const formatUncertainRule = ({
  name,
  passThreshold,
  margin,
}: {
  readonly name: RuleName
  readonly passThreshold: PassThreshold
  readonly margin: Margin
}) => `${name} (pass-threshold ${passThreshold.toFixed(2)}, margin ${margin.toFixed(2)})`

export const formatUncertainVerdict = (path: string, { score, samples, isPass }: Judgment) => {
  const outcome = isPass ? 'passes' : 'fails'
  const sampleList = Array.map(samples, (sample) => sample.toFixed(2)).join(', ')
  return `${path}: ${outcome} (follows the rule: ${score.toFixed(2)}; samples ${sampleList})`
}

export const RULE_AND_RULEBOOK_CONFLICT_LINE = "rulebook: --rule and --rulebook can't be used together"

export const ONLY_AND_RULE_CONFLICT_LINE = "rulebook: --only and --rule can't be used together"

export const formatUnknownRuleNames = ({
  path,
  unknownNames,
  knownNames,
}: {
  readonly path: string
  readonly unknownNames: ReadonlyArray<string>
  readonly knownNames: ReadonlyArray<string>
}) => `rulebook: ${path}: no Rule named ${formatNameList(unknownNames)}; its Rules are ${formatNameList(knownNames)}`

const formatNameList = (names: ReadonlyArray<string>) => Array.map(names, (name) => JSON.stringify(name)).join(', ')

export const NO_FILES_GIVEN_LINE = 'rulebook: --rule needs files to check'

export const formatNoRulebookFile = (directory: string) =>
  `rulebook: no rulebook.yml in ${directory} or any parent; pass --rule or --rulebook`

export const formatFlagsIgnored = (flags: ReadonlyArray<string>, rulebookPath: string) => {
  const verb = flags.length === 1 ? 'is' : 'are'
  return `rulebook: warning: ${flags.join(', ')} ${verb} ignored for Rules in ${rulebookPath}; each sets its own`
}

export const formatToolErrorLines = (error: ToolError): ReadonlyArray<string> =>
  Match.value(error).pipe(
    Match.tag('NoRulebookFile', ({ directory }) => [formatNoRulebookFile(directory)]),
    Match.tag('RuleAndRulebookConflict', () => [RULE_AND_RULEBOOK_CONFLICT_LINE]),
    Match.tag('OnlyAndRuleConflict', () => [ONLY_AND_RULE_CONFLICT_LINE]),
    Match.tag('UnknownRuleNames', ({ path, unknownNames, knownNames }) => [
      formatUnknownRuleNames({ path, unknownNames, knownNames }),
    ]),
    Match.tag('NoFilesGiven', () => [NO_FILES_GIVEN_LINE]),
    Match.tag('BrokenRulebookFile', ({ path, problems }) =>
      Array.map(problems, (problem) => `rulebook: ${path}: ${problem}`),
    ),
    Match.tag('UnreadableFile', 'UnansweredFile', ({ path, reason, description }) => [
      `rulebook: ${path}: ${reason}: ${description}`,
    ]),
    Match.tag('BrokenVerdictCache', ({ path, description }) => [`rulebook: ${path}: ${description}`]),
    Match.exhaustive,
  )

export const formatMissingCredentials = ({ keys }: MissingCredentials) =>
  `rulebook: warning: ${keys.join(', ')} not set, so no files were judged; set them in .env (see .env.example)`

export const formatRateLimited = ({ path, wait, attempt }: RateLimited) =>
  `rulebook: rate limited by Jev, retrying ${path} in ${Duration.format(wait)} (attempt ${attempt}/${RATE_LIMIT_MAX_ATTEMPTS})`
