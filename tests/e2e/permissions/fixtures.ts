import {
  defineScenario,
  defineScenarioController
} from '../../utils/fixture-app.js'
import { Secret } from './models/Secret.js'
import { Vault } from './models/Vault.js'

export { expect } from '@playwright/test'

export const test = defineScenario({
  dirname: import.meta.dirname,
  models: { Vault, Secret },
  controllers: () => [
    // Denies access to the logged in user, like controllers that require roles
    // the user doesn't have.
    defineScenarioController({
      model: Secret,
      path: 'secrets',
      authorize: () => false
    })
  ],
  beforeEach: async () => {
    await Vault.query().insert({ id: 1, name: 'Vault' })
    await Secret.query().insert({ id: 1, name: 'Hidden' })
  }
})
