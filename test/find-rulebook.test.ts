import { describe, expect, test } from 'bun:test'
import { NodeServices } from '@effect/platform-node'
import { Effect, FileSystem, Layer, Path } from 'effect'
import { formatNoRulebookFile, formatFlagsIgnored, RULE_AND_RULEBOOK_CONFLICT_LINE } from '../src/report.ts'
import { RULEBOOK_FILE_NAME } from '../src/rulebook-file.ts'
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
  readonly writeFile: (relativePath: string, text: string) => Promise<void>
  readonly removeFile: (relativePath: string) => Promise<void>
  readonly makeDirectory: (relativePath: string) => Promise<void>
}

const withDirectoryTree = <A>(use: (tree: DirectoryTree) => Promise<A>) =>
  Effect.gen(function* () {
    const services = yield* Layer.build(NodeServices.layer)
    return yield* buildTree(use).pipe(Effect.provideContext(services))
  }).pipe(Effect.scoped, Effect.runPromise)

const makeTree = (root: string, deepDirectory: string) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const runPromise = Effect.runPromiseWith(yield* Effect.context())
    return {
      root,
      deepDirectory,
      writeFile: (relativePath, text) => runPromise(fileSystem.writeFileString(path.join(root, relativePath), text)),
      removeFile: (relativePath) => runPromise(fileSystem.remove(path.join(root, relativePath))),
      makeDirectory: (relativePath) => runPromise(fileSystem.makeDirectory(path.join(root, relativePath))),
    } satisfies DirectoryTree
  })

const buildTree = <A>(use: (tree: DirectoryTree) => Promise<A>) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const root = yield* fileSystem.makeTempDirectoryScoped()
    const deepDirectory = path.join(root, 'sub', 'deep')
    yield* fileSystem.makeDirectory(deepDirectory, { recursive: true })
    yield* fileSystem.writeFileString(path.join(root, RULEBOOK_FILE_NAME), rulebookText('Outer', rule))
    yield* fileSystem.writeFileString(path.join(root, 'sub', RULEBOOK_FILE_NAME), rulebookText('Inner', otherRule))
    yield* fileSystem.writeFileString(path.join(deepDirectory, 'x.ts'), 'export const x = 1\n')
    const tree = yield* makeTree(root, deepDirectory)
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => process.cwd()),
      () => Effect.promise(() => use(tree)),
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
    withDirectoryTree(async ({ writeFile, deepDirectory }) => {
      await writeFile(`sub/${RULEBOOK_FILE_NAME}`, brokenRulebookText)
      const { outcome, stderr, modelCalls } = await runIn(deepDirectory, ['x.ts'], {})

      expect(outcome).toBe('hit a tool error')
      expect(stderr).toHaveLength(1)
      expect(stderr[0]).toStartWith(`rulebook: ../${RULEBOOK_FILE_NAME}: at ["rules"]: `)
      expect(modelCalls).toBe(0)
    }))

  test('no rulebook.yml in the current directory or any parent is a tool error', () =>
    withDirectoryTree(async ({ removeFile, deepDirectory }) => {
      await removeFile(RULEBOOK_FILE_NAME)
      await removeFile(`sub/${RULEBOOK_FILE_NAME}`)
      const { outcome, stdout, stderr, modelCalls } = await runIn(deepDirectory, ['x.ts'], {})

      expect(outcome).toBe('hit a tool error')
      expect(stdout).toEqual([])
      expect(stderr).toEqual([formatNoRulebookFile(process.cwd())])
      expect(modelCalls).toBe(0)
    }))

  test('--rule skips the walk, so a broken rulebook.yml is never read', () =>
    withDirectoryTree(async ({ writeFile, deepDirectory }) => {
      await writeFile(`sub/${RULEBOOK_FILE_NAME}`, brokenRulebookText)
      const { outcome, stdout } = await runIn(deepDirectory, ['x.ts', '--rule', rule], { 'x.ts': { [rule]: 0.9 } })

      expect(outcome).toBe('succeeded')
      expect(stdout).toEqual(['1 files follow all 1 rules.'])
    }))
})

describe('a run where a directory is named rulebook.yml', () => {
  test('a directory named rulebook.yml is not a Rulebook file, so the walk goes on to the parent', () =>
    withDirectoryTree(async ({ removeFile, makeDirectory, deepDirectory }) => {
      await removeFile(`sub/${RULEBOOK_FILE_NAME}`)
      await makeDirectory(`sub/${RULEBOOK_FILE_NAME}`)
      const { outcome, stdout } = await runIn(deepDirectory, ['x.ts'], { 'x.ts': { [rule]: 0.1 } })

      expect(outcome).toBe('broke the rule')
      expect(stdout[0]).toBe('Outer')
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
    expect(stderr).toEqual([RULE_AND_RULEBOOK_CONFLICT_LINE])
    expect(modelCalls).toBe(0)
  })
})

describe('a run with --pass-threshold next to a Rulebook file', () => {
  const rulebookFilePath = fixture('own-thresholds.yml')

  test('it warns once on stderr naming the path as typed, and the exit code is unchanged', async () => {
    const { outcome, stdout, stderr } = await run(
      [follows, '--rulebook', rulebookFilePath, '--pass-threshold', '0.9'],
      {
        [follows]: { [rule]: 0.7, [otherRule]: 0.3 },
      },
    )

    expect(outcome).toBe('succeeded')
    expect(stdout).toEqual(['1 files follow all 2 rules.'])
    expect(stderr).toEqual([formatFlagsIgnored(['--pass-threshold'], rulebookFilePath)])
  })

  test('a walked-up file is named relative to the current directory in the warning', () =>
    withDirectoryTree(async ({ deepDirectory }) => {
      const { stderr } = await runIn(deepDirectory, ['x.ts', '--pass-threshold', '0.9'], {
        'x.ts': { [otherRule]: 0.9 },
      })

      expect(stderr).toEqual([formatFlagsIgnored(['--pass-threshold'], `../${RULEBOOK_FILE_NAME}`)])
    }))

  test('--rule uses --pass-threshold, so there is no warning', async () => {
    const { stderr } = await run([follows, '--rule', rule, '--pass-threshold', '0.7'], { [follows]: { [rule]: 0.9 } })

    expect(stderr).toEqual([])
  })
})
