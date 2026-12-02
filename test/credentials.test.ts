import { describe, expect, test } from 'bun:test'
import { formatMissingCredentials, formatNoRuleApplies } from '../src/report.ts'
import { MissingCredentials } from '../src/rulebook.ts'
import { breaks, follows, fixture, JEV_REJECTS_THE_KEY, rule, run, runWithoutCredentials } from './support.ts'

describe('a run without the Jev credentials', () => {
  test('a missing key skips the check with a warning, judges nothing and succeeds', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runWithoutCredentials(
      [follows, breaks, '--rule', rule],
      ['RULEBOOK_JEV_API_KEY'],
    )

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([formatMissingCredentials(new MissingCredentials({ keys: ['RULEBOOK_JEV_API_KEY'] }))])
    expect(modelCalls).toBe(0)
  })

  test('the warning names every missing key', async () => {
    const { stderr } = await runWithoutCredentials(
      [follows, '--rule', rule],
      ['RULEBOOK_JEV_API_URL', 'RULEBOOK_JEV_MODEL'],
    )

    expect(stderr).toEqual([
      formatMissingCredentials(new MissingCredentials({ keys: ['RULEBOOK_JEV_API_URL', 'RULEBOOK_JEV_MODEL'] })),
    ])
  })

  test('no Rule applies to any file, so there is nothing to skip and no warning', async () => {
    const { outcome, stdout, stderr } = await runWithoutCredentials(
      [follows, breaks, '--rulebook', fixture('nobody.yml')],
      ['RULEBOOK_JEV_API_KEY'],
    )

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual([formatNoRuleApplies(2)])
    expect(stderr).toEqual([])
  })

  test('an unreadable file is still a tool error', async () => {
    const missing = fixture('does-not-exist.ts')
    const { outcome, stderr } = await runWithoutCredentials([missing, '--rule', rule], ['RULEBOOK_JEV_API_KEY'])

    expect(outcome).toBe('hit a tool error')
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toStartWith(`rulebook: ${missing}: NotFound`)
  })
})

describe('a run with credentials Jev rejects', () => {
  test('the rejected key is a tool error', async () => {
    const { outcome, stdout, stderr } = await run([follows, '--rule', rule], {
      [follows]: { [rule]: JEV_REJECTS_THE_KEY },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toStartWith(`rulebook: ${follows}: AuthenticationError`)
  })
})
