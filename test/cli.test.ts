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
const otherRule = 'Every function has a doc comment.'

const jevUnavailable = AiError.make({
  module: 'DecisionModel',
  method: 'decide',
  reason: new AiError.InternalProviderError({ description: 'Jev is down' }),
})

const JEV_UNAVAILABLE = 'jev-unavailable'
type CannedAnswer = number | typeof JEV_UNAVAILABLE
type CannedAnswers = Readonly<Record<string, Readonly<Record<string, CannedAnswer>>>>

const PathState = Schema.Struct({ path: Schema.String })
const FollowsDecisions = Schema.Struct({ follows: Schema.Struct({ instructions: Schema.String }) })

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
        decide: ({ state, decisions }: { readonly state: unknown; readonly decisions: unknown }) =>
          Effect.gen(function* () {
            yield* Ref.update(modelCalls, (count) => count + 1)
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

describe('a run with one rule', () => {
  test('every file follows the rule, so the run succeeds and prints only the summary', async () => {
    const { outcome, stdout, stderr } = await run([follows, alsoFollows, '--rule', rule], {
      [follows]: { [rule]: 0.9 },
      [alsoFollows]: { [rule]: 0.8 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['2 files follow all 1 rules.'])
    expect(stderr).toEqual([])
  })

  test('some files fail the rule, so the run breaks it and lists the failing files in input order', async () => {
    const { outcome, stdout, stderr } = await run([alsoBreaks, follows, breaks, '--rule', rule], {
      [alsoBreaks]: { [rule]: 0.05 },
      [follows]: { [rule]: 0.95 },
      [breaks]: { [rule]: 0.12 },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      rule,
      `  ${alsoBreaks}: fails (follows the rule: 0.05)`,
      `  ${breaks}: fails (follows the rule: 0.12)`,
      '2 of 3 files break 1 of 1 rules.',
    ])
    expect(stderr).toEqual([])
  })

  test('a file at exactly the cut-off passes', async () => {
    const { outcome, stdout } = await run([follows, '--rule', rule], {
      [follows]: { [rule]: FOLLOWS_THE_RULE_CUT_OFF },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
  })

  test('a path given twice is judged once and reported once', async () => {
    const { outcome, stdout, modelCalls } = await run([breaks, follows, breaks, '--rule', rule], {
      [breaks]: { [rule]: 0.1 },
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(2)
    expect(stdout).toEqual([rule, `  ${breaks}: fails (follows the rule: 0.10)`, '1 of 2 files break 1 of 1 rules.'])
  })
})

describe('a run with several rules', () => {
  test('two rules are given and every file follows both, so the run succeeds and prints only the summary', async () => {
    const { outcome, stdout, stderr } = await run([follows, alsoFollows, '--rule', rule, '--rule', otherRule], {
      [follows]: { [rule]: 0.9, [otherRule]: 0.8 },
      [alsoFollows]: { [rule]: 0.7, [otherRule]: 0.6 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['2 files follow all 2 rules.'])
    expect(stderr).toEqual([])
  })

  test('one rule fails for one file and the other passes everywhere, so only that rule is listed', async () => {
    const { outcome, stdout } = await run([follows, breaks, '--rule', rule, '--rule', otherRule], {
      [follows]: { [rule]: 0.9, [otherRule]: 0.8 },
      [breaks]: { [rule]: 0.2, [otherRule]: 0.9 },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([rule, `  ${breaks}: fails (follows the rule: 0.20)`, '1 of 2 files break 1 of 2 rules.'])
  })

  test('both rules fail for different files, so two groups are listed in the order the rules were given', async () => {
    const { outcome, stdout } = await run([follows, breaks, alsoBreaks, '--rule', otherRule, '--rule', rule], {
      [follows]: { [rule]: 0.9, [otherRule]: 0.8 },
      [breaks]: { [rule]: 0.1, [otherRule]: 0.9 },
      [alsoBreaks]: { [rule]: 0.9, [otherRule]: 0.3 },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      otherRule,
      `  ${alsoBreaks}: fails (follows the rule: 0.30)`,
      rule,
      `  ${breaks}: fails (follows the rule: 0.10)`,
      '2 of 3 files break 2 of 2 rules.',
    ])
  })
})

describe('a run where rules overlap', () => {
  test('a file that fails both rules is listed under each and counted once', async () => {
    const { outcome, stdout } = await run([breaks, follows, '--rule', rule, '--rule', otherRule], {
      [breaks]: { [rule]: 0.1, [otherRule]: 0.2 },
      [follows]: { [rule]: 0.9, [otherRule]: 0.8 },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      rule,
      `  ${breaks}: fails (follows the rule: 0.10)`,
      otherRule,
      `  ${breaks}: fails (follows the rule: 0.20)`,
      '1 of 2 files break 2 of 2 rules.',
    ])
  })

  test('the same rule given twice is judged once per file', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, breaks, '--rule', rule, '--rule', rule], {
      [follows]: { [rule]: 0.9 },
      [breaks]: { [rule]: 0.1 },
    })

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(2)
    expect(stdout).toEqual([rule, `  ${breaks}: fails (follows the rule: 0.10)`, '1 of 2 files break 1 of 1 rules.'])
  })
})

describe('a run that hits a tool error while checking', () => {
  test('Jev cannot answer, so there is one stderr line and no verdicts or summary', async () => {
    const { outcome, stdout, stderr } = await run([follows, breaks, '--rule', rule], {
      [follows]: { [rule]: 0.9 },
      [breaks]: { [rule]: JEV_UNAVAILABLE },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([`rulebook: ${breaks}: InternalProviderError: Internal provider error: Jev is down`])
  })

  test('a file is missing, so Jev is never asked anything', async () => {
    const missing = fixture('missing.ts')
    const { outcome, stdout, stderr, modelCalls } = await run([follows, missing, '--rule', rule], {
      [follows]: { [rule]: 0.9 },
    })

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
    const { outcome, stdout, stderr, modelCalls } = await run([follows], { [follows]: { [rule]: 0.9 } })

    expect(outcome).toBe('hit a tool error')
    expect(stderr).toEqual(['\nERROR\n  Missing required flag: --rule'])
    expect(stdout).toHaveLength(1)
    expect(stdout[0]).toStartWith('USAGE')
    expect(modelCalls).toBe(0)
  })

  test('one rule among several is empty, so Jev is never asked anything', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run(
      [follows, '--rule', rule, '--rule', '  ', '--rule', otherRule],
      {
        [follows]: { [rule]: 0.9, [otherRule]: 0.9 },
      },
    )

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual(['rulebook: --rule must not be empty'])
    expect(modelCalls).toBe(0)
  })

  test.each(['', '   '])('the rule is empty or whitespace-only (%j)', async (emptyRule) => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, '--rule', emptyRule], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual(['rulebook: --rule must not be empty'])
    expect(modelCalls).toBe(0)
  })
})
