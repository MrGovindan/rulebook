import { NodeServices } from '@effect/platform-node'
import { Array, Duration, Effect, Layer, Option, Result, Tuple } from 'effect'
import { Command, TerminalCapabilities } from 'effect/cli'
import { TestClock, TestConsole } from 'effect/testing'
import packageJson from '../package.json' with { type: 'json' }
import { rulebook } from '../src/cli.ts'
import { DecisionModelAccess, MissingCredentials } from '../src/rulebook.ts'
import { VerdictCacheOnDisk } from '../src/verdict-cache.ts'
import { makeFakeDecisionModel } from './fake-decision-model.ts'
import type { CannedAnswers } from './fake-decision-model.ts'
import { makeFreshCacheDirectory } from './temp-directory.ts'

export { JEV_REJECTS_THE_KEY, JEV_UNAVAILABLE, RATE_LIMITED, rateLimitedAfter } from './fake-decision-model.ts'
export { withTempDirectory } from './temp-directory.ts'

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

const plainTerminal = Layer.succeed(TerminalCapabilities.TerminalCapabilities, {
  canColor: false,
  canAnimate: false,
  canPrompt: false,
})

const IDLE_POLL = Duration.millis(1)

// Jumping to the soonest sleep, rather than ticking, keeps time still while a fiber is between two steps,
// so the gaps the fake decision model records are exactly the waits.
const advanceTheClockToEachSleep = Effect.gen(function* () {
  const testClock = yield* TestClock.testClockWith(Effect.succeed)
  return yield* Effect.forever(
    Effect.gen(function* () {
      yield* Effect.yieldNow
      const maybeSoonestDeadline = Array.head(testClock.stateUnsafe().sleeps).pipe(Option.map(Tuple.get(0)))
      yield* Option.match(maybeSoonestDeadline, {
        onNone: () => testClock.withLive(Effect.sleep(IDLE_POLL)),
        onSome: (deadline) => testClock.setTime(deadline),
      })
    }),
  )
})

export const DEFAULT_MODEL_NAME = 'fake-model'

interface RunOptions {
  readonly modelName?: string
  readonly cacheDirectory?: string
  readonly usesDefaultCacheLocation?: boolean
}

export const run = (args: ReadonlyArray<string>, cannedAnswers: CannedAnswers = {}, options: RunOptions = {}) =>
  runCommand(args, cannedAnswers, [], options)

export const runCompare = (
  args: ReadonlyArray<string>,
  cannedAnswers: CannedAnswers = {},
  options: Omit<RunOptions, 'cacheDirectory' | 'usesDefaultCacheLocation'> = {},
) => runCommand(['compare', ...args], cannedAnswers, [], { ...options, usesDefaultCacheLocation: true })

export const runCompareWithoutCredentials = (args: ReadonlyArray<string>, missingKeys: ReadonlyArray<string>) =>
  runCommand(['compare', ...args], {}, missingKeys, { usesDefaultCacheLocation: true })

export const runWithoutCredentials = (
  args: ReadonlyArray<string>,
  missingKeys: ReadonlyArray<string>,
  options: RunOptions = {},
) => runCommand(args, {}, missingKeys, options)

const runCommand = (
  givenArgs: ReadonlyArray<string>,
  cannedAnswers: CannedAnswers,
  missingKeys: ReadonlyArray<string>,
  { modelName = DEFAULT_MODEL_NAME, cacheDirectory, usesDefaultCacheLocation = false }: RunOptions,
) =>
  Effect.gen(function* () {
    const args = usesDefaultCacheLocation
      ? givenArgs
      : [...givenArgs, '--cache-dir', cacheDirectory ?? (yield* makeFreshCacheDirectory)]
    const fakeDecisionModel = yield* makeFakeDecisionModel(cannedAnswers)
    const hasCredentials = missingKeys.length === 0
    const fakeDecisionModelAccess = Layer.effect(
      DecisionModelAccess,
      hasCredentials
        ? Effect.succeed(Result.succeed({ decisionModel: fakeDecisionModel.decisionModel, modelName }))
        : Effect.succeed(Result.fail(new MissingCredentials({ keys: missingKeys }))),
    )
    const context = yield* Layer.build(
      Layer.mergeAll(
        fakeDecisionModelAccess,
        VerdictCacheOnDisk.pipe(Layer.provide(NodeServices.layer)),
        NodeServices.layer,
        TestConsole.layer,
        TestClock.layer(),
        plainTerminal,
      ),
    )
    const outcome = yield* Command.runWith(rulebook, { version: packageJson.version })(args).pipe(
      Effect.provideContext(context),
      Effect.as('succeeded'),
      Effect.catchTag('RuleBroken', () => Effect.succeed('broke the rule')),
      Effect.orElseSucceed(() => 'hit a tool error'),
      Effect.raceFirst(advanceTheClockToEachSleep.pipe(Effect.provideContext(context))),
    )
    return {
      outcome,
      stdout: yield* TestConsole.logLines.pipe(Effect.provideContext(context)),
      stderr: yield* TestConsole.errorLines.pipe(Effect.provideContext(context)),
      modelCalls: yield* fakeDecisionModel.modelCalls,
      callTimes: yield* fakeDecisionModel.callTimes,
      maxCallsInFlight: yield* fakeDecisionModel.maxCallsInFlight,
    }
  }).pipe(Effect.scoped, Effect.runPromise)
