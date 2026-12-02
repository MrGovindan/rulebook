import { Array, Match } from 'effect'
import type { ToolError, Verdict } from './rulebook.ts'

export const formatVerdicts = (verdicts: ReadonlyArray<Verdict>): ReadonlyArray<string> => {
  const failing = Array.filter(verdicts, (verdict) => !verdict.isPass)
  const hasFailingFile = Array.isReadonlyArrayNonEmpty(failing)
  return hasFailingFile
    ? [...Array.map(failing, formatFailingVerdict), `${failing.length} of ${verdicts.length} files fail the rule.`]
    : [`${verdicts.length} files follow the rule.`]
}

export const formatToolError = (error: ToolError): string =>
  Match.value(error).pipe(
    Match.tag('EmptyRule', () => 'rulebook: --rule must not be empty'),
    Match.tag(
      'UnreadableFile',
      'UnansweredFile',
      ({ path, reason, description }) => `rulebook: ${path}: ${reason}: ${description}`,
    ),
    Match.exhaustive,
  )

const formatFailingVerdict = ({ path, probability }: Verdict) =>
  `${path}: fails (follows the rule: ${probability.toFixed(2)})`

export const MISSING_CONFIG_LINE =
  'rulebook: ConfigError: set JEV_API_URL, JEV_API_KEY and JEV_MODEL in .env (see .env.example)'
