import { Array, Match, Option } from 'effect'
import { failingJudgment } from './rulebook.ts'
import type { Rule, ToolError, Verdict } from './rulebook.ts'

interface FailingVerdict {
  readonly path: string
  readonly rule: Rule
  readonly score: number
}

export const formatNotJudged = (notJudged: number, total: number) =>
  `Stopped at the first failing file (--fail-fast): ${notJudged} of ${total} verdicts not judged.`

const toFailingVerdict = (verdict: Verdict) =>
  Option.map(failingJudgment(verdict), ({ score }): FailingVerdict => ({
    path: verdict.path,
    rule: verdict.rule,
    score,
  }))

export const formatVerdicts = (verdicts: ReadonlyArray<Verdict>): ReadonlyArray<string> => {
  const rules = Array.dedupe(Array.map(verdicts, (verdict) => verdict.rule))
  const files = Array.dedupe(Array.map(verdicts, (verdict) => verdict.path))
  const failing = Array.getSomes(Array.map(verdicts, toFailingVerdict))
  const notJudged = Array.filter(verdicts, (verdict) => Option.isNone(verdict.judgment))
  const notJudgedLines = Array.isReadonlyArrayNonEmpty(notJudged)
    ? [formatNotJudged(notJudged.length, verdicts.length)]
    : []
  const hasFailingFile = Array.isReadonlyArrayNonEmpty(failing)
  if (!hasFailingFile) {
    return [`${files.length} files follow all ${rules.length} rules.`]
  }
  const brokenRules = Array.filter(rules, (rule) => Array.some(failing, (verdict) => verdict.rule === rule))
  const failingFiles = Array.dedupe(Array.map(failing, (verdict) => verdict.path))
  return [
    ...Array.flatMap(brokenRules, (rule) => formatBrokenRule(rule, failing)),
    `${failingFiles.length} of ${files.length} files break ${brokenRules.length} of ${rules.length} rules.`,
    ...notJudgedLines,
  ]
}

const formatBrokenRule = (rule: Rule, failing: ReadonlyArray<FailingVerdict>) => {
  const failingForRule = Array.filter(failing, (verdict) => verdict.rule === rule)
  return [rule, ...Array.map(failingForRule, (verdict) => `  ${formatFailingVerdict(verdict)}`)]
}

export const INVALID_PASS_THRESHOLD_LINE = 'rulebook: --pass-threshold must be greater than 0 and less than 1'

export const INVALID_CONCURRENCY_LINE = 'rulebook: --concurrency must be a whole number of at least 1'

export const formatToolError = (error: ToolError): string =>
  Match.value(error).pipe(
    Match.tag('EmptyRule', () => 'rulebook: --rule must not be empty'),
    Match.tag('InvalidPassThreshold', () => INVALID_PASS_THRESHOLD_LINE),
    Match.tag('InvalidConcurrency', () => INVALID_CONCURRENCY_LINE),
    Match.tag(
      'UnreadableFile',
      'UnansweredFile',
      ({ path, reason, description }) => `rulebook: ${path}: ${reason}: ${description}`,
    ),
    Match.exhaustive,
  )

const formatFailingVerdict = ({ path, score }: FailingVerdict) =>
  `${path}: fails (follows the rule: ${score.toFixed(2)})`

export const MISSING_CONFIG_LINE =
  'rulebook: ConfigError: set JEV_API_URL, JEV_API_KEY and JEV_MODEL in .env (see .env.example)'
