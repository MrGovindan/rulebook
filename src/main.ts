import { BunRuntime, BunServices } from '@effect/platform-bun'
import { Console, Effect, Exit, Layer, Match, Option } from 'effect'
import { Command } from 'effect/cli'
import type { Runtime } from 'effect'
import { rulebook } from './cli.ts'
import { Jev } from './jev.ts'
import { MISSING_CONFIG_LINE } from './report.ts'
import { RuleBroken } from './rulebook.ts'

const exitWithCode: Runtime.Teardown = (exit, onExit) => {
  const isRuleBroken = Option.exists(Exit.findErrorOption(exit), (error) => error instanceof RuleBroken)
  const exitCode = Match.value({ isSuccess: Exit.isSuccess(exit), isRuleBroken }).pipe(
    Match.when({ isSuccess: true }, () => 0),
    Match.when({ isRuleBroken: true }, () => 1),
    Match.orElse(() => 2),
  )
  onExit(exitCode)
}

Command.run(rulebook, { version: '0.0.0' }).pipe(
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- this is the entry point
  Effect.provide(Layer.merge(Jev, BunServices.layer)),
  Effect.tapErrorTag('ConfigError', () => Console.error(MISSING_CONFIG_LINE)),
  BunRuntime.runMain({ disableErrorReporting: true, teardown: exitWithCode }),
)
