import { NodeRuntime, NodeServices } from '@effect/platform-node'
import { ConfigProvider, Effect, Exit, Layer, Match, Option } from 'effect'
import { Command } from 'effect/cli'
import type { Runtime } from 'effect'
import packageJson from '../package.json' with { type: 'json' }
import { rulebook } from './cli.ts'
import { Jev } from './jev.ts'
import { RuleBroken } from './rulebook.ts'
import { VerdictCacheOnDisk } from './verdict-cache.ts'

const exitWithCode: Runtime.Teardown = (exit, onExit) => {
  const isRuleBroken = Option.exists(Exit.findErrorOption(exit), (error) => error instanceof RuleBroken)
  const exitCode = Match.value({ isSuccess: Exit.isSuccess(exit), isRuleBroken }).pipe(
    Match.when({ isSuccess: true }, () => 0),
    Match.when({ isRuleBroken: true }, () => 1),
    Match.orElse(() => 2),
  )
  onExit(exitCode)
}

// Node, unlike Bun, doesn't load .env by itself. The environment still wins over the file.
const dotEnvFile = ConfigProvider.fromDotEnv().pipe(Effect.orElseSucceed(() => ConfigProvider.fromUnknown({})))
const environmentThenDotEnv = ConfigProvider.layerAdd(dotEnvFile).pipe(Layer.provide(NodeServices.layer))

Command.run(rulebook, { version: packageJson.version }).pipe(
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- this is the entry point
  Effect.provide(
    Layer.mergeAll(Jev, VerdictCacheOnDisk.pipe(Layer.provide(NodeServices.layer)), NodeServices.layer).pipe(
      Layer.provide(environmentThenDotEnv),
    ),
  ),
  NodeRuntime.runMain({ disableErrorReporting: true, teardown: exitWithCode }),
)
