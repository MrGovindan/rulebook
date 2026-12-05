import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Effect } from 'effect'

export const withTempDirectory = async <Value>(use: (directory: string) => Promise<Value>) => {
  const directory = await mkdtemp(join(tmpdir(), 'rulebook-test-'))
  try {
    return await use(directory)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

export const makeFreshCacheDirectory = Effect.acquireRelease(
  Effect.promise(() => mkdtemp(join(tmpdir(), 'rulebook-cache-'))),
  (directory) => Effect.promise(() => rm(directory, { recursive: true, force: true })),
)
