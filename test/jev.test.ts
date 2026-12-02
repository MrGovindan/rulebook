import { describe, expect, test } from 'bun:test'
import { ConfigProvider, Effect, Layer, Result } from 'effect'
import { Jev } from '../src/jev.ts'
import { DecisionModelAccess, MissingCredentials } from '../src/rulebook.ts'

// The Command tests fake DecisionModelAccess, so reading the RULEBOOK_JEV_* keys is only reachable here.
const accessFromEnvironment = (environment: Readonly<Record<string, string>>) =>
  Effect.runPromise(
    Effect.service(DecisionModelAccess).pipe(
      Effect.provide(Jev.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(environment))))),
    ),
  )

describe('reading the Jev credentials', () => {
  test('unset and blank keys are both missing, and named in the order of .env.example', async () => {
    const access = await accessFromEnvironment({
      RULEBOOK_JEV_API_URL: 'https://jev.example/v1',
      RULEBOOK_JEV_API_KEY: '  ',
    })

    expect(access).toEqual(
      Result.fail(new MissingCredentials({ keys: ['RULEBOOK_JEV_API_KEY', 'RULEBOOK_JEV_MODEL'] })),
    )
  })

  test('all three keys set give a decision model', async () => {
    const access = await accessFromEnvironment({
      RULEBOOK_JEV_API_URL: 'https://jev.example/v1',
      RULEBOOK_JEV_API_KEY: 'key',
      RULEBOOK_JEV_MODEL: 'jev-1.14',
    })

    expect(Result.isSuccess(access)).toBe(true)
  })
})
