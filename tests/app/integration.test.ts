import type { ModelProperties } from '@ditojs/objection'
import { Model } from '@ditojs/objection'
import {
  createTestApp,
  createTestDatabase,
  destroyTestApp
} from './setup.js'

class Task extends Model {
  declare id: number
  declare name: string
  declare done: boolean

  static override properties: ModelProperties = {
    name: {
      type: 'string',
      required: true
    },
    done: {
      type: 'boolean'
    }
  }
}

class Tag extends Model {
  declare id: number
  declare label: string
  declare tasks: Task[]

  static override properties: ModelProperties = {
    label: {
      type: 'string',
      required: true
    }
  }

  static override relations = {
    tasks: {
      relation: 'manyToMany' as const,
      from: 'Tag.id',
      to: 'Task.id'
    }
  }
}

describe('PGlite integration', () => {
  const app = createTestApp({
    models: { Task, Tag }
  })

  beforeAll(async () => {
    await createTestDatabase(app)
    await app.adapter.knex.schema.createTable(
      'TagTask',
      table => {
        table.increments('id').primary()
        table
          .integer('tagId')
          .unsigned()
          .references('id')
          .inTable('Tag')
        table
          .integer('taskId')
          .unsigned()
          .references('id')
          .inTable('Task')
      }
    )
    await app.setup()
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  afterEach(async () => {
    await app.adapter.knex('TagTask').del()
    await app.adapter.knex('Tag').del()
    await app.adapter.knex('Task').del()
  })

  it('should insert and query a model', async () => {
    await Task.query().insert({
      name: 'Write tests',
      done: false
    })
    const tasks = await Task.query()
    expect(tasks).toHaveLength(1)
    expect(tasks[0].name).toBe('Write tests')
    expect(tasks[0].done).toBe(false)
  })

  it('should update a model', async () => {
    const task = await Task.query().insert({
      name: 'Update me',
      done: false
    })
    await Task.query().findById(task.id).patch({ done: true })
    const updated = await Task.query().findById(
      task.id
    )
    expect(updated!.done).toBe(true)
  })

  it('should delete a model', async () => {
    const task = await Task.query().insert({
      name: 'Delete me'
    })
    await Task.query().deleteById(task.id)
    const result = await Task.query()
    expect(result).toHaveLength(0)
  })

  it('should support relations', async () => {
    const task = await Task.query().insert({
      name: 'Tagged task',
      done: false
    })
    const tag = await Tag.query().insert({
      label: 'urgent'
    })
    await app.adapter.knex('TagTask').insert({
      tagId: tag.id,
      taskId: task.id
    })
    const tagWithTasks = await Tag.query()
      .findById(tag.id)
      .withGraphFetched('tasks')
    expect(tagWithTasks!.tasks).toHaveLength(1)
    expect(tagWithTasks!.tasks[0].name).toBe(
      'Tagged task'
    )
  })

  it('should support transactions', async () => {
    const trx = await app.adapter.knex.transaction()
    try {
      await Task.query(trx).insert({
        name: 'In transaction'
      })
      await trx.rollback()
    } catch {
      await trx.rollback()
    }
    const tasks = await Task.query()
    expect(tasks).toHaveLength(0)
  })
})

describe('Date properties', () => {
  class Event extends Model {
    declare id: number
    declare day: Date | string | null
    declare at: Date | string | null

    static override properties: ModelProperties = {
      day: { type: 'date', nullable: true },
      at: { type: 'datetime', nullable: true }
    }
  }

  const app = createTestApp({ models: { Event } })

  beforeAll(async () => {
    await createTestDatabase(app)
    await app.setup()
  })

  afterAll(async () => {
    await destroyTestApp(app)
  })

  async function getStored(id: number, column: string) {
    const { value } = await app.adapter
      .knex('Event')
      .first(app.adapter.knex.raw('cast(?? as text) as value', [column]))
      .where('id', id)
    return value
  }

  it.each([
    ['a plain date', '2026-05-14', '2026-05-14'],
    ['a local date', new Date(2026, 4, 14), '2026-05-14'],
    ['a historical local date', new Date(1850, 6, 1), '1850-07-01']
  ])('stores %s as its plain date', async (_, day, expected) => {
    const { id } = await Event.query().insert({ day } as any)
    expect(await getStored(id, 'day')).toBe(expected)
  })

  it('returns dates as plain dates', async () => {
    const { id } = await Event.query().insert({ day: '2026-05-14' } as any)
    const event = await Event.query().findById(id)
    expect(event?.toJSON().day).toBe('2026-05-14')
  })

  it('stores datetimes as the exact instant', async () => {
    const at = '2026-05-14T09:30:00.000Z'
    const { id } = await Event.query().insert({ at } as any)
    const event = await Event.query().findById(id)
    expect(event?.toJSON().at).toEqual(new Date(at))
  })

  it('reads plain dates for datetimes as local midnight', async () => {
    const { id } = await Event.query().insert({ at: '2026-05-14' } as any)
    const event = await Event.query().findById(id)
    expect(event?.at).toEqual(new Date(2026, 4, 14))
  })
})
