import { TypeSafeClient, TypeSafeDecisionModel } from '@effect/ai-typesafe'
import { Config, Effect, Layer } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http'

const USER_AGENT = 'rulebook/0.0.0'

const JevClient = TypeSafeClient.layerConfig({
  apiUrl: Config.String('JEV_API_URL'),
  apiKey: Config.Redacted('JEV_API_KEY'),
  transformClient: HttpClient.mapRequest(HttpClientRequest.setHeader('User-Agent', USER_AGENT)),
}).pipe(Layer.provide(FetchHttpClient.layer))

const JevModel = Layer.unwrap(Effect.map(Config.String('JEV_MODEL'), TypeSafeDecisionModel.model))

export const Jev = JevModel.pipe(Layer.provide(JevClient))
