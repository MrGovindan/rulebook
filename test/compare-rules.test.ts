import { describe, expect, test } from 'bun:test'
import {
  NO_FILES_GIVEN_LINE,
  ONLY_AND_RULE_CONFLICT_LINE,
  RULEBOOK_WITHOUT_ONLY_LINE,
  TOO_FEW_RULES_TO_COMPARE_LINE,
} from '../src/report.ts'
import { otherRule, otherRuleName, rule, ruleName, run, runCompare, twoRules } from './support.ts'

const followsPath = 'test/fixtures/follows.ts'
const breaksPath = 'test/fixtures/breaks.ts'
const wordingWithNoAnswers = 'Never use any.'

describe('compare with --rule only', () => {
  test('numbers the Rules in the order given', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare(
      [followsPath, breaksPath, '--rule', rule, '--rule', wordingWithNoAnswers],
      {
        [followsPath]: { [rule]: 0.61, [wordingWithNoAnswers]: 0.48 },
        [breaksPath]: { [rule]: 0.59, [wordingWithNoAnswers]: 0.58 },
      },
    )

    expect(outcome).toBe('succeeded')
    expect(stderr).toEqual([])
    expect(modelCalls).toBe(4)
    expect(stdout).toEqual([
      'Rule 1: Never use the any type.',
      'Rule 2: Never use any.',
      '                          Rule 1  Rule 2',
      'test/fixtures/breaks.ts     0.59    0.58',
      'test/fixtures/follows.ts    0.61    0.48',
      'Mean                        0.60    0.53',
    ])
  })

  test('comparing a Rule with its own text asks Jev for each of them', async () => {
    const { stdout, modelCalls } = await runCompare([followsPath, '--rule', rule, '--rule', rule], {
      [followsPath]: { [rule]: [0.61, 0.57] },
    })

    expect(modelCalls).toBe(2)
    expect(stdout.slice(2)).toEqual([
      '                          Rule 1  Rule 2',
      'test/fixtures/follows.ts    0.61    0.57',
      'Mean                        0.61    0.57',
    ])
  })
})

describe('compare with --rule only errors', () => {
  test('a single --rule is a tool error', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare([followsPath, '--rule', rule])

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([TOO_FEW_RULES_TO_COMPARE_LINE])
  })

  test('no files is the tool error a check run gives', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare(['--rule', rule, '--rule', otherRule])

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([NO_FILES_GIVEN_LINE])
  })

  test('--rulebook without --only is a tool error', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare([
      followsPath,
      '--rule',
      rule,
      '--rule',
      otherRule,
      '--rulebook',
      twoRules,
    ])

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([RULEBOOK_WITHOUT_ONLY_LINE])
  })
})

describe('the flags of a check run that compare does not have', () => {
  for (const flag of [
    ['--fail-fast'],
    ['--pass-threshold', '0.7'],
    ['--margin', '0.1'],
    ['--reruns', '1'],
    ['--cache-dir', 'somewhere'],
    ['--no-cache'],
  ]) {
    test(`${flag.join(' ')} is rejected`, async () => {
      const { outcome, stdout, modelCalls } = await runCompare(
        [followsPath, '--rule', rule, '--rule', otherRule, ...flag],
        { [followsPath]: { [rule]: 0.5, [otherRule]: 0.5 } },
      )

      expect(outcome).toBe('hit a tool error')
      expect(stdout.join('\n')).toStartWith('USAGE\n  rulebook compare [flags]')
      expect(modelCalls).toBe(0)
    })
  }
})

describe('a check run', () => {
  test('with --only and --rule still conflicts', async () => {
    const { outcome, stderr } = await run([followsPath, '--only', ruleName, '--rule', rule])

    expect(outcome).toBe('hit a tool error')
    expect(stderr).toEqual([ONLY_AND_RULE_CONFLICT_LINE])
  })
})

describe('compare with --only given twice', () => {
  test('is a tool error and judges nothing', async () => {
    const { outcome, modelCalls } = await runCompare([
      followsPath,
      '--only',
      ruleName,
      '--only',
      otherRuleName,
      '--rulebook',
      twoRules,
      '--rule',
      otherRule,
    ])

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
  })
})
