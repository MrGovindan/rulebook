import { describe, expect, test } from 'bun:test'
import { formatNoRuleApplies, formatNotJudged } from '../src/report.ts'
import { PATTERN_OUTSIDE_DIRECTORY } from '../src/rulebook-file.ts'
import { alsoFollows, breaks, fixture, follows, otherRule, otherRuleName, rule, ruleName, run } from './support.ts'

const rulebookFlags = (name: string) => ['--rulebook', fixture(name)]
const brokenLine = (name: string, problem: string) => `rulebook: ${fixture(name)}: ${problem}`

const schemaProblems: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ['broken-duplicate-key.yml', ["Duplicate key 'rule' at line 6"]],
  ['broken-files-not-a-list.yml', ['at ["rules"][0]["files"]: Expected array, got "*.ts"']],
  ['broken-files-empty.yml', ['at ["rules"][0]["files"]: Expected a value with a length of at least 1, got []']],
  ['broken-files-missing.yml', ['at ["rules"][0]["files"]: Missing key']],
  [
    'broken-files-outside.yml',
    [
      `at ["rules"][0]["files"][1]: ${PATTERN_OUTSIDE_DIRECTORY}`,
      `at ["rules"][0]["files"][2]: ${PATTERN_OUTSIDE_DIRECTORY}`,
      `at ["rules"][0]["files"][3]: ${PATTERN_OUTSIDE_DIRECTORY}`,
      `at ["rules"][0]["files"][4]: ${PATTERN_OUTSIDE_DIRECTORY}`,
    ],
  ],
  ['broken-name-missing.yml', ['at ["rules"][0]["name"]: Missing key']],
  ['broken-pass-threshold-missing.yml', ['at ["rules"][0]["pass-threshold"]: Missing key']],
  [
    'broken-pass-threshold-out-of-range.yml',
    ['at ["rules"][0]["pass-threshold"]: Expected a value between 0 (excluded) and 1 (excluded), got 1'],
  ],
  ['broken-margin-out-of-range.yml', ['at ["rules"][0]["margin"]: Expected a value between 0 and 0.5, got 0.6']],
  ['broken-reruns-fractional.yml', ['at ["rules"][0]["reruns"]: Expected an integer, got 1.5']],
  ['broken-duplicate-name.yml', ['at ["rules"][1]["name"]: Duplicate name "No any type"']],
  [
    'broken-name-multi-line.yml',
    ['at ["rules"][0]["name"]: Expected a string matching the RegExp ^[^\\r\\n]*$, got "No any\\ntype\\n"'],
  ],
  ['broken-rule-blank.yml', ['at ["rules"][0]["rule"]: Expected a string matching the RegExp \\S, got "  "']],
  ['broken-unknown-key.yml', ['at ["rules"][0]["severity"]: Unexpected key with value "high"']],
  ['broken-no-rules.yml', ['at ["rules"]: Expected a value with a length of at least 1, got []']],
]

describe('a run with a Rulebook file that fails the schema', () => {
  test.each(schemaProblems)('%s is reported with its field path and nothing is judged', async (name, problems) => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, ...rulebookFlags(name)], {})

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual(problems.map((problem) => brokenLine(name, problem)))
    expect(modelCalls).toBe(0)
  })

  test('several problems are reported at once, one line each', async () => {
    const { outcome, stderr } = await run([follows, ...rulebookFlags('broken-several-problems.yml')])

    expect(outcome).toBe('hit a tool error')
    expect(stderr).toEqual([
      brokenLine(
        'broken-several-problems.yml',
        'at ["rules"][0]["pass-threshold"]: Expected a value between 0 (excluded) and 1 (excluded), got 0',
      ),
      brokenLine('broken-several-problems.yml', 'at ["rules"][0]["files"]: Expected array, got "*.ts"'),
      brokenLine('broken-several-problems.yml', 'at ["rules"][1]["rule"]: Missing key'),
    ])
  })
})

describe('a run with a Rulebook file that cannot be read', () => {
  test('invalid YAML is reported with its line number', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, ...rulebookFlags('broken-indent.yml')])

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([brokenLine('broken-indent.yml', 'Invalid colon in plain scalar at line 4')])
    expect(modelCalls).toBe(0)
  })

  test('a missing Rulebook file is a tool error naming the path as typed', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, '--rulebook', 'no/such/rulebook.yml'])

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toStartWith('rulebook: no/such/rulebook.yml: NotFound: ')
    expect(modelCalls).toBe(0)
  })
})

describe('a run with a --rulebook path that is a directory', () => {
  test('it is a tool error naming the path as typed', async () => {
    const directory = fixture('nested')
    const { outcome, stdout, stderr, modelCalls } = await run([follows, '--rulebook', directory])

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toStartWith(`rulebook: ${directory}: `)
    expect(modelCalls).toBe(0)
  })
})

