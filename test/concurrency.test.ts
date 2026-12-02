import { describe, expect, test } from 'bun:test'
import { DEFAULT_CONCURRENCY } from '../src/rulebook.ts'
import { alsoBreaks, alsoFollows, breaks, follows, otherRule, rule, run, twoRules } from './support.ts'

const files = [follows, alsoFollows, breaks, alsoBreaks]
const rules = [rule, otherRule]
const allFollow = Object.fromEntries(
  files.map((file) => [file, Object.fromEntries(rules.map((eachRule) => [eachRule, 0.9]))]),
)
const decisionCount = files.length * rules.length

describe('a run with a concurrency', () => {
  test('at most the default concurrency of decisions run at once', async () => {
    const { outcome, modelCalls, maxCallsInFlight } = await run([...files, '--rulebook', twoRules], allFollow)

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(decisionCount)
    expect(maxCallsInFlight).toBe(DEFAULT_CONCURRENCY)
  })

  test('at most 2 decisions run at once with --concurrency 2', async () => {
    const { outcome, modelCalls, maxCallsInFlight } = await run(
      [...files, '--rulebook', twoRules, '--concurrency', '2'],
      allFollow,
    )

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(decisionCount)
    expect(maxCallsInFlight).toBe(2)
  })
})

describe('a run with a bad concurrency', () => {
  test.each(['0', '-1'])('the concurrency is less than 1 (%j)', async (concurrency) => {
    const { outcome, stderr, modelCalls } = await run([follows, '--rule', rule, '--concurrency', concurrency], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stderr.join('\n')).toContain('Invalid value for flag --concurrency')
    expect(modelCalls).toBe(0)
  })

  test.each(['abc', '1.5'])('the concurrency is not a whole number (%j)', async (concurrency) => {
    const { outcome, stderr, modelCalls } = await run([follows, '--rule', rule, '--concurrency', concurrency], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stderr.join('\n')).toContain('Invalid value for flag --concurrency')
    expect(modelCalls).toBe(0)
  })
})
