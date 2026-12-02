import { Array, Match, Option } from 'effect'
import { failingJudgment } from './rulebook.ts'
import type { RuleName, ToolError, Verdict } from './rulebook.ts'

interface FailingVerdict {
  readonly path: string
  readonly ruleName: RuleName
  readonly score: number
}

export const formatNotJudged = (notJudged: number, total: number) =>
  `Stopped at the first failing file (--fail-fast): ${notJudged} of ${total} verdicts not judged.`

const toFailingVerdict = (verdict: Verdict) =>
  Option.map(failingJudgment(verdict), ({ score }): FailingVerdict => ({
    path: verdict.path,
    ruleName: verdict.ruleName,
    score,
  }))

export const formatNoRuleApplies = (fileCount: number) => `No rule applies to any of the ${fileCount} files.`

export const formatVerdicts = (verdicts: ReadonlyArray<Verdict>, fileCount: number): ReadonlyArray<string> => {
  if (Array.isReadonlyArrayEmpty(verdicts)) {
    return [formatNoRuleApplies(fileCount)]
  }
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

const formatBrokenRule = (ruleName: RuleName, failing: ReadonlyArray<FailingVerdict>) => {
  const failingForRule = Array.filter(failing, (verdict) => verdict.ruleName === ruleName)
  return [ruleName, ...Array.map(failingForRule, (verdict) => `  ${formatFailingVerdict(verdict)}`)]
}

export const INVALID_PASS_THRESHOLD_LINE = 'rulebook: --pass-threshold must be greater than 0 and less than 1'

export const RULE_AND_RULEBOOK_CONFLICT_LINE = "rulebook: --rule and --rulebook can't be used together"

export const formatNoRulebookFile = (directory: string) =>
  `rulebook: no rulebook.yml in ${directory} or any parent; pass --rule or --rulebook`

export const formatPassThresholdIgnored = (rulebookPath: string) =>
  `rulebook: warning: --pass-threshold is ignored for Rules in ${rulebookPath}; each sets its own pass-threshold`

export const INVALID_CONCURRENCY_LINE = 'rulebook: --concurrency must be a whole number of at least 1'

export const formatToolErrorLines = (error: ToolError): ReadonlyArray<string> =>
  Match.value(error).pipe(
    Match.tag('EmptyRule', () => ['rulebook: --rule must not be empty']),
    Match.tag('NoRulebookFile', ({ directory }) => [formatNoRulebookFile(directory)]),
    Match.tag('RuleAndRulebookConflict', () => [RULE_AND_RULEBOOK_CONFLICT_LINE]),
    Match.tag('InvalidPassThreshold', () => [INVALID_PASS_THRESHOLD_LINE]),
    Match.tag('InvalidConcurrency', () => [INVALID_CONCURRENCY_LINE]),
    Match.tag('BrokenRulebookFile', ({ path, problems }) =>
      Array.map(problems, (problem) => `rulebook: ${path}: ${problem}`),
    ),
    Match.tag('UnreadableFile', 'UnansweredFile', ({ path, reason, description }) => [
      `rulebook: ${path}: ${reason}: ${description}`,
    ]),
    Match.exhaustive,
  )

const formatFailingVerdict = ({ path, score }: FailingVerdict) =>
  `${path}: fails (follows the rule: ${score.toFixed(2)})`

export const MISSING_CONFIG_LINE =
  'rulebook: ConfigError: set JEV_API_URL, JEV_API_KEY and JEV_MODEL in .env (see .env.example)'
