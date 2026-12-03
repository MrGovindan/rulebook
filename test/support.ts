import { NodeServices } from '@effect/platform-node'
import { Array, Effect, Layer, Option, Record, Ref, Result, Schema } from 'effect'
import { AiError, DecisionModel } from 'effect/ai'
import { Command, TerminalCapabilities } from 'effect/cli'
import { TestConsole } from 'effect/testing'
import packageJson from '../package.json' with { type: 'json' }
import { rulebook } from '../src/cli.ts'
import { DecisionModelAccess, MissingCredentials } from '../src/rulebook.ts'

export const fixture = (name: string) => `${import.meta.dir}/fixtures/${name}`

export const follows = fixture('follows.ts')
export const alsoFollows = fixture('also-follows.ts')
export const breaks = fixture('breaks.ts')
export const alsoBreaks = fixture('also-breaks.ts')
export const rule = 'Never use the any type.'
export const otherRule = 'Every function has a doc comment.'
export const ruleName = 'No any type'
export const otherRuleName = 'Doc comments'
export const twoRules = fixture('two-rules.yml')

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

export const JEV_UNAVAILABLE = 'jev-unavailable'
export const JEV_REJECTS_THE_KEY = 'jev-rejects-the-key'
type CannedAnswer = number | ReadonlyArray<number> | typeof JEV_UNAVAILABLE | typeof JEV_REJECTS_THE_KEY
type CannedAnswers = Readonly<Record<string, Readonly<Record<string, CannedAnswer>>>>

const PathState = Schema.Struct({ path: Schema.String })
const FollowsDecisions = Schema.Struct({ follows: Schema.Struct({ instructions: Schema.String }) })

const plainTerminal = Layer.succeed(TerminalCapabilities.TerminalCapabilities, {
  canColor: false,
  canAnimate: false,
  canPrompt: false,
})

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

const answerFromCannedAnswers = (
  cannedAnswers: CannedAnswers,
  nextCallIndex: (pair: string) => Effect.Effect<number>,
  { state, decisions }: { readonly state: unknown; readonly decisions: unknown },
) =>
  Effect.gen(function* () {
    const { path } = yield* Schema.decodeUnknownEffect(PathState)(state).pipe(Effect.orDie)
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
    return {
      answers: { follows: { _tag: 'Probability' as const, probability: answer } },
      usage: { inputTokens: undefined, outputTokens: undefined },
    }
  })

const pickAnswer = (answer: CannedAnswer, callIndex: number, pair: string) => {
  if (typeof answer === 'string' || typeof answer === 'number') {
    return Effect.succeed(answer)
  }
  return Option.match(Array.get(answer, callIndex), {
    onNone: () => Effect.die(`Canned answers for ${pair} ran out at call ${callIndex + 1}`),
    onSome: Effect.succeed,
  })
}

export const run = (args: ReadonlyArray<string>, cannedAnswers: CannedAnswers = {}) =>
  runCommand(args, cannedAnswers, [])

export const runWithoutCredentials = (args: ReadonlyArray<string>, missingKeys: ReadonlyArray<string>) =>
  runCommand(args, {}, missingKeys)

const runCommand = (args: ReadonlyArray<string>, cannedAnswers: CannedAnswers, missingKeys: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const modelCalls = yield* Ref.make(0)
    const callCounts = yield* Ref.make<Readonly<Record<string, number>>>({})
    const nextCallIndex = (pair: string) =>
      Ref.modify(callCounts, (counts) => {
        const callIndex = Record.get(counts, pair).pipe(Option.getOrElse(() => 0))
        return [callIndex, { ...counts, [pair]: callIndex + 1 }] as const
      })
    const callsInFlight = yield* makeCallsInFlight
    const fakeDecisionModel = DecisionModel.make({
      decide: ({ state, decisions }: { readonly state: unknown; readonly decisions: unknown }) =>
        Effect.gen(function* () {
          yield* Ref.update(modelCalls, (count) => count + 1)
          yield* callsInFlight.start
          return yield* answerFromCannedAnswers(cannedAnswers, nextCallIndex, { state, decisions })
        }).pipe(Effect.ensuring(callsInFlight.finish)),
    })
    const hasCredentials = missingKeys.length === 0
    const fakeDecisionModelAccess = Layer.effect(
      DecisionModelAccess,
      hasCredentials
        ? Effect.map(fakeDecisionModel, Result.succeed)
        : Effect.succeed(Result.fail(new MissingCredentials({ keys: missingKeys }))),
    )
    const context = yield* Layer.build(
      Layer.mergeAll(fakeDecisionModelAccess, NodeServices.layer, TestConsole.layer, plainTerminal),
    )
    const outcome = yield* Command.runWith(rulebook, { version: packageJson.version })(args).pipe(
      Effect.provideContext(context),
      Effect.as('succeeded'),
      Effect.catchTag('RuleBroken', () => Effect.succeed('broke the rule')),
      Effect.orElseSucceed(() => 'hit a tool error'),
    )
    return {
      outcome,
      stdout: yield* TestConsole.logLines.pipe(Effect.provideContext(context)),
      stderr: yield* TestConsole.errorLines.pipe(Effect.provideContext(context)),
      modelCalls: yield* Ref.get(modelCalls),
      maxCallsInFlight: yield* callsInFlight.max,
    }
  }).pipe(Effect.scoped, Effect.runPromise)
