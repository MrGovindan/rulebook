import { BunServices } from '@effect/platform-bun'
import { describe, expect, test } from 'bun:test'
import { Effect, Layer, Option, Record, Ref, Schema } from 'effect'
import { AiError, DecisionModel } from 'effect/ai'
import { Command, TerminalCapabilities } from 'effect/cli'
import { TestConsole } from 'effect/testing'
import { rulebook } from '../src/cli.ts'
import { FOLLOWS_THE_RULE_CUT_OFF } from '../src/rulebook.ts'

const fixture = (name: string) => `${import.meta.dir}/fixtures/${name}`

const follows = fixture('follows.ts')
const alsoFollows = fixture('also-follows.ts')
const breaks = fixture('breaks.ts')
const alsoBreaks = fixture('also-breaks.ts')
const rule = 'Never use the any type.'

const jevUnavailable = AiError.make({
  module: 'DecisionModel',
  method: 'decide',
  reason: new AiError.InternalProviderError({ description: 'Jev is down' }),
})

const JEV_UNAVAILABLE = 'jev-unavailable'
type CannedAnswers = Readonly<Record<string, number | typeof JEV_UNAVAILABLE>>

const PathState = Schema.Struct({ path: Schema.String })

const plainTerminal = Layer.succeed(TerminalCapabilities.TerminalCapabilities, {
  canColor: false,
  canAnimate: false,
  canPrompt: false,
})

const run = (args: ReadonlyArray<string>, cannedAnswers: CannedAnswers = {}) =>
  Effect.gen(function* () {
    const modelCalls = yield* Ref.make(0)
    const fakeDecisionModel = Layer.effect(
      DecisionModel.DecisionModel,
      DecisionModel.make({
        decide: ({ state }: { readonly state: unknown }) =>
          Effect.gen(function* () {
            yield* Ref.update(modelCalls, (count) => count + 1)
            const { path } = yield* Schema.decodeUnknownEffect(PathState)(state).pipe(Effect.orDie)
            const maybeAnswer = Record.get(cannedAnswers, path)
            if (Option.isNone(maybeAnswer)) {
              return yield* Effect.die(`No canned answer for ${path}`)
            }
            if (maybeAnswer.value === JEV_UNAVAILABLE) {
              return yield* jevUnavailable
            }
            return {
              answers: { follows: { _tag: 'Probability' as const, probability: maybeAnswer.value } },
              usage: { inputTokens: undefined, outputTokens: undefined },
            }
          }),
      }),
    )
    const context = yield* Layer.build(
      Layer.mergeAll(fakeDecisionModel, BunServices.layer, TestConsole.layer, plainTerminal),
    )
    const outcome = yield* Command.runWith(rulebook, { version: '0.0.0' })(args).pipe(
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
    }
  }).pipe(Effect.scoped, Effect.runPromise)

describe('a run where the files are judged', () => {
  test('every file follows the rule, so the run succeeds and prints only the summary', async () => {
    const { outcome, stdout, stderr } = await run([follows, alsoFollows, '--rule', rule], {
      [follows]: 0.9,
      [alsoFollows]: 0.8,
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['2 files follow the rule.'])
    expect(stderr).toEqual([])
  })

  test('some files fail the rule, so the run breaks it and lists the failing files in input order', async () => {
    const { outcome, stdout, stderr } = await run([alsoBreaks, follows, breaks, '--rule', rule], {
      [alsoBreaks]: 0.05,
      [follows]: 0.95,
      [breaks]: 0.12,
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      `${alsoBreaks}: fails (follows the rule: 0.05)`,
      `${breaks}: fails (follows the rule: 0.12)`,
      '2 of 3 files fail the rule.',
    ])
    expect(stderr).toEqual([])
  })

  test('a file at exactly the cut-off passes', async () => {
    const { outcome, stdout } = await run([follows, '--rule', rule], { [follows]: FOLLOWS_THE_RULE_CUT_OFF })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow the rule.'])
  })

  test('a path given twice is judged once and reported once', async () => {
    const { outcome, stdout, modelCalls } = await run([breaks, follows, breaks, '--rule', rule], {
      [breaks]: 0.1,
      [follows]: 0.9,
    })

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(2)
    expect(stdout).toEqual([`${breaks}: fails (follows the rule: 0.10)`, '1 of 2 files fail the rule.'])
  })
})

describe('a run that hits a tool error while checking', () => {
  test('Jev cannot answer, so there is one stderr line and no verdicts or summary', async () => {
    const { outcome, stdout, stderr } = await run([follows, breaks, '--rule', rule], {
      [follows]: 0.9,
      [breaks]: JEV_UNAVAILABLE,
    })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([`rulebook: ${breaks}: InternalProviderError: Internal provider error: Jev is down`])
  })

  test('a file is missing, so Jev is never asked anything', async () => {
    const missing = fixture('missing.ts')
    const { outcome, stdout, stderr, modelCalls } = await run([follows, missing, '--rule', rule], { [follows]: 0.9 })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toStartWith(`rulebook: ${missing}: NotFound: `)
    expect(modelCalls).toBe(0)
  })
})

describe('a run with a bad invocation', () => {
  test('no files are given', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run(['--rule', rule])

    expect(outcome).toBe('hit a tool error')
    expect(stderr).toEqual(['\nERROR\n  Missing required argument: files'])
    expect(stdout).toHaveLength(1)
    expect(stdout[0]).toStartWith('USAGE')
    expect(modelCalls).toBe(0)
  })

  test('no --rule is given', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows], { [follows]: 0.9 })

    expect(outcome).toBe('hit a tool error')
    expect(stderr).toEqual(['\nERROR\n  Missing required flag: --rule'])
    expect(stdout).toHaveLength(1)
    expect(stdout[0]).toStartWith('USAGE')
    expect(modelCalls).toBe(0)
  })

  test.each(['', '   '])('the rule is empty or whitespace-only (%j)', async (emptyRule) => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, '--rule', emptyRule], { [follows]: 0.9 })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual(['rulebook: --rule must not be empty'])
    expect(modelCalls).toBe(0)
  })
})
