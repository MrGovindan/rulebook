import { describe, expect, test } from 'bun:test'
import { DEFAULT_PASS_THRESHOLD } from '../src/rulebook.ts'
import {
  follows,
  alsoFollows,
  breaks,
  alsoBreaks,
  rule,
  otherRule,
  ruleName,
  otherRuleName,
  twoRules,
  run,
  fixture,
  JEV_UNAVAILABLE,
} from './support.ts'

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

  test('a file at exactly the default pass threshold passes', async () => {
    const { outcome, stdout } = await run([follows, '--rule', rule], {
      [follows]: { [rule]: DEFAULT_PASS_THRESHOLD },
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

describe('a run with a Rulebook file of several Rules', () => {
  test('every file follows both Rules, so the run succeeds and prints only the summary', async () => {
    const { outcome, stdout, stderr } = await run([follows, alsoFollows, '--rulebook', twoRules], {
      [follows]: { [rule]: 0.9, [otherRule]: 0.8 },
      [alsoFollows]: { [rule]: 0.7, [otherRule]: 0.6 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['2 files follow all 2 rules.'])
    expect(stderr).toEqual([])
  })

  test('one Rule fails for one file and the other passes everywhere, so only that Rule name is listed', async () => {
    const { outcome, stdout } = await run([follows, breaks, '--rulebook', twoRules], {
      [follows]: { [rule]: 0.9, [otherRule]: 0.8 },
      [breaks]: { [rule]: 0.2, [otherRule]: 0.9 },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      ruleName,
      `  ${breaks}: fails (follows the rule: 0.20)`,
      '1 of 2 files break 1 of 2 rules.',
    ])
  })

  test('both Rules fail for different files, so two groups are listed in the order of the Rulebook file', async () => {
    const { outcome, stdout } = await run([follows, alsoBreaks, breaks, '--rulebook', twoRules], {
      [follows]: { [rule]: 0.9, [otherRule]: 0.8 },
      [breaks]: { [rule]: 0.1, [otherRule]: 0.9 },
      [alsoBreaks]: { [rule]: 0.9, [otherRule]: 0.3 },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      ruleName,
      `  ${breaks}: fails (follows the rule: 0.10)`,
      otherRuleName,
      `  ${alsoBreaks}: fails (follows the rule: 0.30)`,
      '2 of 3 files break 2 of 2 rules.',
    ])
  })
})

describe('a run with a Rulebook file whose Rules overlap', () => {
  test('a file that fails both Rules is listed under each and counted once', async () => {
    const { outcome, stdout } = await run([breaks, follows, '--rulebook', twoRules], {
      [breaks]: { [rule]: 0.1, [otherRule]: 0.2 },
      [follows]: { [rule]: 0.9, [otherRule]: 0.8 },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      ruleName,
      `  ${breaks}: fails (follows the rule: 0.10)`,
      otherRuleName,
      `  ${breaks}: fails (follows the rule: 0.20)`,
      '1 of 2 files break 2 of 2 rules.',
    ])
  })

  test('two Rules with the same text are separate Rules with separate Verdicts', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, breaks, '--rulebook', fixture('same-text.yml')], {
      [follows]: { [rule]: 0.9 },
      [breaks]: { [rule]: 0.1 },
    })

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(4)
    expect(stdout).toEqual([
      'First reading',
      `  ${breaks}: fails (follows the rule: 0.10)`,
      'Second reading',
      `  ${breaks}: fails (follows the rule: 0.10)`,
      '1 of 2 files break 2 of 2 rules.',
    ])
  })

  test('a multi-line Rule is sent to Jev as written', async () => {
    const multiLineRule = 'Comments explain why the code is the way it is,\nnever what it does.\n'
    const { outcome, stdout } = await run([follows, '--rulebook', fixture('multi-line-rule.yml')], {
      [follows]: { [multiLineRule]: 0.6 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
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

  test('neither --rule nor --rulebook is given', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows], { [follows]: { [rule]: 0.9 } })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual(['rulebook: pass --rule or --rulebook'])
    expect(modelCalls).toBe(0)
  })

  test('--rule is given twice, so Jev is never asked anything', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, '--rule', rule, '--rule', otherRule], {
      [follows]: { [rule]: 0.9, [otherRule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stdout).not.toEqual(['1 files follow all 2 rules.'])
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
