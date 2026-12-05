import { Array, DateTime, Duration, Effect, Option, Record, Ref, Schema } from 'effect'
import { AiError, DecisionModel } from 'effect/ai'

const jevUnavailable = AiError.make({
  module: 'DecisionModel',
  method: 'decide',
  reason: new AiError.InternalProviderError({ description: 'Jev is down' }),
})

const jevRejectsTheKey = AiError.make({
  module: 'DecisionModel',
  method: 'decide',
  reason: new AiError.AuthenticationError({ kind: 'InvalidKey' }),
})

const rateLimited = (maybeRetryAfter: Option.Option<Duration.Duration>) =>
  AiError.make({
    module: 'DecisionModel',
    method: 'decide',
    reason: new AiError.RateLimitError({ retryAfter: Option.getOrUndefined(maybeRetryAfter) }),
  })

export const JEV_UNAVAILABLE = 'jev-unavailable'
export const JEV_REJECTS_THE_KEY = 'jev-rejects-the-key'
export const RATE_LIMITED = 'rate-limited'

interface RateLimitedAfter {
  readonly retryAfter: Duration.Duration
}

export const rateLimitedAfter = (retryAfter: Duration.Duration): RateLimitedAfter => ({ retryAfter })

type SingleAnswer =
  | number
  | typeof JEV_UNAVAILABLE
  | typeof JEV_REJECTS_THE_KEY
  | typeof RATE_LIMITED
  | RateLimitedAfter
type CannedAnswer = SingleAnswer | ReadonlyArray<SingleAnswer>
export type CannedAnswers = Readonly<Record<string, Readonly<Record<string, CannedAnswer>>>>

const ContentState = Schema.Struct({ content: Schema.String })
const FollowsDecisions = Schema.Struct({ follows: Schema.Struct({ instructions: Schema.String }) })

const makeCallsInFlight = Effect.gen(function* () {
  const inFlight = yield* Ref.make(0)
  const maxInFlight = yield* Ref.make(0)
  return {
    start: Effect.gen(function* () {
      const count = yield* Ref.updateAndGet(inFlight, (current) => current + 1)
      yield* Ref.update(maxInFlight, (max) => Math.max(max, count))
      yield* Effect.yieldNow
    }),
    finish: Ref.update(inFlight, (current) => current - 1),
    max: Ref.get(maxInFlight),
  }
})

// The decision model sees contents, not paths, so the canned answers are found again by the contents of their files.
const readPathsByContent = (cannedAnswers: CannedAnswers) =>
  Effect.gen(function* () {
    const entries = yield* Effect.forEach(Record.keys(cannedAnswers), (path) =>
      Effect.promise(async () => {
        const file = Bun.file(path)
        return (await file.exists()) ? Option.some(await file.text()) : Option.none()
      }).pipe(Effect.map(Option.map((content) => [content, path] as const))),
    )
    const pathsByContent: Record<string, string> = {}
    for (const [content, path] of Array.getSomes(entries)) {
      if (Record.has(pathsByContent, content)) {
        return yield* Effect.die(`Canned paths ${pathsByContent[content]} and ${path} have the same content`)
      }
      pathsByContent[content] = path
    }
    return pathsByContent
  })

const answerFromCannedAnswers = (
  cannedAnswers: CannedAnswers,
  pathsByContent: Readonly<Record<string, string>>,
  nextCallIndex: (pair: string) => Effect.Effect<number>,
  { state, decisions }: { readonly state: unknown; readonly decisions: unknown },
) =>
  Effect.gen(function* () {
    const { content } = yield* Schema.decodeUnknownEffect(ContentState)(state).pipe(Effect.orDie)
    const maybePath = Record.get(pathsByContent, content)
    if (Option.isNone(maybePath)) {
      return yield* Effect.die('No canned answer for a file with this content')
    }
    const path = maybePath.value
    const { follows: followsDecision } = yield* Schema.decodeUnknownEffect(FollowsDecisions)(decisions).pipe(
      Effect.orDie,
    )
    const maybeAnswer = Record.get(cannedAnswers, path).pipe(
      Option.flatMap((answersByRule) => Record.get(answersByRule, followsDecision.instructions)),
    )
    if (Option.isNone(maybeAnswer)) {
      return yield* Effect.die(`No canned answer for ${path} against ${followsDecision.instructions}`)
    }
    const callIndex = yield* nextCallIndex(`${path} against ${followsDecision.instructions}`)
    const answer = yield* pickAnswer(maybeAnswer.value, callIndex, `${path} against ${followsDecision.instructions}`)
    if (answer === JEV_UNAVAILABLE) {
      return yield* jevUnavailable
    }
    if (answer === JEV_REJECTS_THE_KEY) {
      return yield* jevRejectsTheKey
    }
    if (answer === RATE_LIMITED) {
      return yield* rateLimited(Option.none())
    }
    if (typeof answer === 'object') {
      return yield* rateLimited(Option.some(answer.retryAfter))
    }
    return {
      answers: { follows: { _tag: 'Probability' as const, probability: answer } },
      usage: { inputTokens: undefined, outputTokens: undefined },
    }
  })

const isSequence = (answer: CannedAnswer): answer is ReadonlyArray<SingleAnswer> => Array.isArray(answer)

const pickAnswer = (answer: CannedAnswer, callIndex: number, pair: string) => {
  if (!isSequence(answer)) {
    return Effect.succeed(answer)
  }
  return Option.match(Array.get(answer, callIndex), {
    onNone: () => Effect.die(`Canned answers for ${pair} ran out at call ${callIndex + 1}`),
    onSome: Effect.succeed,
  })
}

export const makeFakeDecisionModel = (cannedAnswers: CannedAnswers) =>
  Effect.gen(function* () {
    const pathsByContent = yield* readPathsByContent(cannedAnswers)
    const modelCalls = yield* Ref.make(0)
    const callTimes = yield* Ref.make<ReadonlyArray<DateTime.Utc>>([])
    const callCounts = yield* Ref.make<Readonly<Record<string, number>>>({})
    const nextCallIndex = (pair: string) =>
      Ref.modify(callCounts, (counts) => {
        const callIndex = Record.get(counts, pair).pipe(Option.getOrElse(() => 0))
        return [callIndex, { ...counts, [pair]: callIndex + 1 }] as const
      })
    const callsInFlight = yield* makeCallsInFlight
    const decisionModel = yield* DecisionModel.make({
      decide: ({ state, decisions }: { readonly state: unknown; readonly decisions: unknown }) =>
        Effect.gen(function* () {
          yield* Ref.update(modelCalls, (count) => count + 1)
          const now = yield* DateTime.now
          yield* Ref.update(callTimes, Array.append(now))
          yield* callsInFlight.start
          return yield* answerFromCannedAnswers(cannedAnswers, pathsByContent, nextCallIndex, { state, decisions })
        }).pipe(Effect.ensuring(callsInFlight.finish)),
    })
    return {
      decisionModel,
      modelCalls: Ref.get(modelCalls),
      callTimes: Ref.get(callTimes),
      maxCallsInFlight: callsInFlight.max,
    }
  })
