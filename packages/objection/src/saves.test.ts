import { defineMixin } from '@ditojs/server'
import { Model, TimestampedModel, type ModelProperties } from './index.ts'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './test/createTestApp.ts'
import {
  defineModelController,
  type Find,
  type ModelControllerDefinition
} from './index.ts'
import { collectSelects } from './test/collectSelects.ts'
import { createRequest } from './test/createRequest.ts'

const versionHeader = 'Dito-Record-Version'
const graphHeader = 'Dito-Record-Graph'

class Step extends Model {
  declare id: number
  declare title: string
  declare parentId: number | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    planId: { type: 'integer', foreign: true, nullable: true },
    parentId: { type: 'integer', foreign: true, nullable: true },
    cost: { type: 'integer', hidden: true, nullable: true }
  }

  static override relations: any = {
    parent: {
      relation: 'belongsTo',
      from: 'Step.parentId',
      to: 'Step.id'
    }
  }
}

class Plan extends TimestampedModel {
  declare id: number
  declare name: string
  declare steps: Step[]

  static override properties: ModelProperties = {
    name: { type: 'string', required: true },
    budget: { type: 'integer', hidden: true, nullable: true },
    updatedAt: { type: 'timestamp', default: 'now()', version: true }
  }

  static override relations: any = {
    steps: {
      relation: 'hasMany',
      from: 'Plan.id',
      to: 'Step.planId',
      owner: true
    },

    step: {
      relation: 'hasOne',
      from: 'Plan.id',
      to: 'Step.planId'
    }
  }
}

class Note extends Model {
  declare id: number
  declare text: string
  declare revision: number

  static override properties: ModelProperties = {
    text: { type: 'string', required: true },
    revision: { type: 'integer', default: 0, version: true }
  }
}

class Slug extends Model {
  declare id: string
  declare title: string

  static override properties: ModelProperties = {
    id: { type: 'string', primary: true, required: true },
    title: { type: 'string', required: true }
  }
}

class Card extends Model {
  declare id: number
  declare title: string
  declare planId: number | null

  static override properties: ModelProperties = {
    title: { type: 'string', required: true },
    planId: { type: 'integer', foreign: true, hidden: true, nullable: true }
  }

  static override relations: any = {
    plan: {
      relation: 'belongsTo',
      from: 'Card.planId',
      to: 'Plan.id'
    }
  }
}

const actions = {
  'get': true,
  'post': true,
  'get :id': true,
  'patch :id': true
} as const

