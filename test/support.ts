import { NodeServices } from '@effect/platform-node'
import { Effect, Layer, Result } from 'effect'
import { Command, TerminalCapabilities } from 'effect/cli'
import { TestConsole } from 'effect/testing'
import packageJson from '../package.json' with { type: 'json' }
import { rulebook } from '../src/cli.ts'
import { DecisionModelAccess, MissingCredentials } from '../src/rulebook.ts'
import { VerdictCacheOnDisk } from '../src/verdict-cache.ts'
import { makeFakeDecisionModel } from './fake-decision-model.ts'
import type { CannedAnswers } from './fake-decision-model.ts'
import { makeFreshCacheDirectory } from './temp-directory.ts'

export { JEV_REJECTS_THE_KEY, JEV_UNAVAILABLE } from './fake-decision-model.ts'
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

export const DEFAULT_MODEL_NAME = 'fake-model'

interface RunOptions {
  readonly modelName?: string
  readonly cacheDirectory?: string
  readonly usesDefaultCacheLocation?: boolean
}

export const run = (args: ReadonlyArray<string>, cannedAnswers: CannedAnswers = {}, options: RunOptions = {}) =>
  runCommand(args, cannedAnswers, [], options)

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
        plainTerminal,
      ),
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
      modelCalls: yield* fakeDecisionModel.modelCalls,
      maxCallsInFlight: yield* fakeDecisionModel.maxCallsInFlight,
    }
  }).pipe(Effect.scoped, Effect.runPromise)
