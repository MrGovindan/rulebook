import { Array, Number, Effect, Option, Ref, Schema } from 'effect'
import { askJevHowLikelyTheFileFollows } from './ask-jev.ts'
import type { AskingJev } from './ask-jev.ts'
import { readFiles } from './read-files.ts'
import type { SourceFile } from './read-files.ts'
import { DecisionModelAccess, isFailing, Verdict } from './rulebook.ts'
import type { Concurrency, Margin, PassThreshold, RulebookRule } from './rulebook.ts'
import { makeVerdictCacheKey, VerdictCache } from './verdict-cache.ts'
import type { OpenVerdictCache, Samples, VerdictCacheKey } from './verdict-cache.ts'

const SCORE_TOLERANCE = 1e-9

class FailedFast extends Schema.TaggedError<FailedFast, { readonly brand: unique symbol }>()('FailedFast', {}) {}

interface Pair {
  readonly rule: RulebookRule
  readonly file: SourceFile
}

export interface CacheSettings {
  readonly directory: string
  readonly isReadSkipped: boolean
}

interface Judging extends AskingJev {
  readonly modelName: string
  readonly cache: OpenVerdictCache
  readonly isReadSkipped: boolean
}

export const checkFiles = (
  paths: ReadonlyArray<string>,
  rules: ReadonlyArray<RulebookRule>,
  concurrency: Concurrency,
  isFailFast: boolean,
  { directory, isReadSkipped }: CacheSettings,
  onRateLimited: AskingJev['onRateLimited'],
) =>
  Effect.gen(function* () {
    const pathsSomeRuleAppliesTo = Array.filter(paths, (path) => Array.some(rules, (rule) => rule.appliesTo(path)))
    const files = yield* readFiles(pathsSomeRuleAppliesTo)
    if (Array.isReadonlyArrayEmpty(files)) return []

    const { decisionModel, modelName } = yield* Effect.fromResult(yield* DecisionModelAccess)
    const verdictCache = yield* VerdictCache
    return yield* Effect.scoped(
      Effect.gen(function* () {
        const cache = yield* verdictCache.open(directory)
        return yield* judgeFiles(
          { decisionModel, modelName, cache, isReadSkipped, onRateLimited },
          rules,
          files,
          concurrency,
          isFailFast,
        )
      }),
    )
  })

const judgeFiles = (
  judging: Judging,
  rules: ReadonlyArray<RulebookRule>,
  files: ReadonlyArray<SourceFile>,
  concurrency: Concurrency,
  isFailFast: boolean,
) =>
  Effect.gen(function* () {
    const completed = yield* Ref.make<ReadonlyArray<Verdict>>([])
    const pairs = Array.flatMap(rules, (rule) => {
      const filesTheRuleAppliesTo = Array.filter(files, (file) => rule.appliesTo(file.path))
      return Array.map(filesTheRuleAppliesTo, (file) => ({ rule, file }))
    })
    const judgments = Array.map(pairs, ({ rule, file }: Pair) =>
      judgeFile(judging, rule, file).pipe(
        Effect.tap((verdict) => Ref.update(completed, Array.append(verdict))),
        Effect.filterOrFail(
          (verdict) => {
            const shouldStop = isFailing(verdict) && isFailFast
            return !shouldStop
          },
          () => new FailedFast(),
        ),
      ),
    )
    return yield* Effect.all(judgments, { concurrency }).pipe(
      Effect.catchTag('FailedFast', () =>
        Ref.get(completed).pipe(
          Effect.map((done) =>
            Array.map(pairs, ({ rule, file }: Pair) =>
              Array.findFirst(done, (verdict) => {
                const isVerdictForPair = verdict.ruleName === rule.name && verdict.path === file.path
                return isVerdictForPair
              }).pipe(
                Option.getOrElse(
                  () =>
                    new Verdict({
                      path: file.path,
                      ruleName: rule.name,
                      judgment: Option.none(),
                      isReusedFromCache: false,
                    }),
                ),
              ),
            ),
          ),
        ),
      ),
    )
  })

const judgeFile = (judging: Judging, rulebookRule: RulebookRule, file: SourceFile) =>
  Effect.gen(function* () {
    const key = makeVerdictCacheKey({
      content: file.content,
      rule: rulebookRule.rule,
      modelName: judging.modelName,
    })
    const maybeReusableSamples = yield* findReusableSamples(judging, rulebookRule, key)
    if (Option.isSome(maybeReusableSamples)) {
      return makeVerdict(rulebookRule, file, maybeReusableSamples.value, { isReusedFromCache: true })
    }
    const samples = yield* askJevForSamples(judging, rulebookRule, file)
    yield* judging.cache.store(key, samples)
    return makeVerdict(rulebookRule, file, samples, { isReusedFromCache: false })
  })

const findReusableSamples = (judging: Judging, rulebookRule: RulebookRule, key: VerdictCacheKey) =>
  Effect.gen(function* () {
    if (judging.isReadSkipped) {
      return Option.none<Samples>()
    }
    const maybeCachedSamples = yield* judging.cache.find(key)
    return Option.filter(maybeCachedSamples, (cachedSamples) => !needsRevalidation(rulebookRule, cachedSamples))
  })

const needsRevalidation = ({ passThreshold, maybeRerunning }: RulebookRule, cachedSamples: Samples) =>
  Option.exists(maybeRerunning, ({ margin, reruns }) => {
    const wouldRerunFirstSample = isWithinMargin(Array.headNonEmpty(cachedSamples), passThreshold, margin)
    const hasFewerSamplesThanRerunning = cachedSamples.length < 1 + reruns
    return wouldRerunFirstSample && hasFewerSamplesThanRerunning
  })

const askJevForSamples = (judging: Judging, rulebookRule: RulebookRule, file: SourceFile) =>
  Effect.gen(function* () {
    const { passThreshold, maybeRerunning } = rulebookRule
    const askJev = askJevHowLikelyTheFileFollows(judging, rulebookRule.rule, file)
    const firstSample = yield* askJev
    const rerunSamples = yield* Option.match(maybeRerunning, {
      onNone: () => Effect.succeed([]),
      onSome: ({ margin, reruns }) =>
        isWithinMargin(firstSample, passThreshold, margin)
          ? Effect.replicateEffect(askJev, reruns)
          : Effect.succeed([]),
    })
    return Array.prepend(rerunSamples, firstSample)
  })

const makeVerdict = (
  { name, passThreshold, maybeRerunning }: RulebookRule,
  file: SourceFile,
  samples: Samples,
  { isReusedFromCache }: { readonly isReusedFromCache: boolean },
) => {
  const score = Number.sumAll(samples) / samples.length
  const wasRerun = samples.length > 1
  return new Verdict({
    path: file.path,
    ruleName: name,
    judgment: Option.some({
      score,
      samples,
      isPass: isAtOrAbove(score, passThreshold),
      isUncertain:
        wasRerun && Option.exists(maybeRerunning, ({ margin }) => isWithinMargin(score, passThreshold, margin)),
    }),
    isReusedFromCache,
  })
}

const isAtOrAbove = (score: number, passThreshold: PassThreshold) => score + SCORE_TOLERANCE >= passThreshold

const isWithinMargin = (score: number, passThreshold: PassThreshold, margin: Margin) =>
  Math.abs(score - passThreshold) <= margin + SCORE_TOLERANCE
