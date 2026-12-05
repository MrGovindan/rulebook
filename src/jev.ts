import { TypeSafeClient, TypeSafeDecisionModel } from '@effect/ai-typesafe'
import { Config, Effect, Layer, Option, Record, Redacted, Result, String } from 'effect'
import { DecisionModel } from 'effect/ai'
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http'
import packageJson from '../package.json' with { type: 'json' }
import { DecisionModelAccess, MissingCredentials } from './rulebook.ts'

interface JevCredentials {
  readonly RULEBOOK_JEV_API_URL: string
  readonly RULEBOOK_JEV_API_KEY: Redacted.Redacted
  readonly RULEBOOK_JEV_MODEL: string
}

export const Jev = Layer.unwrap(
  Effect.gen(function* () {
    const maybeCredentials = yield* JevCredentials
    return Option.match(Option.all(maybeCredentials), {
      onNone: () => accessWithoutJev(maybeCredentials),
      onSome: connectToJev,
    })
  }),
)

const JevCredentials = Config.all({
  RULEBOOK_JEV_API_URL: Config.option(Config.String('RULEBOOK_JEV_API_URL')).pipe(
    Config.map(Option.filter(String.hasNonWhitespace)),
  ),
  RULEBOOK_JEV_API_KEY: Config.option(Config.Redacted('RULEBOOK_JEV_API_KEY')).pipe(
    Config.map(Option.filter((apiKey) => String.hasNonWhitespace(Redacted.value(apiKey)))),
  ),
  RULEBOOK_JEV_MODEL: Config.option(Config.String('RULEBOOK_JEV_MODEL')).pipe(
    Config.map(Option.filter(String.hasNonWhitespace)),
  ),
})

const connectToJev = (credentials: JevCredentials) =>
  Layer.effect(
    DecisionModelAccess,
    Effect.map(Effect.service(DecisionModel.DecisionModel), (decisionModel) =>
      Result.succeed({ decisionModel, modelName: credentials.RULEBOOK_JEV_MODEL }),
    ),
  ).pipe(
    Layer.provide(TypeSafeDecisionModel.model(credentials.RULEBOOK_JEV_MODEL)),
    Layer.provide(
      TypeSafeClient.layer({
        apiUrl: credentials.RULEBOOK_JEV_API_URL,
        apiKey: credentials.RULEBOOK_JEV_API_KEY,
        transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader('User-Agent', USER_AGENT)),
      }),
    ),
    Layer.provide(FetchHttpClient.layer),
  )

const USER_AGENT = `rulebook/${packageJson.version}`

const accessWithoutJev = (maybeCredentials: Config.Success<typeof JevCredentials>) => {
  const missingKeys = Record.keys(
    Record.filter(maybeCredentials, (maybeCredential: Option.Option<unknown>) => Option.isNone(maybeCredential)),
  )
  return Layer.succeed(DecisionModelAccess, Result.fail(new MissingCredentials({ keys: missingKeys })))
}