describe('a run with a Rule that sets its own pass threshold', () => {
  const rulebookArgs = [follows, ...rulebookFlags('own-thresholds.yml')]

  test('each Rule judges against its own pass threshold', async () => {
    const { outcome, stdout } = await run(rulebookArgs, { [follows]: { [rule]: 0.6, [otherRule]: 0.4 } })

    expect(outcome).toBe('broke the rule')
    expect(stdout).toEqual([
      ruleName,
      `  ${follows}: fails (follows the rule: 0.60)`,
      '1 of 1 files break 1 of 2 rules.',
    ])
  })

  test('a file at exactly the pass threshold of its Rule passes', async () => {
    const { outcome, stdout } = await run(rulebookArgs, { [follows]: { [rule]: 0.7, [otherRule]: 0.3 } })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 2 rules.'])
  })

  test('--pass-threshold does not change the Rules in the Rulebook file', async () => {
    const { outcome, stdout } = await run([...rulebookArgs, '--pass-threshold', '0.9'], {
      [follows]: { [rule]: 0.7, [otherRule]: 0.3 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 2 rules.'])
  })
})

describe('a run where the Rulebook file selects files by glob', () => {
  test('a Rule only judges the files it applies to, and the others are skipped silently', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, breaks, alsoFollows, ...rulebookFlags('scoped.yml')], {
      [follows]: { [rule]: 0.9 },
      [alsoFollows]: { [rule]: 0.9 },
      [breaks]: { [otherRule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(3)
    expect(stdout).toEqual(['3 files follow all 2 rules.'])
  })

  test('a ! pattern excludes a file, and the summary counts only files with a Verdict', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, breaks, ...rulebookFlags('excludes.yml')], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(1)
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
  })

  test('the last matching pattern decides, so a later include wins over an earlier !', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, breaks, ...rulebookFlags('last-match-wins.yml')], {
      [follows]: { [rule]: 0.9 },
      [breaks]: { [rule]: 0.1 },
    })

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(2)
    expect(stdout).toEqual([
      ruleName,
      `  ${breaks}: fails (follows the rule: 0.10)`,
      '1 of 2 files break 1 of 1 rules.',
    ])
  })

  test('no Rule applies to any file, so the run says so and succeeds without asking Jev', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run([follows, breaks, ...rulebookFlags('nobody.yml')])

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual([formatNoRuleApplies(2)])
    expect(stderr).toEqual([])
    expect(modelCalls).toBe(0)
  })
})

describe('a run with a given file that no Rule applies to', () => {
  test('a missing file that no Rule applies to is never read, so it does not change the exit code', async () => {
    const missing = fixture('scoped-out-missing.ts')
    const { outcome, stdout, stderr } = await run([follows, missing, ...rulebookFlags('scoped.yml')], {
      [follows]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
    expect(stderr).toEqual([])
  })
})

describe('a run where the given paths are written differently', () => {
  const inner = fixture('nested/inner.ts')

  test('a relative path is matched like the absolute path to the same file', async () => {
    const relativeFollows = 'test/fixtures/follows.ts'
    const { outcome, stdout, modelCalls } = await run([relativeFollows, ...rulebookFlags('two-rules.yml')], {
      [relativeFollows]: { [rule]: 0.9, [otherRule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(2)
    expect(stdout).toEqual(['1 files follow all 2 rules.'])
  })

  test('a path with ./ and .. segments is matched like the plain path', async () => {
    const roundabout = './test/fixtures/nested/../follows.ts'
    const { outcome, modelCalls } = await run([roundabout, ...rulebookFlags('two-rules.yml')], {
      [roundabout]: { [rule]: 0.9, [otherRule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(2)
  })

  test('a file outside the directory of the Rulebook file is skipped', async () => {
    const { outcome, stdout, modelCalls } = await run([follows, inner, '--rulebook', fixture('nested/rulebook.yml')], {
      [inner]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(1)
    expect(stdout).toEqual(['1 files follow all 1 rules.'])
  })

  test('a --rule Rule applies to every given file, wherever it is', async () => {
    const { outcome, stdout } = await run([follows, inner, '--rule', rule], {
      [follows]: { [rule]: 0.9 },
      [inner]: { [rule]: 0.9 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['2 files follow all 1 rules.'])
  })
})

describe('a run with a Rulebook file and --fail-fast', () => {
  test('stops at the first failing Verdict and names its Rule', async () => {
    const { outcome, stdout, modelCalls } = await run(
      [breaks, follows, ...rulebookFlags('two-rules.yml'), '--fail-fast', '--concurrency', '1'],
      {
        [breaks]: { [rule]: 0.1, [otherRule]: 0.9 },
        [follows]: { [rule]: 0.9, [otherRule]: 0.9 },
      },
    )

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(1)
    expect(stdout).toEqual([
      ruleName,
      `  ${breaks}: fails (follows the rule: 0.10)`,
      '1 of 2 files break 1 of 2 rules.',
      formatNotJudged(3, 4),
    ])
  })

  test('names the second Rule when that is the one that fails', async () => {
    const { stdout } = await run([breaks, ...rulebookFlags('two-rules.yml'), '--fail-fast', '--concurrency', '1'], {
      [breaks]: { [rule]: 0.9, [otherRule]: 0.2 },
    })

    expect(stdout[0]).toBe(otherRuleName)
  })
})
