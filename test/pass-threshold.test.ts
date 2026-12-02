import { describe, expect, test } from 'bun:test'
import { INVALID_PASS_THRESHOLD_LINE } from '../src/report.ts'
import { follows, rule, run } from './support.ts'

describe('a run with a pass threshold', () => {
  test('a file at 0.6 passes with the default pass threshold', async () => {
    const { outcome, stdout } = await run([follows, '--rule', rule], { [follows]: { [rule]: 0.6 } })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
  })

  test('a file at 0.6 fails with --pass-threshold 0.7', async () => {
    const { outcome, stdout } = await run([follows, '--rule', rule, '--pass-threshold', '0.7'], {
      [follows]: { [rule]: 0.6 },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([rule, `  ${follows}: fails (follows the rule: 0.60)`, '1 of 1 files break 1 of 1 rules.'])
  })

  test('a file at exactly a custom pass threshold passes', async () => {
    const { outcome, stdout } = await run([follows, '--rule', rule, '--pass-threshold', '0.7'], {
      [follows]: { [rule]: 0.7 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
  })
})

describe('a run with a bad pass threshold', () => {
  test.each(['0', '1', '1.5', '-0.1'])('the pass threshold is not between 0 and 1 (%j)', async (passThreshold) => {
    const { outcome, stdout, stderr, modelCalls } = await run(
      [follows, '--rule', rule, '--pass-threshold', passThreshold],
      {
        [follows]: { [rule]: 0.9 },
      },
    )

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([INVALID_PASS_THRESHOLD_LINE])
    expect(modelCalls).toBe(0)
  })

  test('the pass threshold is not a number', async () => {
    const { outcome, modelCalls } = await run([follows, '--rule', rule, '--pass-threshold', 'abc'], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
  })
})
