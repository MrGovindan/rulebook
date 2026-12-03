import { describe, expect, test } from 'bun:test'
import {
  formatFlagsIgnored,
  formatNotJudged,
  formatUncertainRule,
  formatUncertainVerdict,
  UNCERTAIN_HEADING,
} from '../src/report.ts'
import { Margin, PassThreshold, RuleName } from '../src/rulebook.ts'
import { alsoBreaks, alsoFollows, breaks, follows, fixture, otherRule, rule, run, twoRules } from './support.ts'

const defaultFlags = ['--margin', '0.1', '--reruns', '2']
const flagNames = (flags: ReadonlyArray<string>) => flags.filter((flag) => flag.startsWith('--'))
const ownKeys = fixture('own-margin-and-reruns.yml')

const header = (name: string, passThreshold: number, margin: number) =>
  formatUncertainRule({
    name: RuleName.make(name),
    passThreshold: PassThreshold.make(passThreshold),
    margin: Margin.make(margin),
  })

const uncertainLine = (score: number, samples: readonly [number, ...number[]], isPass: boolean) =>
  `  ${formatUncertainVerdict(follows, { score, samples, isPass, isUncertain: true })}`

describe('a run without --margin and --reruns', () => {
  test('a file at the pass threshold is judged once and nothing is uncertain', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, '--rule', rule], { [follows]: { [rule]: 0.5 } })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
    expect(modelCalls).toBe(1)
  })

  test.each([
    ['--margin', '0.1'],
    ['--reruns', '2'],
  ])('with only %s %s the file is judged once and nothing is uncertain', async (flagName, value) => {
    const { outcome, stdout, modelCalls } = await run([follows, '--rule', rule, flagName, value], {
      [follows]: { [rule]: 0.5 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
    expect(modelCalls).toBe(1)
  })
})

describe('a run with --margin and --reruns', () => {
  test('a file outside the margin is judged once', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, '--rule', rule, ...defaultFlags], {
      [follows]: { [rule]: 0.8 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
    expect(modelCalls).toBe(1)
  })

  test.each([0.4, 0.6])('a first sample exactly at the margin (%d) is rerun', async (firstSample) => {
    const { modelCalls } = await run([follows, '--rule', rule, ...defaultFlags], {
      [follows]: { [rule]: [firstSample, 0.9, 0.9] },
    })

    expect(modelCalls).toBe(3)
  })

  test('a first sample at the margin is rerun even when subtracting rounds off the edge', async () => {
    const { modelCalls } = await run([follows, '--rule', rule, ...defaultFlags, '--pass-threshold', '0.35'], {
      [follows]: { [rule]: [0.45, 0.9, 0.9] },
    })

    expect(modelCalls).toBe(3)
  })

  test('reruns that move the mean out of the margin leave no Uncertain section', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, '--rule', rule, ...defaultFlags], {
      [follows]: { [rule]: [0.55, 0.9, 0.9] },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
    expect(modelCalls).toBe(3)
  })
})

describe('a run where the mean stays within the margin', () => {
  test('a passing file whose mean stays within the margin is listed as Uncertain and exits 0', async () => {
    const { outcome, stdout, modelCalls } = await run(
      [follows, '--rule', rule, '--pass-threshold', '0.55', ...defaultFlags],
      {
        [follows]: { [rule]: [0.52, 0.6, 0.59] },
      },
    )

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual([
      '1 files follow all 1 rules.',
      UNCERTAIN_HEADING,
      header(rule, 0.55, 0.1),
      uncertainLine(0.57, [0.52, 0.6, 0.59], true),
    ])
    expect(modelCalls).toBe(3)
  })

  test('a failing file whose mean stays within the margin exits 1 and is also listed as Uncertain', async () => {
    const { outcome, stdout } = await run([follows, '--rule', rule, ...defaultFlags], {
      [follows]: { [rule]: [0.49, 0.5, 0.5] },
    })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      rule,
      `  ${follows}: fails (follows the rule: 0.50)`,
      '1 of 1 files break 1 of 1 rules.',
      UNCERTAIN_HEADING,
      header(rule, 0.5, 0.1),
      uncertainLine(0.4967, [0.49, 0.5, 0.5], false),
    ])
  })

  test('the Uncertain section reads as the issue shows it', async () => {
    const { stdout } = await run([follows, '--rule', rule, ...defaultFlags], {
      [follows]: { [rule]: [0.52, 0.6, 0.59] },
    })

    expect(stdout).toEqual([
      '1 files follow all 1 rules.',
      'Uncertain (still within the margin of the pass threshold after reruns):',
      `${rule} (pass-threshold 0.50, margin 0.10)`,
      `  ${follows}: passes (follows the rule: 0.57; samples 0.52, 0.60, 0.59)`,
    ])
  })
})

