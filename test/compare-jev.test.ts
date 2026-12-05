import { describe, expect, test } from 'bun:test'
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Duration } from 'effect'
import { formatMissingCredentials, formatRateLimited } from '../src/report.ts'
import { MissingCredentials } from '../src/rulebook.ts'
import {
  fixture,
  JEV_UNAVAILABLE,
  otherRule,
  rateLimitedAfter,
  rule,
  run,
  runCompare,
  runCompareWithoutCredentials,
} from './support.ts'

const followsPath = 'test/fixtures/follows.ts'
const breaksPath = 'test/fixtures/breaks.ts'

const inTemporaryDirectory = async (use: (directory: string) => Promise<void>) => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), 'rulebook-compare-')))
  const previousDirectory = process.cwd()
  try {
    process.chdir(directory)
    await use(directory)
  } finally {
    process.chdir(previousDirectory)
    await rm(directory, { recursive: true, force: true })
  }
}

const absoluteFollows = fixture('follows.ts')

describe('the Verdict cache', () => {
  test('compare asks Jev for every pair even when a check run cached them, and leaves the cache alone', () =>
    inTemporaryDirectory(async (directory) => {
      const answers = { [absoluteFollows]: { [rule]: 0.9, [otherRule]: 0.8 } }
      await run([absoluteFollows, '--rule', rule], answers, { usesDefaultCacheLocation: true })
      const cacheBefore = await Bun.file(join(directory, '.rulebook', 'cache.sqlite')).bytes()

      const { outcome, modelCalls } = await runCompare([absoluteFollows, '--rule', rule, '--rule', otherRule], answers)
      const cacheAfter = await Bun.file(join(directory, '.rulebook', 'cache.sqlite')).bytes()

      expect(outcome).toBe('succeeded')
      expect(modelCalls).toBe(2)
      expect(cacheAfter).toEqual(cacheBefore)
    }))

  test('compare alone creates no cache', () =>
    inTemporaryDirectory(async (directory) => {
      await runCompare([absoluteFollows, '--rule', rule, '--rule', otherRule], {
        [absoluteFollows]: { [rule]: 0.9, [otherRule]: 0.8 },
      })

      expect(await readdir(directory)).toEqual([])
    }))
})

describe('a compare Jev answers only in part', () => {
  test('a file Jev cannot answer is a tool error with the stderr line of a check run', async () => {
    const { outcome, stdout, stderr } = await runCompare(
      [followsPath, breaksPath, '--rule', rule, '--rule', otherRule],
      {
        [followsPath]: { [rule]: 0.9, [otherRule]: 0.8 },
        [breaksPath]: { [rule]: 0.1, [otherRule]: JEV_UNAVAILABLE },
      },
    )

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([`rulebook: ${breaksPath}: InternalProviderError: Internal provider error: Jev is down`])
  })

  test('a rate limit is waited out with the same notice as a check run', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompare(
      [followsPath, '--rule', rule, '--rule', otherRule],
      { [followsPath]: { [rule]: [rateLimitedAfter(Duration.seconds(5)), 0.9], [otherRule]: 0.8 } },
    )

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(3)
    expect(stderr).toEqual([formatRateLimited({ path: followsPath, wait: Duration.seconds(5), attempt: 2 })])
    expect(stdout.slice(2)).toEqual([
      '                          Rule 1  Rule 2',
      'test/fixtures/follows.ts    0.90    0.80',
      'Mean                        0.90    0.80',
    ])
  })
})

describe('a compare without Jev answers', () => {
  test('missing credentials warn, judge nothing and succeed', async () => {
    const { outcome, stdout, stderr, modelCalls } = await runCompareWithoutCredentials(
      [followsPath, '--rule', rule, '--rule', otherRule],
      ['RULEBOOK_JEV_API_KEY'],
    )

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([formatMissingCredentials(new MissingCredentials({ keys: ['RULEBOOK_JEV_API_KEY'] }))])
    expect(modelCalls).toBe(0)
  })

  test('widely different Scores still succeed', async () => {
    const { outcome } = await runCompare([followsPath, '--rule', rule, '--rule', otherRule], {
      [followsPath]: { [rule]: 0.01, [otherRule]: 0.99 },
    })

    expect(outcome).toBe('succeeded')
  })
})
