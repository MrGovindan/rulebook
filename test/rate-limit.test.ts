import { describe, expect, test } from 'bun:test'
import { Array, DateTime, Duration } from 'effect'
import { RATE_LIMIT_LONGEST_BACKOFF } from '../src/check-files.ts'
import { formatRateLimited } from '../src/report.ts'
import { RATE_LIMIT_MAX_ATTEMPTS } from '../src/rulebook.ts'
import {
  alsoFollows,
  breaks,
  follows,
  JEV_UNAVAILABLE,
  rateLimitedAfter,
  RATE_LIMITED,
  rule,
  run,
  withTempDirectory,
} from './support.ts'

const gaps = (callTimes: ReadonlyArray<DateTime.Utc>) =>
  Array.zipWith(callTimes, Array.drop(callTimes, 1), (before, after) => DateTime.distance(before, after))

const isWithinBackoff = (gap: Duration.Duration) =>
  Duration.isGreaterThan(gap, Duration.zero) && Duration.isLessThanOrEqualTo(gap, RATE_LIMIT_LONGEST_BACKOFF)

const rateLimitedEveryTime = Array.replicate<typeof RATE_LIMITED>(RATE_LIMITED, RATE_LIMIT_MAX_ATTEMPTS)

describe('a file Jev rate limits once', () => {
  test('is asked again and judged by the Score it then gets, and the Verdict is cached', async () => {
    await withTempDirectory(async (cacheDirectory) => {
      const answers = { [follows]: { [rule]: [rateLimitedAfter(Duration.seconds(5)), 0.9] } }

      const first = await run([follows, '--rule', rule], answers, { cacheDirectory })
      const second = await run([follows, '--rule', rule], answers, { cacheDirectory })

      expect(first.outcome).toBe('succeeded')
      expect(first.stdout).toEqual(['1 files follow all 1 rules.'])
      expect(first.stderr).toEqual([formatRateLimited({ path: follows, wait: Duration.seconds(5), attempt: 2 })])
      expect(first.modelCalls).toBe(2)
      expect(second.outcome).toBe('succeeded')
      expect(second.modelCalls).toBe(0)
    })
  })

  test('fails the run when the Score it then gets is below the pass threshold', async () => {
    const { outcome, modelCalls } = await run([breaks, '--rule', rule], { [breaks]: { [rule]: [RATE_LIMITED, 0.1] } })

    expect(outcome).toBe('broke the rule')
    expect(modelCalls).toBe(2)
  })

  test('keeps the Verdict report on stdout the same as without a rate limit', async () => {
    const withoutRateLimit = await run([follows, '--rule', rule], { [follows]: { [rule]: 0.9 } })
    const withRateLimit = await run([follows, '--rule', rule], { [follows]: { [rule]: [RATE_LIMITED, 0.9] } })

    expect(withRateLimit.stdout).toEqual(withoutRateLimit.stdout)
    expect(withoutRateLimit.stderr).toEqual([])
  })
})

describe('a file Jev rate limits on every attempt', () => {
  test('stops with a tool error after the attempt limit and caches nothing', async () => {
    await withTempDirectory(async (cacheDirectory) => {
      const answers = { [follows]: { [rule]: rateLimitedEveryTime } }

      const first = await run([follows, '--rule', rule], answers, { cacheDirectory })
      const second = await run([follows, '--rule', rule], answers, { cacheDirectory })

      expect(first.outcome).toBe('hit a tool error')
      expect(first.modelCalls).toBe(RATE_LIMIT_MAX_ATTEMPTS)
      expect(first.stderr).toHaveLength(RATE_LIMIT_MAX_ATTEMPTS)
      expect(first.stderr.join('\n')).toContain('RateLimitError')
      expect(second.modelCalls).toBe(RATE_LIMIT_MAX_ATTEMPTS)
    })
  })
})

describe('the wait before asking again', () => {
  test('is the retry-after Jev gave', async () => {
    const { callTimes, stderr } = await run([follows, '--rule', rule], {
      [follows]: { [rule]: [rateLimitedAfter(Duration.seconds(27)), 0.9] },
    })

    expect(gaps(callTimes)).toEqual([Duration.seconds(27)])
    expect(stderr).toEqual([formatRateLimited({ path: follows, wait: Duration.seconds(27), attempt: 2 })])
  })

  test('is at most a minute when Jev gave none', async () => {
    const { outcome, callTimes, modelCalls } = await run([follows, '--rule', rule], {
      [follows]: { [rule]: [RATE_LIMITED, RATE_LIMITED, RATE_LIMITED, RATE_LIMITED, 0.9] },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(RATE_LIMIT_MAX_ATTEMPTS)
    expect(gaps(callTimes)).toHaveLength(RATE_LIMIT_MAX_ATTEMPTS - 1)
    expect(Array.every(gaps(callTimes), isWithinBackoff)).toBe(true)
  })
})

describe('a request Jev fails for another reason', () => {
  test('is not asked again', async () => {
    const { outcome, stderr, modelCalls } = await run([follows, '--rule', rule], {
      [follows]: { [rule]: JEV_UNAVAILABLE },
    })

    expect(outcome).toBe('hit a tool error')
    expect(modelCalls).toBe(1)
    expect(stderr).toHaveLength(1)
    expect(stderr.join('\n')).toContain('InternalProviderError')
  })
})

describe('a rerun Jev rate limits', () => {
  test('is asked again too', async () => {
    const { outcome, modelCalls, stderr } = await run([follows, '--rule', rule, '--margin', '0.1', '--reruns', '1'], {
      [follows]: { [rule]: [0.5, rateLimitedAfter(Duration.seconds(3)), 0.5] },
    })

    expect(outcome).toBe('succeeded')
    expect(modelCalls).toBe(3)
    expect(stderr).toEqual([formatRateLimited({ path: follows, wait: Duration.seconds(3), attempt: 2 })])
  })
})

describe('two files Jev rate limits', () => {
  test('are each retried and named in their own line', async () => {
    const { outcome, stderr } = await run([follows, alsoFollows, '--rule', rule], {
      [follows]: { [rule]: [RATE_LIMITED, 0.9] },
      [alsoFollows]: { [rule]: [RATE_LIMITED, 0.9] },
    })

    expect(outcome).toBe('succeeded')
    expect(stderr).toHaveLength(2)
    expect(stderr.join('\n')).toContain(follows)
    expect(stderr.join('\n')).toContain(alsoFollows)
  })
})
