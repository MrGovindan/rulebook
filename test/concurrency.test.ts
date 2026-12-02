import { describe, expect, test } from 'bun:test'
import { INVALID_CONCURRENCY_LINE } from '../src/report.ts'
import { DEFAULT_CONCURRENCY } from '../src/rulebook.ts'
import { alsoBreaks, alsoFollows, breaks, follows, otherRule, rule, run } from './support.ts'

const thirdRule = 'Every file ends with a newline.'
const files = [follows, alsoFollows, breaks, alsoBreaks]
const rules = [rule, otherRule, thirdRule]
const allFollow = Object.fromEntries(
  files.map((file) => [file, Object.fromEntries(rules.map((eachRule) => [eachRule, 0.9]))]),
)
const ruleFlags = rules.flatMap((eachRule) => ['--rule', eachRule])

describe('a run with a concurrency', () => {
  test('at most the default concurrency of decisions run at once', async () => {
    const { outcome, modelCalls, maxCallsInFlight } = await run([...files, ...ruleFlags], allFollow)

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(12)
    expect(maxCallsInFlight).toBe(DEFAULT_CONCURRENCY)
  })

  test('at most 2 decisions run at once with --concurrency 2', async () => {
    const { outcome, modelCalls, maxCallsInFlight } = await run(
      [...files, ...ruleFlags, '--concurrency', '2'],
      allFollow,
    )

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(12)
    expect(maxCallsInFlight).toBe(2)
  })
})

describe('a run with a bad concurrency', () => {
  test.each(['0', '-1'])('the concurrency is less than 1 (%j)', async (concurrency) => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, '--rule', rule, '--concurrency', concurrency], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([INVALID_CONCURRENCY_LINE])
    expect(modelCalls).toBe(0)
  })

  test.each(['abc', '1.5'])('the concurrency is not a whole number (%j)', async (concurrency) => {
    const { outcome, modelCalls } = await run([follows, '--rule', rule, '--concurrency', concurrency], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
  })
})
