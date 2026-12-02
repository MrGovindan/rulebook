import { describe, expect, test } from 'bun:test'
import { unlinkSync, writeFileSync } from 'node:fs'
import { BunServices } from '@effect/platform-bun'
import { Effect, FileSystem, Layer, Path } from 'effect'
import { formatPassThresholdIgnored } from '../src/report.ts'
import { fixture, follows, otherRule, rule, run } from './support.ts'

const rulebookText = (name: string, ruleText: string) => `rules:
  - name: ${name}
    pass-threshold: 0.5
    files: ['*.ts', '**/*.ts']
    rule: ${ruleText}
`

const brokenRulebookText = 'rules: nope\n'

interface DirectoryTree {
  readonly root: string
  readonly deepDirectory: string
}

const withDirectoryTree = <A>(use: (tree: DirectoryTree) => Promise<A>) =>
  Effect.gen(function* () {
    const services = yield* Layer.build(BunServices.layer)
    return yield* buildTree(use).pipe(Effect.provideContext(services))
  }).pipe(Effect.scoped, Effect.runPromise)

const buildTree = <A>(use: (tree: DirectoryTree) => Promise<A>) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fileSystem.makeTempDirectoryScoped()
    const deepDirectory = path.join(root, 'sub', 'deep')
    yield* fileSystem.makeDirectory(deepDirectory, { recursive: true })
    yield* fileSystem.writeFileString(path.join(root, 'rulebook.yml'), rulebookText('Outer', rule))
    yield* fileSystem.writeFileString(path.join(root, 'sub', 'rulebook.yml'), rulebookText('Inner', otherRule))
    yield* fileSystem.writeFileString(path.join(deepDirectory, 'x.ts'), 'export const x = 1\n')
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => process.cwd()),
      () => Effect.promise(() => use({ root, deepDirectory })),
      (previousDirectory) =>
        Effect.sync(() => {
          process.chdir(previousDirectory)
        }),
    )
  }).pipe(Effect.scoped)

const runIn = (directory: string, args: ReadonlyArray<string>, answers: Parameters<typeof run>[1]) => {
  process.chdir(directory)
  return run(args, answers)
}

describe('a run with no --rule and no --rulebook', () => {
  test('the nearest rulebook.yml walking up from the current directory wins', () =>
    withDirectoryTree(async ({ deepDirectory }) => {
      const { outcome, stdout } = await runIn(deepDirectory, ['x.ts'], { 'x.ts': { [otherRule]: 0.1 } })

      expect(outcome).toBe('broke the rule')
      expect(stdout[0]).toBe('Inner')
    }))

  test('a broken file found by the walk is reported relative to the current directory', () =>
    withDirectoryTree(async ({ root, deepDirectory }) => {
      writeFileSync(`${root}/sub/rulebook.yml`, brokenRulebookText)
      const { outcome, stderr, modelCalls } = await runIn(deepDirectory, ['x.ts'], {})

      expect(outcome).toBe('hit a tool error')
      expect(stderr).toHaveLength(1)
      expect(stderr[0]).toStartWith('rulebook: ../rulebook.yml: at ["rules"]: ')
      expect(modelCalls).toBe(0)
    }))

  test('no rulebook.yml in the current directory or any parent is a tool error', () =>
    withDirectoryTree(async ({ root, deepDirectory }) => {
      unlinkSync(`${root}/rulebook.yml`)
      unlinkSync(`${root}/sub/rulebook.yml`)
      const { outcome, stdout, stderr, modelCalls } = await runIn(deepDirectory, ['x.ts'], {})

      expect(outcome).toBe('hit a tool error')
      expect(stdout).toEqual([])
      expect(stderr).toEqual([`rulebook: no rulebook.yml in ${process.cwd()} or any parent; pass --rule or --rulebook`])
      expect(modelCalls).toBe(0)
    }))

  test('--rule skips the walk, so a broken rulebook.yml is never read', () =>
    withDirectoryTree(async ({ root, deepDirectory }) => {
      writeFileSync(`${root}/sub/rulebook.yml`, brokenRulebookText)
      const { outcome, stdout } = await runIn(deepDirectory, ['x.ts', '--rule', rule], { 'x.ts': { [rule]: 0.9 } })

      expect(outcome).toBe('succeeded')
      expect(stdout).toEqual(['1 files follow all 1 rules.'])
    }))
})

describe('a run that gives both --rule and --rulebook', () => {
  test('it is a tool error and nothing is judged', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run(
      [follows, '--rule', rule, '--rulebook', fixture('own-thresholds.yml')],
      { [follows]: { [rule]: 0.9 } },
    )

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual(["rulebook: --rule and --rulebook can't be used together"])
    expect(modelCalls).toBe(0)
  })
})

describe('a run with --pass-threshold next to a Rulebook file', () => {
  const rulebookPath = fixture('own-thresholds.yml')

  test('it warns once on stderr naming the path as typed, and the exit code is unchanged', async () => {
    const { outcome, stdout, stderr } = await run([follows, '--rulebook', rulebookPath, '--pass-threshold', '0.9'], {
      [follows]: { [rule]: 0.7, [otherRule]: 0.3 },
    })

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 2 rules.'])
    expect(stderr).toEqual([formatPassThresholdIgnored(rulebookPath)])
  })

  test('a walked-up file is named relative to the current directory in the warning', () =>
    withDirectoryTree(async ({ deepDirectory }) => {
      const { stderr } = await runIn(deepDirectory, ['x.ts', '--pass-threshold', '0.9'], {
        'x.ts': { [otherRule]: 0.9 },
      })

      expect(stderr).toEqual([formatPassThresholdIgnored('../rulebook.yml')])
    }))

  test('--rule uses --pass-threshold, so there is no warning', async () => {
    const { stderr } = await run([follows, '--rule', rule, '--pass-threshold', '0.7'], { [follows]: { [rule]: 0.9 } })

    expect(stderr).toEqual([])
  })
})
