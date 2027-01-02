import * as Alchemy from 'alchemy'
import * as Layer from 'effect/Layer'
import { stateDirectory } from './settings.ts'

export const state = Alchemy.localState().pipe(
  Layer.provide(Layer.succeed(Alchemy.AlchemyContext, { dotAlchemy: stateDirectory, dev: false, adopt: false })),
)
