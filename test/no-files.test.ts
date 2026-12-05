import { describe, expect, test } from 'bun:test'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { formatNoRuleApplies, NO_FILES_GIVEN_LINE } from '../src/report.ts'
import { RULEBOOK_FILE_NAME } from '../src/rulebook-file.ts'
import { otherRule, rule, ruleName, run } from './support.ts'

const rulebookText = (
  ...entries: ReadonlyArray<{ readonly name: string; readonly rule: string; readonly files: string }>
) =>
  `rules:\n${entries
    .map(
      (entry) => `  - name: ${entry.name}
    pass-threshold: 0.5
    files: ${entry.files}
    rule: ${entry.rule}
`,
    )
    .join('')}`

const failingLine = (path: string) => `  ${path}: fails (follows the rule: 0.10)`

const withTree = async (files: Readonly<Record<string, string>>, use: (root: string) => Promise<void>) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'rulebook-no-files-')))
  const previousDirectory = process.cwd()
  try {
    await Promise.all(
      Object.entries(files).map(([name, text]: readonly [string, string]) => Bun.write(join(root, name), text)),
    )
    await use(root)
  } finally {
    process.chdir(previousDirectory)
    await rm(root, { recursive: true, force: true })
  }
}

const allFailing = (paths: ReadonlyArray<string>, ruleText: string) =>
  Object.fromEntries(paths.map((path) => [path, { [ruleText]: 0.1 }]))

describe('a run with no files and a Rulebook file', () => {
  test('it judges the files the Rules select, at any depth, and only those', () =>
    withTree(
      {
        [RULEBOOK_FILE_NAME]: rulebookText({ name: ruleName, rule, files: "['src/**/*.ts']" }),
        'src/a.ts': "export const file = 'src/a.ts'",
        'src/nested/b.ts': "export const file = 'src/nested/b.ts'",
        'src/notes.md': "export const file = 'src/notes.md'",
        'other/c.ts': "export const file = 'other/c.ts'",
      },
      async (root) => {
        process.chdir(root)
        const { outcome, stdout, modelCalls } = await run([], allFailing(['src/a.ts', 'src/nested/b.ts'], rule))

        expect(outcome).toBe('broke the rule')
        expect(stdout).toEqual([
          ruleName,
          failingLine('src/a.ts'),
          failingLine('src/nested/b.ts'),
          '2 of 2 files break 1 of 1 rules.',
        ])
        expect(modelCalls).toBe(2)
      },
    ))

  test('from a subdirectory, paths are relative to the current directory and files outside it are included', () =>
    withTree(
      {
        [RULEBOOK_FILE_NAME]: rulebookText({ name: ruleName, rule, files: "['**/*.ts']" }),
        'a.ts': "export const file = 'a.ts'",
        'sub/x.ts': "export const file = 'sub/x.ts'",
      },
      async (root) => {
        process.chdir(join(root, 'sub'))
        const { stdout } = await run([], allFailing(['../a.ts', 'x.ts'], rule))

        expect(stdout).toEqual([
          ruleName,
          failingLine('../a.ts'),
          failingLine('x.ts'),
          '2 of 2 files break 1 of 1 rules.',
        ])
      },
    ))
})

describe('a run with no files and a .gitignore', () => {
  test('a file the Rulebook file directory .gitignore ignores is not judged', () =>
    withTree(
      {
        [RULEBOOK_FILE_NAME]: rulebookText({ name: ruleName, rule, files: "['**/*.ts']" }),
        '.gitignore': 'generated/\n',
        'a.ts': "export const file = 'a.ts'",
        'generated/b.ts': "export const file = 'generated/b.ts'",
      },
      async (root) => {
        process.chdir(root)
        const { stdout, modelCalls } = await run([], allFailing(['a.ts'], rule))

        expect(stdout).toEqual([ruleName, failingLine('a.ts'), '1 of 1 files break 1 of 1 rules.'])
        expect(modelCalls).toBe(1)
      },
    ))
})

describe('a run with no files and several Rules', () => {
  test("one Rule's exclude does not drop a file another Rule selects", () =>
    withTree(
      {
        [RULEBOOK_FILE_NAME]: rulebookText(
          { name: ruleName, rule, files: "['*.ts', '!b.ts']" },
          { name: 'Doc comments', rule: otherRule, files: "['b.ts']" },
        ),
        'a.ts': "export const file = 'a.ts'",
        'b.ts': "export const file = 'b.ts'",
      },
      async (root) => {
        process.chdir(root)
        const { stdout } = await run([], {
          'a.ts': { [rule]: 0.1 },
          'b.ts': { [otherRule]: 0.1 },
        })

        expect(stdout).toEqual([
          ruleName,
          failingLine('a.ts'),
          'Doc comments',
          failingLine('b.ts'),
          '2 of 2 files break 2 of 2 rules.',
        ])
      },
    ))
})

describe('a run with no files and --rulebook', () => {
  test('--rulebook globs relative to that file', () =>
    withTree(
      {
        'config/rulebook.yml': rulebookText({ name: ruleName, rule, files: "['*.ts']" }),
        'config/a.ts': "export const file = 'config/a.ts'",
        'b.ts': "export const file = 'b.ts'",
      },
      async (root) => {
        process.chdir(root)
        const { stdout } = await run(['--rulebook', 'config/rulebook.yml'], allFailing(['config/a.ts'], rule))

        expect(stdout).toEqual([ruleName, failingLine('config/a.ts'), '1 of 1 files break 1 of 1 rules.'])
      },
    ))
})

describe('a run with no files where nothing is selected', () => {
  test('nothing selected judges nothing and succeeds', () =>
    withTree(
      {
        [RULEBOOK_FILE_NAME]: rulebookText({ name: ruleName, rule, files: "['src/**/*.ts']" }),
        'other/c.ts': "export const file = 'other/c.ts'",
      },
      async (root) => {
        process.chdir(root)
        const { outcome, stdout, modelCalls } = await run([])

        expect(outcome).toBe('succeeded')
        expect(stdout).toEqual([formatNoRuleApplies(0)])
        expect(modelCalls).toBe(0)
      },
    ))
})

describe('a run with no files and --rule', () => {
  test('--rule has no patterns to list from, so it is a tool error', async () => {
    const { outcome, stdout, stderr, modelCalls } = await run(['--rule', rule])

    expect(outcome).toBe('hit a tool error')
    expect(stdout).toEqual([])
    expect(stderr).toEqual([NO_FILES_GIVEN_LINE])
    expect(modelCalls).toBe(0)
  })
})
