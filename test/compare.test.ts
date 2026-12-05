import { describe, expect, test } from 'bun:test'
import { formatNoRuleApplies, formatUnknownRuleNames, ONLY_WITHOUT_RULE_LINE } from '../src/report.ts'
import { fixture, otherRule, otherRuleName, rule, ruleName, runCompare, twoRules } from './support.ts'

const followsPath = 'test/fixtures/follows.ts'
const breaksPath = 'test/fixtures/breaks.ts'
const alsoFollowsPath = 'test/fixtures/also-follows.ts'
const thirdRule = 'Names say what a thing is.'

const rulebookFlags = (name: string) => ['--rulebook', fixture(name)]

describe('compare --only with a Rulebook file', () => {
  test('asks Jev once per file per Rule and prints the Rules and a table of Scores', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare(
      [followsPath, breaksPath, '--only', ruleName, '--rulebook', twoRules, '--rule', otherRule],
      {
        [followsPath]: { [rule]: 0.61, [otherRule]: 0.48 },
        [breaksPath]: { [rule]: 0.59, [otherRule]: 0.58 },
      },
    )

    expect(outcome).toBe('succeeded')
    expect(stderr).toEqual([])
    expect(modelCalls).toBe(4)
    expect(stdout).toEqual([
      'Rule 1: Never use the any type.',
      'Rule 2: Every function has a doc comment.',
      '                          Rule 1  Rule 2',
      'test/fixtures/breaks.ts     0.59    0.58',
      'test/fixtures/follows.ts    0.61    0.48',
      'Mean                        0.60    0.53',
    ])
  })

  test('a further --rule adds a column, in the order given', async () => {
    const { stdout, modelCalls } = await runCompare(
      [followsPath, '--only', ruleName, ...rulebookFlags('two-rules.yml'), '--rule', otherRule, '--rule', thirdRule],
      { [followsPath]: { [rule]: 0.1, [otherRule]: 0.2, [thirdRule]: 0.3 } },
    )

    expect(modelCalls).toBe(3)
    expect(stdout).toEqual([
      'Rule 1: Never use the any type.',
      'Rule 2: Every function has a doc comment.',
      'Rule 3: Names say what a thing is.',
      '                          Rule 1  Rule 2  Rule 3',
      'test/fixtures/follows.ts    0.10    0.20    0.30',
      'Mean                        0.10    0.20    0.30',
    ])
  })
})

describe('compare --only with a Rule that sets its own margin and reruns', () => {
  test('still asks once per file per Rule when the entry sets its own margin and reruns', async () => {
    const { outcome, stdout, modelCalls } = await runCompare(
      [followsPath, '--only', ruleName, ...rulebookFlags('own-margin-and-reruns.yml'), '--rule', otherRule],
      { [followsPath]: { [rule]: [0.55, 0.55], [otherRule]: [0.5, 0.5] } },
    )

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(2)
    expect(stdout.slice(2)).toEqual([
      '                          Rule 1  Rule 2',
      'test/fixtures/follows.ts    0.55    0.50',
      'Mean                        0.55    0.50',
    ])
  })
})

describe('compare --only choosing the files', () => {
  test('with no files compares the files the entry selects', async () => {
    const { outcome, stdout, modelCalls } = await runCompare(
      ['--only', ruleName, ...rulebookFlags('scoped.yml'), '--rule', otherRule],
      {
        [followsPath]: { [rule]: 0.9, [otherRule]: 0.8 },
        [alsoFollowsPath]: { [rule]: 0.7, [otherRule]: 0.6 },
      },
    )

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(4)
    expect(stdout.slice(2)).toEqual([
      '                               Rule 1  Rule 2',
      'test/fixtures/also-follows.ts    0.70    0.60',
      'test/fixtures/follows.ts         0.90    0.80',
      'Mean                             0.80    0.70',
    ])
  })

  test('leaves out a given file the entry does not select', async () => {
    const { stdout, modelCalls } = await runCompare(
      [followsPath, breaksPath, '--only', ruleName, ...rulebookFlags('scoped.yml'), '--rule', otherRule],
      { [followsPath]: { [rule]: 0.9, [otherRule]: 0.8 } },
    )

    expect(modelCalls).toBe(2)
    expect(stdout.slice(2)).toEqual([
      '                          Rule 1  Rule 2',
      'test/fixtures/follows.ts    0.90    0.80',
      'Mean                        0.90    0.80',
    ])
  })

  test('says no Rule applies when the entry selects none of the given files', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare([
      breaksPath,
      '--only',
      ruleName,
      ...rulebookFlags('scoped.yml'),
      '--rule',
      otherRule,
    ])

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual([formatNoRuleApplies(1)])
    expect(stderr).toEqual([])
    expect(modelCalls).toBe(0)
  })
})

describe('compare --only errors', () => {
  test('a --only name the Rulebook file does not have is the same tool error as in a check run', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare([
      followsPath,
      '--only',
      'Nope',
      '--rulebook',
      twoRules,
      '--rule',
      otherRule,
    ])

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([
      formatUnknownRuleNames({ path: twoRules, unknownNames: ['Nope'], knownNames: [ruleName, otherRuleName] }),
    ])
  })

  test('--only with no --rule is a tool error', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare([
      followsPath,
      '--only',
      ruleName,
      '--rulebook',
      twoRules,
    ])

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([ONLY_WITHOUT_RULE_LINE])
  })
})
