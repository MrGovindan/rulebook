import { describe, expect, test } from 'bun:test'
import { formatComparison } from '../src/report.ts'
import { Rule } from '../src/rulebook.ts'
import type { ScoresOfFile } from '../src/rulebook.ts'

const formatTable = (rules: ReadonlyArray<Rule>, files: ReadonlyArray<ScoresOfFile>) =>
  formatComparison(rules, files, files.length)

const rules = (...texts: ReadonlyArray<string>) => texts.map((text) => Rule.make(text))

// A unit test because the layout of many Rules and wide paths would multiply the Command cases.
describe('formatComparison', () => {
  test('lists the Rules, then a table of Scores with a Mean row', () => {
    const lines = formatTable(rules('Never use the any type.', 'Never use any.'), [
      { path: 'src/a.ts', scores: [0.61, 0.48] },
      { path: 'src/long/b.ts', scores: [0.59, 0.58] },
    ])

    expect(lines).toEqual([
      'Rule 1: Never use the any type.',
      'Rule 2: Never use any.',
      '               Rule 1  Rule 2',
      'src/a.ts         0.61    0.48',
      'src/long/b.ts    0.59    0.58',
      'Mean             0.60    0.53',
    ])
  })

  test('shows every Score to two decimal places', () => {
    const lines = formatTable(rules('A', 'B'), [{ path: 'a.ts', scores: [1, 0.123] }])

    expect(lines.slice(2)).toEqual(['      Rule 1  Rule 2', 'a.ts    1.00    0.12', 'Mean    1.00    0.12'])
  })

  test('sorts the files by path', () => {
    const lines = formatTable(rules('A', 'B'), [
      { path: 'b.ts', scores: [0.2, 0.3] },
      { path: 'a.ts', scores: [0.4, 0.5] },
    ])

    expect(lines.slice(3, 5)).toEqual(['a.ts    0.40    0.50', 'b.ts    0.20    0.30'])
  })
})

describe('formatComparison edge cases', () => {
  test('pads the path column to Mean when every path is shorter', () => {
    const lines = formatTable(rules('A', 'B'), [{ path: 'a', scores: [0.5, 0.25] }])

    expect(lines.slice(2)).toEqual(['      Rule 1  Rule 2', 'a       0.50    0.25', 'Mean    0.50    0.25'])
  })

  test('keeps the columns of ten Rules aligned under wider headers', () => {
    const texts = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']
    const lines = formatTable(rules(...texts), [
      { path: 'a.ts', scores: [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] },
    ])

    expect(lines.slice(10)).toEqual([
      '      Rule 1  Rule 2  Rule 3  Rule 4  Rule 5  Rule 6  Rule 7  Rule 8  Rule 9  Rule 10',
      'a.ts    0.10    0.20    0.30    0.40    0.50    0.60    0.70    0.80    0.90     1.00',
      'Mean    0.10    0.20    0.30    0.40    0.50    0.60    0.70    0.80    0.90     1.00',
    ])
  })

  test('leaves no trailing whitespace', () => {
    const lines = formatTable(rules('A', 'B'), [{ path: 'a.ts', scores: [0.5, 0.5] }])

    expect(lines.filter((line) => line !== line.trimEnd())).toEqual([])
  })

  test('says no Rule applies when there are no files to compare', () => {
    expect(formatComparison(rules('A', 'B'), [], 3)).toEqual(['No rule applies to any of the 3 files.'])
  })
})
