import { describe, expect, test } from 'bun:test'
import { formatNotJudged } from '../src/report.ts'
import {
  alsoFollows,
  breaks,
  follows,
  JEV_UNAVAILABLE,
  otherRule,
  otherRuleName,
  rule,
  run,
  twoRules,
} from './support.ts'

const answers = { [breaks]: { [rule]: 0.12 }, [follows]: { [rule]: 0.9 }, [alsoFollows]: { [rule]: 0.9 } }
const breaksFirst = [breaks, follows, alsoFollows]

describe('a run with --fail-fast', () => {
  test('stops at the first failing file', async () => {
    const { outcome, stdout, modelCalls } = await run(
      [...breaksFirst, '--rule', rule, '--fail-fast', '--concurrency', '1'],
      answers,
    )

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(1)
    expect(stdout).toEqual([
      rule,
      `  ${breaks}: fails (follows the rule: 0.12)`,
      '1 of 3 files break 1 of 1 rules.',
      formatNotJudged(2, 3),
    ])
  })

  test('judges every file without --fail-fast', async () => {
    const { outcome, stdout, modelCalls } = await run([...breaksFirst, '--rule', rule, '--concurrency', '1'], answers)

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(3)
    expect(stdout).toEqual([rule, `  ${breaks}: fails (follows the rule: 0.12)`, '1 of 3 files break 1 of 1 rules.'])
  })

  test('reports as usual when every file passes', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, alsoFollows, '--rule', rule, '--fail-fast'], answers)

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(2)
    expect(stdout).toEqual(['2 files follow all 1 rules.'])
  })
})

describe('a run with --fail-fast and a Rulebook file of several Rules or tool errors', () => {
  test('stops before judging the remaining Rules', async () => {
    const { outcome, stdout, modelCalls } = await run(
      [follows, breaks, alsoFollows, '--rulebook', twoRules, '--fail-fast', '--concurrency', '1'],
      {
        [follows]: { [rule]: 0.9, [otherRule]: 0.9 },
        [breaks]: { [rule]: 0.9, [otherRule]: 0.12 },
        [alsoFollows]: { [rule]: 0.9, [otherRule]: 0.9 },
      },
    )

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(5)
    expect(stdout).toEqual([
      otherRuleName,
      `  ${breaks}: fails (follows the rule: 0.12)`,
      '1 of 3 files break 1 of 2 rules.',
      formatNotJudged(1, 6),
    ])
  })

  test('a judgment Jev could not answer is still a tool error', async () => {
    const { outcome, stdout, stderr } = await run(
      [follows, breaks, '--rule', rule, '--fail-fast', '--concurrency', '1'],
      { [follows]: { [rule]: JEV_UNAVAILABLE }, [breaks]: { [rule]: 0.12 } },
    )

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toHaveLength(1)
  })
})
