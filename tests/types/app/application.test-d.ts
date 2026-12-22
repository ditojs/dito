import { assertType, expectTypeOf, describe, it } from 'vitest'
import {
  Application,
  type ApplicationConfig,
  type Services,
  type Storage,
  useApp
} from '@ditojs/app'
import {
  type AssetModel,
  type AssetReference,
  type CredentialModel,
  type Model,
  type ModelAsset,
  type ObjectionAdapter,
  type UserModel
} from '@ditojs/objection'
import type { Logger } from '@ditojs/server'
import type { adapter, app } from './fixtures.ts'

declare module '@ditojs/app' {
  interface ApplicationAdapters {
    main: typeof adapter
    legacy: ObjectionAdapter
  }
}

describe('Application', () => {
  it('models property exists', () => {
    type Adapter = typeof adapter
    expectTypeOf<Adapter['models']>()
      .not.toBeAny()
    expectTypeOf<Adapter['models']>().toHaveProperty('Item')
    expectTypeOf<Adapter['models']>().toHaveProperty('User')
  })

  it('start and stop return promises', () => {
    type App = typeof app
    expectTypeOf<ReturnType<App['start']>>()
      .toEqualTypeOf<Promise<void>>()
    expectTypeOf<ReturnType<App['stop']>>()
      .toEqualTypeOf<Promise<void>>()
  })

  it('useApp returns the application', () => {
    expectTypeOf(useApp()).toEqualTypeOf<Application>()
  })

  it('addModels accepts model class map', () => {
    type Adapter = typeof adapter
    expectTypeOf<Adapter['addModels']>().toBeFunction()
  })

  it('addStorage requires a name for configurations', () => {
    const application = {} as Application
    application.addStorage({ type: 'disk', path: 'uploads' }, 'uploads')
    application.addStorage({} as Storage)
    // @ts-expect-error: Storage configurations need a name.
    application.addStorage({ type: 'disk', path: 'uploads' })
  })

  it('asset methods always return arrays', () => {
    type Adapter = typeof adapter
    expectTypeOf<ReturnType<Adapter['createAssets']>>().toEqualTypeOf<
      Promise<Model[]>
    >()
    expectTypeOf<ReturnType<Adapter['releaseUnusedAssets']>>().toEqualTypeOf<
      Promise<AssetModel[]>
    >()
    expectTypeOf<Adapter['releaseUnusedAssets']>().toBeCallableWith({
      olderThan: 0
    })
    expectTypeOf<Adapter['releaseUnusedAssets']>().toBeCallableWith({
      olderThan: false
    })
    expectTypeOf<Adapter['releaseUnusedAssets']>().toBeCallableWith({
      // @ts-expect-error: `timeThreshold` is renamed to `olderThan`.
      timeThreshold: 0
    })
    expectTypeOf<ReturnType<Adapter['getAssetReferences']>>().toEqualTypeOf<
      Promise<AssetReference[]>
    >()
    expectTypeOf<AssetReference['dataPath']>().toEqualTypeOf<string>()
    expectTypeOf<AssetReference['config']>().toEqualTypeOf<ModelAsset>()
    expectTypeOf<
      Awaited<
        ReturnType<Adapter['recountAssets']>
      >['missing'][number]['references']
    >().toEqualTypeOf<AssetReference[]>()
  })

  it('carries the refresh of the session in the request locals', () => {
    const application = {} as Application
    expectTypeOf(application.requestLocals.refreshSession).toEqualTypeOf<
      ((user: Model, hash: string) => void) | null | undefined
    >()
  })
})

describe('Application logger', () => {
  it('is a logger of `createHono()`', () => {
    expectTypeOf<Application['logger']>().toExtend<Logger>()
  })
})

describe('ApplicationAdapters — typed adapter registry', () => {
  it('types app.adapters via module augmentation and checks constructor adapters', () => {
    const application = {} as Application
    expectTypeOf(application.adapters.main).toEqualTypeOf<typeof adapter>()
    expectTypeOf(application.adapters.main.models).toHaveProperty('Item')
    expectTypeOf(application.adapters.legacy).toEqualTypeOf<ObjectionAdapter>()
    // @ts-expect-error: Unknown adapter key.
    void application.adapters.unknown

    assertType<Application>(
      new Application({
        adapters: {
          main: {} as typeof adapter,
          legacy: {} as ObjectionAdapter
        }
      })
    )
    assertType<Application>(
      new Application({
        adapters: {
          // @ts-expect-error: Adapter values must satisfy AppAdapter.
          bad: 'not-an-adapter'
        }
      })
    )
  })
})
