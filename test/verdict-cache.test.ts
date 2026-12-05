import { describe, expect, test } from 'bun:test'
import { copyFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { formatNotJudged, formatReused } from '../src/report.ts'
import {
  alsoFollows,
  breaks,
  follows,
  JEV_UNAVAILABLE,
  otherRule,
  rule,
  run,
  runWithoutCredentials,
  withTempDirectory,
} from './support.ts'

const answers = { [follows]: { [rule]: 0.9 }, [breaks]: { [rule]: 0.1 } }
const failingBreaks = [rule, `  ${breaks}: fails (follows the rule: 0.10)`, '1 of 2 files break 1 of 1 rules.']

const withCacheDirectory = (use: (cacheDirectory: string) => Promise<void>) =>
  withTempDirectory((directory) => use(join(directory, 'cache')))

describe('a second run over unchanged files', () => {
  test('makes no model calls, gives the same Verdicts and reports the reuse', () =>
    withCacheDirectory(async (cacheDirectory) => {
      const first = await run([follows, breaks, '--rule', rule], answers, { cacheDirectory })
      const second = await run([follows, breaks, '--rule', rule], {}, { cacheDirectory })

      expect(first.outcome).toBe('broke the rule')
      expect(first.modelCalls).toBe(2)
      expect(first.stdout).toEqual(failingBreaks)
      expect(second.outcome).toBe('broke the rule')
      expect(second.modelCalls).toBe(0)
      expect(second.stdout).toEqual([...failingBreaks, formatReused(2, 2)])
    }))

  test('a first run reuses nothing and prints no reuse line', async () => {
    const { stdout } = await run([follows, '--rule', rule], answers)

    expect(stdout).toEqual(['1 files follow all 1 rules.'])
  })

  test('with --fail-fast stops at the same Verdict and counts only the judged Verdicts as reused', () =>
    withCacheDirectory(async (cacheDirectory) => {
      const everyFile = { ...answers, [alsoFollows]: { [rule]: 0.9 } }
      const files = [breaks, follows, alsoFollows]
      await run([...files, '--rule', rule], everyFile, { cacheDirectory })
      const { outcome, stdout, modelCalls } = await run(
        [...files, '--rule', rule, '--fail-fast', '--concurrency', '1'],
        {},
        { cacheDirectory },
      )

      expect(outcome).toBe('broke the rule')
      expect(modelCalls).toBe(0)
      expect(stdout).toEqual([
        rule,
        `  ${breaks}: fails (follows the rule: 0.10)`,
        '1 of 3 files break 1 of 1 rules.',
        formatNotJudged(2, 3),
        formatReused(1, 1),
      ])
    }))
})

describe('a renamed file', () => {
  test('is not judged again and is reported under its new path', () =>
    withTempDirectory(async (directory) => {
      const cacheDirectory = join(directory, 'cache')
      const renamed = join(directory, 'renamed.ts')
      await run([breaks, '--rule', rule], answers, { cacheDirectory })
      await copyFile(breaks, renamed)
      const { outcome, stdout, modelCalls } = await run([renamed, '--rule', rule], {}, { cacheDirectory })

      expect(outcome).toBe('broke the rule')
      expect(modelCalls).toBe(0)
      expect(stdout).toEqual([
        rule,
        `  ${renamed}: fails (follows the rule: 0.10)`,
        '1 of 1 files break 1 of 1 rules.',
        formatReused(1, 1),
      ])
    }))
})

describe('a change that gives Jev a new request', () => {
  test('changed file contents are judged again', () =>
    withTempDirectory(async (directory) => {
      const cacheDirectory = join(directory, 'cache')
      const changing = join(directory, 'changing.ts')
      await writeFile(changing, 'export const first = 1')
      await run([changing, '--rule', rule], { [changing]: { [rule]: 0.9 } }, { cacheDirectory })
      await writeFile(changing, 'export const second = 2')
      const { modelCalls, stdout } = await run(
        [changing, '--rule', rule],
        { [changing]: { [rule]: 0.9 } },
        { cacheDirectory },
      )

      expect(modelCalls).toBe(1)
      expect(stdout).toEqual(['1 files follow all 1 rules.'])
    }))

  test('a changed Rule text is judged again', () =>
    withCacheDirectory(async (cacheDirectory) => {
      await run([follows, '--rule', rule], answers, { cacheDirectory })
      const { modelCalls } = await run(
        [follows, '--rule', otherRule],
        { [follows]: { [otherRule]: 0.9 } },
        { cacheDirectory },
      )

      expect(modelCalls).toBe(1)
    }))

  test('a changed model name is judged again', () =>
    withCacheDirectory(async (cacheDirectory) => {
      await run([follows, '--rule', rule], answers, { cacheDirectory, modelName: 'jev-1' })
      const { modelCalls } = await run([follows, '--rule', rule], answers, { cacheDirectory, modelName: 'jev-2' })

      expect(modelCalls).toBe(1)
    }))
})

describe('a changed pass threshold', () => {
  test('reuses the cached samples and pass or fail follows the new threshold', () =>
    withCacheDirectory(async (cacheDirectory) => {
      const cannedAnswers = { [follows]: { [rule]: 0.6 } }
      const first = await run([follows, '--rule', rule], cannedAnswers, { cacheDirectory })
      const second = await run([follows, '--rule', rule, '--pass-threshold', '0.7'], {}, { cacheDirectory })

      expect(first.outcome).toBe('succeeded')
      expect(second.outcome).toBe('broke the rule')
      expect(second.modelCalls).toBe(0)
      expect(second.stdout).toEqual([
        rule,
        `  ${follows}: fails (follows the rule: 0.60)`,
        '1 of 1 files break 1 of 1 rules.',
        formatReused(1, 1),
      ])
    }))
})

describe('a cached single sample within a newly configured margin', () => {
  test('is judged again with reruns, and the entry is overwritten', () =>
    withCacheDirectory(async (cacheDirectory) => {
      const withReruns = [follows, '--rule', rule, '--margin', '0.1', '--reruns', '2']
      await run([follows, '--rule', rule], { [follows]: { [rule]: 0.5 } }, { cacheDirectory })
      const second = await run(withReruns, { [follows]: { [rule]: [0.5, 0.9, 0.9] } }, { cacheDirectory })
      const third = await run(withReruns, {}, { cacheDirectory })

      expect(second.modelCalls).toBe(3)
      expect(second.stdout).toEqual(['1 files follow all 1 rules.'])
      expect(third.modelCalls).toBe(0)
      expect(third.stdout).toEqual(['1 files follow all 1 rules.', formatReused(1, 1)])
    }))

  test('a cached single sample outside the margin is reused', () =>
    withCacheDirectory(async (cacheDirectory) => {
      await run([follows, '--rule', rule], answers, { cacheDirectory })
      const { modelCalls } = await run(
        [follows, '--rule', rule, '--margin', '0.1', '--reruns', '2'],
        {},
        { cacheDirectory },
      )

      expect(modelCalls).toBe(0)
    }))
})

describe('a run with --no-cache', () => {
  test('judges again and refreshes the entry for the next run', () =>
    withCacheDirectory(async (cacheDirectory) => {
      const flags = ['--rule', rule, '--pass-threshold', '0.7']
      const first = await run([follows, ...flags], { [follows]: { [rule]: 0.6 } }, { cacheDirectory })
      const refreshing = await run(
        [follows, ...flags, '--no-cache'],
        { [follows]: { [rule]: 0.8 } },
        { cacheDirectory },
      )
      const next = await run([follows, ...flags], {}, { cacheDirectory })

      expect(first.outcome).toBe('broke the rule')
      expect(refreshing.outcome).toBe('succeeded')
      expect(refreshing.modelCalls).toBe(1)
      expect(refreshing.stdout).toEqual(['1 files follow all 1 rules.'])
      expect(next.outcome).toBe('succeeded')
      expect(next.modelCalls).toBe(0)
      expect(next.stdout).toEqual(['1 files follow all 1 rules.', formatReused(1, 1)])
    }))
})

describe('a file Jev did not answer', () => {
  test('is not cached, so the next run asks again', () =>
    withCacheDirectory(async (cacheDirectory) => {
      const unanswered = await run(
        [follows, '--rule', rule],
        { [follows]: { [rule]: JEV_UNAVAILABLE } },
        { cacheDirectory },
      )
      const next = await run([follows, '--rule', rule], answers, { cacheDirectory })

      expect(unanswered.outcome).toBe('hit a tool error')
      expect(next.outcome).toBe('succeeded')
      expect(next.modelCalls).toBe(1)
    }))
})

describe('a broken cache', () => {
  test('a cache directory that is a regular file is a tool error', () =>
    withTempDirectory(async (directory) => {
      const cacheDirectory = join(directory, 'not-a-directory')
      await writeFile(cacheDirectory, 'plain file')
      const { outcome, stdout, stderr, modelCalls } = await run([follows, '--rule', rule], answers, { cacheDirectory })

      expect(outcome).toBe('hit a tool error')
      expect(stdout).toEqual([])
      expect(stderr).toHaveLength(1)
      expect(stderr[0]).toStartWith(`rulebook: ${join(cacheDirectory, 'cache.sqlite')}: `)
      expect(modelCalls).toBe(0)
    }))

  test('a cache.sqlite that is not a database is a tool error', () =>
    withTempDirectory(async (cacheDirectory) => {
      const databasePath = join(cacheDirectory, 'cache.sqlite')
      await writeFile(databasePath, 'this is not a database, just some garbage text '.repeat(50))
      const { outcome, stderr, modelCalls } = await run([follows, '--rule', rule], answers, { cacheDirectory })

      expect(outcome).toBe('hit a tool error')
      expect(stderr).toHaveLength(1)
      expect(stderr[0]).toStartWith(`rulebook: ${databasePath}: `)
      expect(modelCalls).toBe(0)
    }))
})

describe('a run without the Jev credentials', () => {
  test('warns, succeeds and never creates the cache', () =>
    withCacheDirectory(async (cacheDirectory) => {
      const { outcome, stderr } = await runWithoutCredentials([follows, '--rule', rule], ['RULEBOOK_JEV_API_KEY'], {
        cacheDirectory,
      })

      expect(outcome).toBe('succeeded')
      expect(stderr).toHaveLength(1)
      expect(await Bun.file(join(cacheDirectory, 'cache.sqlite')).exists()).toBe(false)
    }))
})

describe('the default cache location', () => {
  test('a Rulebook file keeps its cache in .rulebook next to it', () =>
    withTempDirectory(async (directory) => {
      const rulebookFilePath = join(directory, 'rulebook.yml')
      const checked = join(directory, 'checked.ts')
      await copyFile(follows, checked)
      await writeFile(
        rulebookFilePath,
        `rules:\n  - name: No any type\n    pass-threshold: 0.5\n    files: ['**/*.ts']\n    rule: ${rule}\n`,
      )
      const { outcome } = await run(
        ['--rulebook', rulebookFilePath, checked],
        { [checked]: { [rule]: 0.9 } },
        {
          usesDefaultCacheLocation: true,
        },
      )

      expect(outcome).toBe('succeeded')
      expect(await Bun.file(join(directory, '.rulebook', 'cache.sqlite')).exists()).toBe(true)
    }))

  test('a --rule run keeps its cache in .rulebook under the current directory', () =>
    withTempDirectory(async (directory) => {
      const previousDirectory = process.cwd()
      try {
        process.chdir(directory)
        const { outcome } = await run([follows, '--rule', rule], answers, { usesDefaultCacheLocation: true })

        expect(outcome).toBe('succeeded')
        expect(await Bun.file(join(directory, '.rulebook', 'cache.sqlite')).exists()).toBe(true)
      } finally {
        process.chdir(previousDirectory)
      }
    }))
})
