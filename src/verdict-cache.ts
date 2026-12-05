import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { Context, Duration, Effect, FileSystem, Layer, Option, Path, Schema, Scope } from 'effect'

// Bump by hand whenever the request to Jev changes, so Verdicts cached for the old request are not reused.
export const CACHE_FORMAT_VERSION = 1

const BUSY_TIMEOUT = Duration.seconds(5)

export const DEFAULT_CACHE_DIRECTORY_NAME = '.rulebook'

const CACHE_FILE_NAME = 'cache.sqlite'

export const Samples = Schema.NonEmptyArray(Schema.Finite)
export type Samples = typeof Samples.Type

const SamplesAsJson = Schema.fromJsonString(Samples)

const CachedRow = Schema.Struct({ samples: SamplesAsJson })

export const VerdictCacheKey = Schema.String.pipe(Schema.brand('VerdictCacheKey'))
export type VerdictCacheKey = typeof VerdictCacheKey.Type

export class BrokenVerdictCache extends Schema.TaggedError<BrokenVerdictCache, { readonly brand: unique symbol }>()(
  'BrokenVerdictCache',
  {
    path: Schema.String,
    description: Schema.String,
  },
) {}

export interface OpenVerdictCache {
  readonly find: (key: VerdictCacheKey) => Effect.Effect<Option.Option<Samples>, BrokenVerdictCache>
  readonly store: (key: VerdictCacheKey, samples: Samples) => Effect.Effect<void, BrokenVerdictCache>
}

export class VerdictCache extends Context.Service<
  VerdictCache,
  {
    readonly open: (directory: string) => Effect.Effect<OpenVerdictCache, BrokenVerdictCache, Scope.Scope>
  }
>()('VerdictCache') {}

export const makeVerdictCacheKey = ({
  content,
  rule,
  modelName,
}: {
  readonly content: string
  readonly rule: string
  readonly modelName: string
}) => VerdictCacheKey.make(sha256(JSON.stringify([sha256(content), sha256(rule), modelName, CACHE_FORMAT_VERSION])))

export const VerdictCacheOnDisk = Layer.effect(
  VerdictCache,
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const open = (directory: string) =>
      Effect.gen(function* () {
        const databasePath = path.join(directory, CACHE_FILE_NAME)
        const toBrokenVerdictCache = describeBrokenVerdictCache(databasePath)
        yield* fileSystem.makeDirectory(directory, { recursive: true }).pipe(Effect.mapError(toBrokenVerdictCache))
        const database = yield* Effect.acquireRelease(
          Effect.try({ try: () => openDatabase(databasePath), catch: toBrokenVerdictCache }),
          // oxlint-disable-next-line typescript/prefer-readonly-parameter-types -- DatabaseSync is a mutable handle from node:sqlite
          (opened) =>
            Effect.sync(() => {
              opened.close()
            }),
        )
        const find = (key: VerdictCacheKey) =>
          Effect.gen(function* () {
            const maybeRow = yield* Effect.try({
              try: () =>
                Option.fromNullishOr<unknown>(database.prepare('SELECT samples FROM verdicts WHERE key = ?').get(key)),
              catch: toBrokenVerdictCache,
            })
            const maybeDecodingRow = Option.map(maybeRow, (row) =>
              Schema.decodeUnknownEffect(CachedRow)(row).pipe(Effect.mapError(toBrokenVerdictCache)),
            )
            const maybeCachedRow = yield* Effect.transposeOption(maybeDecodingRow)
            return Option.map(maybeCachedRow, ({ samples }) => samples)
          })
        const store = (key: VerdictCacheKey, samples: Samples) =>
          Effect.gen(function* () {
            const encodedSamples = yield* Schema.encodeEffect(SamplesAsJson)(samples).pipe(
              Effect.mapError(toBrokenVerdictCache),
            )
            yield* Effect.try({
              try: () =>
                database
                  .prepare('INSERT OR REPLACE INTO verdicts (key, samples) VALUES (?, ?)')
                  .run(key, encodedSamples),
              catch: toBrokenVerdictCache,
            })
          })
        return { find, store }
      })
    return { open }
  }),
)

const describeBrokenVerdictCache = (databasePath: string) => (cause: unknown) =>
  new BrokenVerdictCache({
    path: databasePath,
    description: cause instanceof Error ? cause.message : String(cause),
  })

const openDatabase = (databasePath: string) => {
  const database = new DatabaseSync(databasePath, { timeout: Duration.toMillis(BUSY_TIMEOUT) })
  try {
    database.exec('PRAGMA journal_mode=WAL')
    database.exec('CREATE TABLE IF NOT EXISTS verdicts (key TEXT PRIMARY KEY, samples TEXT NOT NULL)')
  } catch (error) {
    database.close()
    throw error
  }
  return database
}

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
