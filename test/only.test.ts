import { describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import {
  formatReused,
  formatUncertainRule,
  formatUncertainVerdict,
  formatUnknownRuleNames,
  ONLY_AND_RULE_CONFLICT_LINE,
  UNCERTAIN_HEADING,
} from '../src/report.ts'
import { Margin, PassThreshold, RuleName } from '../src/rulebook.ts'
import {
  alsoFollows,
  breaks,
  fixture,
  follows,
  otherRule,
  otherRuleName,
  rule,
  ruleName,
  run,
  twoRules,
  withTempDirectory,
} from './support.ts'

const rulebookFlags = (name: string) => ['--rulebook', fixture(name)]

describe('--only with a Rulebook file', () => {
  test('judges just the named Rule', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, '--only', ruleName, '--rulebook', twoRules], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(1)
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
  })

  test('repeated judges each named Rule', async () => {
    const { outcome, stdout, modelCalls } = await run(
      [follows, '--only', ruleName, '--only', otherRuleName, '--rulebook', twoRules],
      { [follows]: { [rule]: 0.9, [otherRule]: 0.9 } },
    )

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(2)
    expect(stdout).toEqual(['1 files follow all 2 rules.'])
  })

  test('naming the same Rule twice judges it once', async () => {
    const { modelCalls } = await run([follows, '--only', ruleName, '--only', ruleName, '--rulebook', twoRules], {
      [follows]: { [rule]: 0.9 },
    })

    expect(modelCalls).toBe(1)
  })

  test('with no files lists only the files the named Rule selects', async () => {
    const { outcome, stdout, modelCalls } = await run(['--only', otherRuleName, ...rulebookFlags('scoped.yml')], {
      [breaks]: { [otherRule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(1)
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
  })
})

describe('--only with a Rule that sets its own margin and reruns', () => {
  test("applies the Rule's own margin and reruns", async () => {
    const { outcome, stdout, stderr, modelCalls } = await run(
      [follows, '--only', ruleName, ...rulebookFlags('own-margin-and-reruns.yml')],
      { [follows]: { [rule]: [0.55, 0.55] } },
    )

    expect(outcome).toBe('succeeded')
    expect(stderr).toEqual([])
    expect(modelCalls).toBe(2)
    expect(stdout).toEqual([
      '1 files follow all 1 rules.',
      UNCERTAIN_HEADING,
      formatUncertainRule({
        name: RuleName.make(ruleName),
        passThreshold: PassThreshold.make(0.5),
        margin: Margin.make(0.2),
      }),
      `  ${formatUncertainVerdict(follows, { score: 0.55, samples: [0.55, 0.55], isPass: true, isUncertain: true })}`,
    ])
  })
})

describe('a --only run after a full run', () => {
  test('reuses the Verdicts the full run cached', () =>
    withTempDirectory(async (directory) => {
      const cacheDirectory = join(directory, 'cache')
      const answers = { [follows]: { [rule]: 0.9, [otherRule]: 0.9 }, [alsoFollows]: { [rule]: 0.9, [otherRule]: 0.9 } }
      await run([follows, alsoFollows, '--rulebook', twoRules], answers, { cacheDirectory })
      const { outcome, stdout, modelCalls } = await run(
        [follows, alsoFollows, '--only', ruleName, '--rulebook', twoRules],
        {},
        { cacheDirectory },
      )

      expect(outcome).toBe('succeeded')
      expect(modelCalls).toBe(0)
      expect(stdout).toEqual(['2 files follow all 1 rules.', formatReused(2, 2)])
    }))
})

describe('--only with --rule', () => {
  test('is a tool error and judges nothing', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, '--only', ruleName, '--rule', rule])

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([ONLY_AND_RULE_CONFLICT_LINE])
  })
})

describe('--only with a name the Rulebook file does not have', () => {
  test('is a tool error that lists the Rules the file has', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run([
      follows,
      '--only',
      'Nope',
      '--only',
      ruleName,
      '--only',
      'Nada',
      '--rulebook',
      twoRules,
    ])

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([
      formatUnknownRuleNames({
        path: twoRules,
        unknownNames: ['Nope', 'Nada'],
        knownNames: [ruleName, otherRuleName],
      }),
    ])
  })
})