describe('a run with other --reruns values', () => {
  test('--reruns 0 judges once and leaves no Uncertain section', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, '--rule', rule, '--margin', '0.1', '--reruns', '0'], {
      [follows]: { [rule]: 0.5 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
    expect(modelCalls).toBe(1)
  })

  test('--reruns 3 asks Jev three more times', async () => {
    const { stdout, modelCalls } = await run([follows, '--rule', rule, '--margin', '0.1', '--reruns', '3'], {
      [follows]: { [rule]: [0.5, 0.5, 0.5, 0.5] },
    })

    expect(modelCalls).toBe(4)
    expect(stdout).toEqual([
      '1 files follow all 1 rules.',
      UNCERTAIN_HEADING,
      header(rule, 0.5, 0.1),
      uncertainLine(0.5, [0.5, 0.5, 0.5, 0.5], true),
    ])
  })
})

describe('a run with a bad --margin or --reruns', () => {
  test.each(['-0.1', '0.6', 'abc'])('--margin %j is a tool error', async (margin) => {
    const { outcome, stderr, modelCalls } = await run([follows, '--rule', rule, '--margin', margin], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stderr.join('\n')).toContain('Invalid value for flag --margin')
    expect(modelCalls).toBe(0)
  })

  test.each(['-1', '1.5', 'abc'])('--reruns %j is a tool error', async (reruns) => {
    const { outcome, stderr, modelCalls } = await run([follows, '--rule', rule, '--reruns', reruns], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('hit a tool error')
    expect(stderr.join('\n')).toContain('Invalid value for flag --reruns')
    expect(modelCalls).toBe(0)
  })
})

describe('a run with a Rulebook file that sets margin and reruns on one Rule', () => {
  test('without flags only the Rule with the keys is rerun', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, '--rulebook', ownKeys], {
      [follows]: { [rule]: [0.55, 0.55], [otherRule]: 0.5 },
    })

    expect(outcome).toBe('succeeded')
    expect(stderr).toEqual([])
    expect(modelCalls).toBe(3)
    expect(stdout).toEqual([
      '1 files follow all 2 rules.',
      UNCERTAIN_HEADING,
      header('No any type', 0.5, 0.2),
      uncertainLine(0.55, [0.55, 0.55], true),
    ])
  })

  test('the flags are ignored with a warning and do not make the other Rule rerun', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run(
      [follows, '--rulebook', ownKeys, '--margin', '0.05', '--reruns', '3'],
      { [follows]: { [rule]: [0.65, 0.65], [otherRule]: 0.52 } },
    )

    expect(outcome).toBe('succeeded')
    expect(stderr).toEqual([formatFlagsIgnored(['--margin', '--reruns'], ownKeys)])
    expect(modelCalls).toBe(3)
    expect(stdout).toEqual([
      '1 files follow all 2 rules.',
      UNCERTAIN_HEADING,
      header('No any type', 0.5, 0.2),
      uncertainLine(0.65, [0.65, 0.65], true),
    ])
  })
})

describe('a run with --margin or --reruns next to a Rulebook file without those keys', () => {
  test.each(['--margin 0.1', '--reruns 2', '--pass-threshold 0.9 --margin 0.1 --reruns 2'])(
    '%s is ignored with a warning and nothing is rerun',
    async (typed) => {
      const flags = typed.split(' ')
      const { outcome, stdout, stderr, modelCalls } = await run([follows, '--rulebook', twoRules, ...flags], {
        [follows]: { [rule]: 0.5, [otherRule]: 0.5 },
      })

      expect(outcome).toBe('succeeded')
      expect(stderr).toEqual([formatFlagsIgnored(flagNames(flags), twoRules)])
      expect(stdout).toEqual(['1 files follow all 2 rules.'])
      expect(modelCalls).toBe(2)
    },
  )
})

describe('a run with --fail-fast and reruns', () => {
  test('a file whose first sample passes but whose mean fails stops the run', async () => {
    const { outcome, stdout, modelCalls } = await run(
      [breaks, follows, '--rule', rule, ...defaultFlags, '--fail-fast', '--concurrency', '1'],
      { [breaks]: { [rule]: [0.55, 0.3, 0.3] }, [follows]: { [rule]: 0.9 } },
    )

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(3)
    expect(stdout).toEqual([
      rule,
      `  ${breaks}: fails (follows the rule: 0.38)`,
      '1 of 2 files break 1 of 1 rules.',
      formatNotJudged(1, 2),
    ])
  })

  test('a file whose first sample fails but whose mean passes does not stop the run', async () => {
    const { outcome, stdout, modelCalls } = await run(
      [follows, alsoFollows, '--rule', rule, ...defaultFlags, '--fail-fast', '--concurrency', '1'],
      { [follows]: { [rule]: [0.45, 0.7, 0.7] }, [alsoFollows]: { [rule]: 0.9 } },
    )

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(4)
    expect(stdout).toEqual(['2 files follow all 1 rules.'])
  })
})

describe('a run with --concurrency and reruns', () => {
  test('reruns of one file count against the concurrency, so at most 2 decisions run at once', async () => {
    const files = [follows, alsoFollows, breaks, alsoBreaks]
    const answers = Object.fromEntries(files.map((file) => [file, { [rule]: [0.5, 0.5, 0.5] }]))

    const { outcome, modelCalls, maxCallsInFlight } = await run(
      [...files, '--rule', rule, ...defaultFlags, '--concurrency', '2'],
      answers,
    )

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(12)
    expect(maxCallsInFlight).toBe(2)
  })
})
