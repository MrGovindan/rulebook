import { Duration, Effect, Option, Predicate, Schedule, Schema } from 'effect'
import { Decision } from 'effect/ai'
import type { AiError, DecisionModel } from 'effect/ai'
import { RATE_LIMIT_MAX_ATTEMPTS, UnansweredFile } from './rulebook.ts'
import type { SourceFile } from './read-files.ts'
import type { RateLimited, Rule } from './rulebook.ts'

const RATE_LIMIT_FIRST_BACKOFF = Duration.seconds(1)
export const RATE_LIMIT_LONGEST_BACKOFF = Duration.seconds(60)

export interface AskingJev {
  readonly decisionModel: DecisionModel.DecisionModel
  readonly onRateLimited: (rateLimited: RateLimited) => Effect.Effect<void>
}

export const askJevHowLikelyTheFileFollows = (
  { decisionModel, onRateLimited }: AskingJev,
  rule: Rule,
  file: SourceFile,
) =>
  Effect.gen(function* () {
    const response = yield* decisionModel.decide(followsTheRule(rule), { input: { content: file.content } }).pipe(
      Effect.retry(retryWhileRateLimited(file.path, onRateLimited)),
      Effect.mapError(
        ({ reason: { _tag, message } }) => new UnansweredFile({ path: file.path, reason: _tag, description: message }),
      ),
    )
    return response.answers.follows.probability
  })

const retryWhileRateLimited = (path: string, onRateLimited: AskingJev['onRateLimited']) =>
  Schedule.exponential(RATE_LIMIT_FIRST_BACKOFF).pipe(
    Schedule.jittered,
    Schedule.setInputType<AiError.AiError>(),
    Schedule.modifyDelay(({ input: { reason }, duration }) => {
      const backoff = Duration.min(roundedUpForReadability(duration), RATE_LIMIT_LONGEST_BACKOFF)
      const maybeRetryAfter = isRateLimit(reason) ? Option.fromNullishOr(reason.retryAfter) : Option.none()
      return Effect.succeed(Option.getOrElse(maybeRetryAfter, () => backoff))
    }),
    Schedule.while(({ input: { reason } }) => isRateLimit(reason)),
    Schedule.upTo({ times: RATE_LIMIT_MAX_ATTEMPTS - 1 }),
    Schedule.tap(({ attempt, duration }) => onRateLimited({ path, wait: duration, attempt: attempt + 1 })),
  )

const isRateLimit = (reason: AiError.AiErrorReason) => Predicate.isTagged(reason, 'RateLimitError')

const roundedUpForReadability = (duration: Duration.Duration) =>
  Duration.seconds(Math.ceil(Duration.toSeconds(duration)))

const followsTheRule = (rule: Rule) =>
  Decision.make({
    input: Schema.Struct({ content: Schema.String }),
    decisions: {
      follows: Decision.probability({
        instructions: rule,
        criteria: { true: 'The file follows the rule.', false: 'The file breaks the rule.' },
      }),
    },
  })