describe('saves of model controllers', () => {
  let app: ReturnType<typeof createTestApp>
  let request: ReturnType<typeof createRequest>

  beforeAll(async () => {
    app = createTestApp({ models: { Plan, Step, Note, Slug, Card } })
    await app.setup()
    await createTestDatabase(app)
    const define = (
      path: string,
      definition: Partial<ModelControllerDefinition> = {}
    ) =>
      defineModelController({
        model: Plan,
        path,
        authorize: true,
        actions,
        ...definition
      })
    const withSteps: Find = { with: { steps: {} } }
    const graph = { find: withSteps, graph: true }
    request = createRequest([
      define('plans', graph),
      define('delta-plans', { ...graph, delta: true }),
      define('step-plans', {
        find: { with: { step: {} } },
        graph: { related: ['step'] },
        delta: true
      }),
      define('whole-plans', {
        ...graph,
        delta: true,
        actions: { ...actions, 'patch :id': { delta: false } }
      }),
      define('plain-plans', { find: withSteps, delta: true }),
      define('named-plans', { find: { properties: { id: true, name: true } } }),
      define('cheap-plans', {
        find: { ...withSteps, where: { name: 'Cheap' } },
        graph: true
      }),
      define('ordered-plans', {
        find: { ...withSteps, orderBy: { name: 'asc' } },
        actions: { 'delete :id': true }
      }),
      define('notes', {
        model: Note,
        delta: true,
        actions: {
          ...actions,
          'put :id': ({ database, id, data }) =>
            Note.query(database).patchAndFetchById(id, data),
          'post :id/publish': ({ database, id }) =>
            Note.query(database).patchAndFetchById(id, { text: 'Published' })
        }
      }),
      define('touched-notes', {
        model: Note,
        actions: {
          'patch :id': async ({ database, next }) => {
            const note = (await next()) as Note
            await note.$query(database).patch({ text: `${note.text}!` })
            return note
          }
        }
      }),
      define('steps', { model: Step, graph: true, delta: true }),
      define('slugs', { model: Slug }),
      define('cards', { model: Card, graph: true })
    ])
  })

  afterEach(async () => {
    await Card.query().delete()
    await Slug.query().delete()
    await Step.query().delete()
    await Plan.query().delete()
    await Note.query().delete()
  })

  afterAll(() => destroyTestApp(app))

  const insertPlan = async (): Promise<Plan> =>
    Plan.query().insertGraphAndFetch({
      name: 'Plan',
      steps: [{ title: 'One' }, { title: 'Two' }]
    })

  const loadVersion = async (path: string) => {
    const { headers } = await request('GET', path)
    return { [versionHeader]: headers.get(versionHeader)! }
  }

  const getTitles = async () => {
    const steps = await Step.query().orderBy('title')
    return steps.map(({ title }) => title)
  }

  // Each select reads its table once: the record, then its steps.
  const getTables = (selects: string[]) =>
    selects.map(sql => sql.match(/ from "(\w+)"/)![1])

  it('reads a record once, with its relations', async () => {
    const { id } = await insertPlan()
    const selects = await collectSelects(app.adapter, () =>
      request('GET', `plans/${id}`)
    )
    expect(getTables(selects)).toEqual(['Plan', 'Step'])
  })

  it('reads a record once after changing it', async () => {
    const { id } = await insertPlan()
    const url = `plain-plans/${id}`
    const version = await loadVersion(url)
    const selects = await collectSelects(app.adapter, () =>
      request('PATCH', url, { name: 'New' }, version)
    )
    // The first locks the version of the record:
    expect(getTables(selects)).toEqual(['Plan', 'Plan', 'Step'])
  })

  describe('with `graph`', () => {
    it('creates a record with its related records', async () => {
      const { status, data } = await request('POST', 'plans', {
        name: 'New',
        steps: [{ title: 'One' }]
      })
      expect(status).toBe(201)
      expect(data).toMatchObject({ name: 'New', steps: [{ title: 'One' }] })
      expect(await getTitles()).toEqual(['One'])
    })

    it('patches, adds and removes related records', async () => {
      const { id, steps } = await insertPlan()
      const { status, data } = await request('PATCH', `plans/${id}`, {
        steps: [{ id: steps[0].id, title: 'Changed' }, { title: 'New' }]
      })
      expect(status).toBe(200)
      expect(data.name).toBe('Plan')
      expect(data.steps).toHaveLength(2)
      expect(await getTitles()).toEqual(['Changed', 'New'])
    })

    it('saves nothing when a related record is invalid', async () => {
      const { id } = await insertPlan()
      const { status, data } = await request('PATCH', `plans/${id}`, {
        name: 'Changed',
        steps: [{ title: 1 }]
      })
      expect(status).toBe(400)
      expect(Object.keys(data.errors)).toEqual(['steps/0/title'])
      expect((await Plan.query().findById(id))!.name).toBe('Plan')
      expect(await getTitles()).toEqual(['One', 'Two'])
    })

    it('answers missing records with 404', async () => {
      const { status } = await request('PATCH', 'plans/0', { name: 'x' })
      expect(status).toBe(404)
    })

    it('deletes records whose `find` loads relations', async () => {
      const { id } = await insertPlan()
      const { data } = await request('DELETE', `ordered-plans/${id}`)
      expect(data).toEqual({ count: 1 })
      expect(await Plan.query().findById(id)).toBeUndefined()
    })

    it('saves the records that `find` finds by conditions', async () => {
      const plan = await insertPlan()
      const cheap = await Plan.query().insertGraphAndFetch({
        name: 'Cheap',
        steps: [{ title: 'Three' }]
      })
      const steps = [{ title: 'New' }]
      const hidden = await request('PATCH', `cheap-plans/${plan.id}`, { steps })
      expect(hidden.status).toBe(404)
      const { status, data } = await request(
        'PATCH',
        `cheap-plans/${cheap.id}`,
        { steps }
      )
      expect(status).toBe(200)
      expect(data.steps).toMatchObject(steps)
      expect(await getTitles()).toEqual(['New', 'One', 'Two'])
    })
  })

  describe('with properties that clients may not write', () => {
    const getAmounts = async () => {
      const [plans, steps] = [await Plan.query(), await Step.query()]
      return [...plans, ...steps].map(
        (record: any) => record.budget ?? record.cost ?? null
      )
    }

    it('leaves out hidden properties', async () => {
      const { status, data } = await request('POST', 'plans', {
        name: 'New',
        budget: 100,
        steps: [{ title: 'One', cost: 10 }]
      })
      expect(status).toBe(201)
      expect(await getAmounts()).toEqual([null, null])
      const patched = await request('PATCH', `plans/${data.id}`, {
        name: 'Changed',
        budget: 100,
        steps: [{ id: data.steps[0].id, cost: 10 }, { title: 'Two', cost: 20 }]
      })
      expect(patched.status).toBe(200)
      expect(patched.data.name).toBe('Changed')
      expect(await getAmounts()).toEqual([null, null, null])
      const plain = await request('PATCH', `plain-plans/${data.id}`, {
        budget: 100
      })
      expect(plain.status).toBe(200)
      expect(await getAmounts()).toEqual([null, null, null])
    })

    it('leaves out hidden properties of single related records', async () => {
      const { status, data } = await request('POST', 'step-plans', {
        name: 'New',
        step: { title: 'Only', cost: 10 }
      })
      expect(status).toBe(201)
      expect(data.step.title).toBe('Only')
      expect(await getAmounts()).toEqual([null, null])
    })

    it('saves graphs without their single related record', async () => {
      const { status, data } = await request('POST', 'step-plans', {
        name: 'New',
        step: null
      })
      expect(status).toBe(201)
      expect(data).toMatchObject({ name: 'New', step: null })
    })

    it('keeps the id of the path', async () => {
      const { id } = await insertPlan()
      for (const path of ['plans', 'plain-plans']) {
        const { status, data } = await request('PATCH', `${path}/${id}`, {
          id: id + 100,
          name: 'Changed'
        })
        expect(status).toBe(200)
        expect(data).toMatchObject({ id, name: 'Changed' })
      }
    })

    it('leaves out generated ids on post and in new owned graph records', async () => {
      const plain = await request('POST', 'plain-plans', {
        id: 99999,
        name: 'Plain'
      })
      expect(plain.status).toBe(201)
      expect(plain.data.id).not.toBe(99999)

      const graph = await request('POST', 'plans', {
        id: 99998,
        name: 'Graph',
        steps: [
          { '#id': 'first', 'id': 88888, 'title': 'One' },
          { title: 'Two', parent: { '#ref': 'first' } }
        ]
      })
      expect(graph.status).toBe(201)
      expect(graph.data.id).not.toBe(99998)
      const first = graph.data.steps.find((step: Step) => step.title === 'One')
      const second = graph.data.steps.find((step: Step) => step.title === 'Two')
      expect(first.id).not.toBe(88888)
      expect(second.parentId).toBe(first.id)

      // App-supplied ids and direct model inserts stay writable:
      const slug = await request('POST', 'slugs', {
        id: 'intro',
        title: 'Intro'
      })
      expect(slug.status).toBe(201)
      expect(slug.data.id).toBe('intro')
      const direct = await Note.query().insertAndFetch({
        id: 77777,
        text: 'Direct'
      })
      expect(direct.id).toBe(77777)
    })

    it('leaves out belongsTo relations whose foreign key is hidden', async () => {
      const plan = await insertPlan()
      const created = await request('POST', 'cards', {
        title: 'Card',
        plan: { id: plan.id }
      })
      expect(created.status).toBe(201)
      expect((await Card.query().findById(created.data.id))!.planId).toBeNull()

      const patched = await request('PATCH', `cards/${created.data.id}`, {
        title: 'Changed',
        plan: { id: plan.id }
      })
      expect(patched.status).toBe(200)
      expect((await Card.query().findById(created.data.id))!.planId).toBeNull()
    })
  })

  describe('with a version', () => {
    it('sends the version of records', async () => {
      const { id, updatedAt, steps } = await insertPlan()
      const version = JSON.stringify(updatedAt)
      expect(await loadVersion(`plans/${id}`)).toEqual({
        [versionHeader]: version
      })
      // Also when the shape leaves it out:
      expect(await loadVersion(`named-plans/${id}`)).toEqual({
        [versionHeader]: version
      })
      const created = await request('POST', 'plans', { name: 'New' })
      expect(created.headers.get(versionHeader)).toMatch(/^"\d{4}-/)
      const list = await request('GET', 'plans')
      expect(list.headers.has(versionHeader)).toBe(false)
      const step = await request('GET', `steps/${steps[0].id}`)
      expect(step.headers.has(versionHeader)).toBe(false)
    })

    it('answers with only the version', async () => {
      const { id, steps } = await insertPlan()
      const { status, headers, data } = await request(
        'GET',
        `plans/${id}/record-version`
      )
      expect(status).toBe(204)
      expect(data).toBeNull()
      expect(headers.get(versionHeader)).toBe(
        (await loadVersion(`plans/${id}`))[versionHeader]
      )
      for (const path of ['plans/0', `steps/${steps[0].id}`]) {
        const { status } = await request('GET', `${path}/record-version`)
        expect(status).toBe(404)
      }
    })

    it('authorizes the version like its record', async () => {
      const { id } = await insertPlan()
      const send = createRequest([
        defineModelController({
          model: Plan,
          path: 'plans',
          authorize: true,
          mixins: [
            defineMixin({
              actions: { 'get :id': { authorize: () => false } }
            })
          ],
          actions: { 'get': true, 'get :id': true }
        })
      ])
      expect((await send('GET', 'plans')).status).toBe(200)
      expect((await send('GET', `plans/${id}`)).status).toBe(401)
      const { status, headers } = await send(
        'GET',
        `plans/${id}/record-version`
      )
      expect(status).toBe(401)
      expect(headers.has(versionHeader)).toBe(false)
    })

    it('refuses saves of records that changed since', async () => {
      const { id } = await insertPlan()
      const url = `plans/${id}`
      const version = await loadVersion(url)
      const saved = await request('PATCH', url, { name: 'A' }, version)
      expect(saved.status).toBe(200)
      const stale = await request('PATCH', url, { name: 'B' }, version)
      expect(stale.status).toBe(412)
      const next = { [versionHeader]: saved.headers.get(versionHeader)! }
      expect(next).toEqual(await loadVersion(url))
      const again = await request('PATCH', url, { name: 'C' }, next)
      expect(again.status).toBe(200)
      expect((await Plan.query().findById(id))!.name).toBe('C')
    })

    it('lets only one of two saves at the same time pass', async () => {
      const { id } = await Note.query().insertAndFetch({ text: 'Note' })
      const version = await loadVersion(`notes/${id}`)
      const started = Promise.withResolvers<void>()
      const finish = Promise.withResolvers<void>()
      const send = createRequest([
        defineModelController({
          model: Note,
          path: 'notes',
          authorize: true,
          actions: {
            // Keep the first save open after its check:
            'patch :id': async ({ data, next }) => {
              if (data.text === 'A') {
                started.resolve()
                await finish.promise
              }
              return next()
            }
          }
        })
      ])
      const save = (text: string) =>
        send('PATCH', `notes/${id}`, { text }, version)
      const first = save('A')
      await started.promise
      const second = save('B')
      // Give the second save the time to pass its check, if it could:
      await new Promise(resolve => setTimeout(resolve, 100))
      finish.resolve()
      expect((await first).status).toBe(200)
      expect((await second).status).toBe(412)
      expect((await Note.query().findById(id))!.text).toBe('A')
    })

    it('writes the next version when only relations change', async () => {
      const { id, steps } = await insertPlan()
      const url = `plans/${id}`
      const version = await loadVersion(url)
      const body = {
        steps: steps.map(({ id }) => ({ id, title: 'Changed' }))
      }
      expect((await request('PATCH', url, body, version)).status).toBe(200)
      expect(await loadVersion(url)).not.toEqual(version)
      expect((await request('PATCH', url, body, version)).status).toBe(412)
    })

    it('ignores versions in the body', async () => {
      const { id } = await Note.query().insertAndFetch({ text: 'Note' })
      const url = `notes/${id}`
      const { data } = await request(
        'PATCH',
        url,
        { text: 'A', revision: 9 },
        await loadVersion(url)
      )
      expect(data).toEqual({ id, text: 'A', revision: 1 })
    })

    it('starts the versions of records without one at 1', async () => {
      const { id } = await Note.query().insertAndFetch({ text: 'Note' })
      await app.adapter
        .knex(Note.tableName)
        .where({ id })
        .update({ revision: null })
      const url = `notes/${id}`
      const version = await loadVersion(url)
      expect(version).toEqual({ [versionHeader]: 'null' })
      const { data } = await request('PATCH', url, { text: 'A' }, version)
      expect(data).toEqual({ id, text: 'A', revision: 1 })
    })

    it('checks no saves without a version', async () => {
      const { id } = await insertPlan()
      for (const name of ['A', 'B']) {
        const { status } = await request('PATCH', `plans/${id}`, { name })
        expect(status).toBe(200)
      }
    })

    it('sends the version that handlers write after the save', async () => {
      const { id } = await Note.query().insertAndFetch({ text: 'Note' })
      const { headers, data } = await request(
        'PATCH',
        `touched-notes/${id}`,
        { text: 'Saved' },
        await loadVersion(`notes/${id}`)
      )
      expect(headers.get(versionHeader)).toBe('2')
      expect(data).toEqual({ id, text: 'Saved!', revision: 2 })
    })

    it('checks and sends the version on custom record write actions', async () => {
      const { id } = await Note.query().insertAndFetch({ text: 'Note' })
      const url = `notes/${id}`
      const version = await loadVersion(url)
      const replaced = await request('PUT', url, { text: 'Replaced' }, version)
      expect(replaced.status).toBe(200)
      expect(replaced.headers.get(versionHeader)).toBe('1')
      expect(
        (await request('PUT', url, { text: 'Stale' }, version)).status
      ).toBe(412)
      expect(
        (await request('POST', `${url}/publish`, undefined, version)).status
      ).toBe(412)
      const published = await request(
        'POST',
        `${url}/publish`,
        undefined,
        await loadVersion(url)
      )
      expect(published.status).toBe(200)
      expect(published.headers.get(versionHeader)).toBe('2')
    })
  })

  describe('with `delta`', () => {
    it('sends the relations that the record holds', async () => {
      const { id, steps } = await insertPlan()
      const getGraph = async (path: string) =>
        (await request('GET', path)).headers.get(graphHeader)
      expect(await getGraph(`delta-plans/${id}`)).toBe('{"steps":{}}')
      expect(await getGraph(`plain-plans/${id}`)).toBe('{}')
      expect(await getGraph(`plans/${id}`)).toBeNull()
      expect(await getGraph(`whole-plans/${id}`)).toBeNull()
      expect(await getGraph(`steps/${steps[0].id}`)).toBeNull()
      expect(await getGraph('delta-plans')).toBeNull()
      // Relations without a record aren't held:
      expect(await getGraph(`step-plans/${id}`)).toBe('{"step":{}}')
      await Step.query().delete()
      expect(await getGraph(`step-plans/${id}`)).toBe('{}')
    })

    it('only saves the changes', async () => {
      const { id, steps } = await insertPlan()
      const url = `delta-plans/${id}`
      const version = await loadVersion(url)
      const { status, data, headers } = await request(
        'PATCH',
        url,
        {
          '#delta': true,
          'steps': [{ 'id': steps[0].id, '#removed': true }, { title: 'Three' }]
        },
        version
      )
      expect(status).toBe(200)
      expect(data.name).toBe('Plan')
      expect(await getTitles()).toEqual(['Three', 'Two'])
      expect(headers.get(versionHeader)).not.toBe(version[versionHeader])
    })

    it.each(['delta-plans', 'plain-plans'])(
      'keeps the version of %s when nothing changed',
      async path => {
        const { id } = await insertPlan()
        const url = `${path}/${id}`
        const version = await loadVersion(url)
        const { status } = await request(
          'PATCH',
          url,
          { '#delta': true },
          version
        )
        expect(status).toBe(200)
        expect(await loadVersion(url)).toEqual(version)
      }
    )

    it('applies deltas without `graph` as patches', async () => {
      const { id } = await insertPlan()
      const url = `plain-plans/${id}`
      const { status, data } = await request(
        'PATCH',
        url,
        { '#delta': true, 'name': 'A' },
        await loadVersion(url)
      )
      expect(status).toBe(200)
      expect(data.name).toBe('A')
    })

    it('refuses deltas that it does not take', async () => {
      const { id, steps } = await insertPlan()
      const version = await loadVersion(`plans/${id}`)
      const send = async (
        path: string,
        delta: unknown,
        headers?: Record<string, string>
      ) => {
        const body = { '#delta': delta, 'name': 'A' }
        return (await request('PATCH', path, body, headers)).status
      }
      expect(await send(`plans/${id}`, true, version)).toBe(400)
      expect(await send(`whole-plans/${id}`, true, version)).toBe(400)
      expect(await send(`steps/${steps[0].id}`, true, version)).toBe(400)
      expect(await send(`delta-plans/${id}`, false, version)).toBe(400)
      // Without the version of the record:
      expect(await send(`delta-plans/${id}`, true)).toBe(428)
      const created = await request('POST', 'delta-plans', {
        '#delta': true,
        'name': 'A'
      })
      expect(created.status).toBe(400)
      expect((await Plan.query()).map(({ name }) => name)).toEqual(['Plan'])
      const note = await Note.query().insertAndFetch({ text: 'Note' })
      const noteVersion = await loadVersion(`notes/${note.id}`)
      const putDelta = await request(
        'PUT',
        `notes/${note.id}`,
        { '#delta': true, 'text': 'Changed' },
        noteVersion
      )
      expect(putDelta.status).toBe(400)
      const postDelta = await request(
        'POST',
        `notes/${note.id}/publish`,
        { '#delta': true },
        noteVersion
      )
      expect(postDelta.status).toBe(400)
    })
  })
})
