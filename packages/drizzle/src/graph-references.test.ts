import { eq } from 'drizzle-orm'
import {
  integer,
  pgTable,
  primaryKey,
  serial,
  text
} from './test/tables.ts'
import { Application } from '@ditojs/app'
import { createApi, createHono } from '@ditojs/server'
import { createDrizzleAdapter, type DrizzleAdapter } from './adapter.ts'
import { defineModelController } from './controller.ts'
import { defineModel } from './model.ts'
import type { DrizzleDb } from './types.ts'
import {
  createTestClient,
  drizzle,
  insertRows,
  isPostgresTest,
  type TestClient
} from './test/database.ts'

const playlistsTable = pgTable('playlists', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  featuredTrackId: integer('featured_track_id')
})

const tracksTable = pgTable('tracks', {
  id: serial('id').primaryKey(),
  playlistId: integer('playlist_id')
    .notNull()
    .references(() => playlistsTable.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  order: integer('order'),
  nextTrackId: integer('next_track_id')
})

const strictPlaylistsTable = pgTable('strict_playlists', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  featuredTrackId: integer('featured_track_id').notNull()
})

const strictTracksTable = pgTable('strict_tracks', {
  id: serial('id').primaryKey(),
  playlistId: integer('playlist_id')
    .notNull()
    .references(() => strictPlaylistsTable.id, { onDelete: 'cascade' }),
  title: text('title').notNull()
})

const boardsTable = pgTable('boards', {
  id: serial('id').primaryKey(),
  name: text('name').notNull()
})

const itemsTable = pgTable('items', {
  id: serial('id').primaryKey(),
  boardId: integer('board_id').references(() => boardsTable.id, {
    onDelete: 'cascade'
  }),
  name: text('name').notNull(),
  dependencyId: integer('dependency_id').notNull()
})

const projectsTable = pgTable('projects', {
  id: serial('id').primaryKey(),
  name: text('name').notNull()
})

const tasksTable = pgTable('tasks', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .notNull()
    .references(() => projectsTable.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  assigneeId: integer('assignee_id')
    .notNull()
    .references(() => membersTable.id)
})

const membersTable = pgTable('members', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .notNull()
    .references(() => projectsTable.id, { onDelete: 'cascade' }),
  name: text('name').notNull()
})

const tagsTable = pgTable('tags', {
  id: serial('id').primaryKey(),
  name: text('name').notNull()
})

const projectTagsTable = pgTable(
  'project_tags',
  {
    projectId: integer('project_id')
      .notNull()
      .references(() => projectsTable.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tagsTable.id, { onDelete: 'cascade' })
  },
  table => [primaryKey({ columns: [table.projectId, table.tagId] })]
)

const ddl = `
CREATE TABLE playlists (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  featured_track_id INTEGER
);
CREATE TABLE tracks (
  id SERIAL PRIMARY KEY,
  playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  "order" INTEGER,
  next_track_id INTEGER REFERENCES tracks(id) ON DELETE SET NULL
);
ALTER TABLE playlists
  ADD CONSTRAINT playlists_featured_track_fk
  FOREIGN KEY (featured_track_id) REFERENCES tracks(id) ON DELETE SET NULL;

CREATE TABLE strict_playlists (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  featured_track_id INTEGER NOT NULL
);
CREATE TABLE strict_tracks (
  id SERIAL PRIMARY KEY,
  playlist_id INTEGER NOT NULL REFERENCES strict_playlists(id) ON DELETE CASCADE,
  title TEXT NOT NULL
);

CREATE TABLE boards (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE items (
  id SERIAL PRIMARY KEY,
  board_id INTEGER REFERENCES boards(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  dependency_id INTEGER NOT NULL REFERENCES items(id)
);

CREATE TABLE projects (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE members (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL
);
CREATE TABLE tasks (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  assignee_id INTEGER NOT NULL REFERENCES members(id)
);
CREATE TABLE tags (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE project_tags (
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, tag_id)
);
`

const schema = {
  playlistsTable,
  tracksTable,
  strictPlaylistsTable,
  strictTracksTable,
  boardsTable,
  itemsTable,
  projectsTable,
  tasksTable,
  membersTable,
  tagsTable,
  projectTagsTable
}

const playlistUpdateHooks: {
  id: number
  featuredTrackId?: number | null
}[] = []

const Playlist = defineModel({
  schema,
  table: 'playlistsTable',
  relations: r => ({
    featuredTrack: r.one.tracksTable({
      from: r.playlistsTable.featuredTrackId,
      to: r.tracksTable.id
    }),
    tracks: r.many.tracksTable({
      from: r.playlistsTable.id,
      to: r.tracksTable.playlistId
    })
  }),
  ownedRelations: ['tracks'],
  hooks: {
    'before:update'({ items }) {
      for (const item of items) {
        playlistUpdateHooks.push({
          id: item.id,
          featuredTrackId: item.featuredTrackId
        })
      }
    }
  }
})

const Track = defineModel({
  schema,
  table: 'tracksTable',
  relations: r => ({
    nextTrack: r.one.tracksTable({
      from: r.tracksTable.nextTrackId,
      to: r.tracksTable.id
    })
  })
})

const StrictPlaylist = defineModel({
  schema,
  table: 'strictPlaylistsTable',
  relations: r => ({
    featuredTrack: r.one.strictTracksTable({
      from: r.strictPlaylistsTable.featuredTrackId,
      to: r.strictTracksTable.id
    }),
    tracks: r.many.strictTracksTable({
      from: r.strictPlaylistsTable.id,
      to: r.strictTracksTable.playlistId
    })
  }),
  ownedRelations: ['tracks']
})

const StrictTrack = defineModel({
  schema,
  table: 'strictTracksTable'
})

// `items` is a non-owned plain has-many relation (`saveRelatedMany`), while
// `ownedItems` isn't needed separately because `Board` exercises both related
// and newly inserted items with NOT NULL self-references:
const Board = defineModel({
  schema,
  table: 'boardsTable',
  relations: r => ({
    items: r.many.itemsTable({
      from: r.boardsTable.id,
      to: r.itemsTable.boardId
    })
  })
})

const Item = defineModel({
  schema,
  table: 'itemsTable',
  relations: r => ({
    dependency: r.one.itemsTable({
      from: r.itemsTable.dependencyId,
      to: r.itemsTable.id
    })
  })
})

// `tasks` is declared BEFORE `members`, so depth-first relation order would
// fail on `tasks.assignee_id NOT NULL REFERENCES members(id)`:
const Project = defineModel({
  schema,
  table: 'projectsTable',
  relations: r => ({
    tasks: r.many.tasksTable({
      from: r.projectsTable.id,
      to: r.tasksTable.projectId
    }),
    members: r.many.membersTable({
      from: r.projectsTable.id,
      to: r.membersTable.projectId
    }),
    tags: r.many.tagsTable({
      from: r.projectsTable.id.through(r.projectTagsTable.projectId),
      to: r.tagsTable.id.through(r.projectTagsTable.tagId)
    })
  }),
  ownedRelations: ['tasks', 'members']
})

const Task = defineModel({
  schema,
  table: 'tasksTable',
  relations: r => ({
    assignee: r.one.membersTable({
      from: r.tasksTable.assigneeId,
      to: r.membersTable.id
    })
  })
})

const Member = defineModel({
  schema,
  table: 'membersTable'
})

const Tag = defineModel({
  schema,
  table: 'tagsTable'
})

describe('graph insert dependency sorting and #ref handling', () => {
  let client: TestClient
  let db: DrizzleDb
  let adapter: DrizzleAdapter
  let hono: ReturnType<typeof createHono>
  const statements: string[] = []

  const request = async (method: string, path: string, body?: unknown) => {
    const response = await hono.request(`/api/${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const text = await response.text()
    return {
      status: response.status,
      data: text ? JSON.parse(text) : null
    }
  }

  const collectWrites = async (run: () => Promise<unknown>) => {
    const start = statements.length
    await run()
    return statements
      .slice(start)
      .filter(statement => /^(insert|update|delete)\b/i.test(statement))
  }

  beforeAll(async () => {
    client = await createTestClient()
    await client.exec(ddl)
    adapter = createDrizzleAdapter({
      models: {
        Playlist,
        Track,
        StrictPlaylist,
        StrictTrack,
        Board,
        Item,
        Project,
        Task,
        Member,
        Tag
      },
      database: relations =>
        drizzle({
          client,
          relations,
          logger: { logQuery: query => statements.push(query) }
        })
    })
    const app = new Application({
      config: { log: false },
      adapters: { main: adapter }
    })
    await app.setup()
    db = adapter.db
    hono = createHono({ csrf: false })
    const actions = {
      'get': true,
      'post': true,
      'get :id': true,
      'patch :id': true
    } as const
    hono.route(
      '/api',
      createApi({
        controllers: [
          defineModelController({
            path: 'playlists',
            model: Playlist,
            authorize: true,
            graph: true,
            find: {
              with: {
                featuredTrack: true,
                tracks: {
                  orderBy: { order: 'asc', id: 'asc' },
                  with: { nextTrack: { properties: { id: true } } }
                }
              }
            },
            actions
          }),
          defineModelController({
            path: 'strict-playlists',
            model: StrictPlaylist,
            authorize: true,
            graph: true,
            find: { with: { tracks: true } },
            actions
          }),
          defineModelController({
            path: 'boards',
            model: Board,
            authorize: true,
            graph: { related: ['items'] },
            find: { with: { items: true } },
            actions
          }),
          defineModelController({
            path: 'projects',
            model: Project,
            authorize: true,
            graph: true,
            find: {
              with: {
                tasks: { with: { assignee: true } },
                members: true,
                tags: true
              }
            },
            actions
          })
        ]
      })
    )
  })

  afterEach(async () => {
    await client.exec(
      'TRUNCATE playlists, tracks, strict_playlists, strict_tracks, boards, items, projects, tasks, members, tags, project_tags RESTART IDENTITY CASCADE'
    )
  })

  afterAll(async () => {
    await client.close()
  })

  it('inserts a referenced track before the track that references it (drizzle-relate)', async () => {
    let response: Awaited<ReturnType<typeof request>>
    const writes = await collectWrites(async () => {
      response = await request('POST', 'playlists', {
        name: 'Mix',
        tracks: [
          { title: 'Intro', order: 0, nextTrack: { '#ref': 'outro' } },
          { '#id': 'outro', 'title': 'Outro', 'order': 1 }
        ]
      })
    })
    expect(response!.status).toBe(201)
    const [intro, outro] = response!.data.tracks
    expect(intro.title).toBe('Intro')
    expect(outro.title).toBe('Outro')
    expect(intro.nextTrackId).toBe(outro.id)
    expect(outro.nextTrackId).toBeNull()
    // Outro is inserted before Intro (so Outro gets the lower serial id) and
    // Intro receives nextTrackId in its INSERT without any follow-up UPDATE:
    expect(outro.id).toBeLessThan(intro.id)
    expect(writes.filter(statement => /^update\b/i.test(statement))).toEqual([])
  })

  it('resolves a NOT NULL #ref to a later item in the same list (including saveRelatedMany)', async () => {
    // Seed a base item that points to itself so the chain terminates:
    await client.exec(
      `INSERT INTO items (id, name, dependency_id) VALUES (1, 'Base', 1);`
    )
    if (isPostgresTest) {
      await client.exec(
        `SELECT setval(pg_get_serial_sequence('items', 'id'), 1, true);`
      )
    }
    const response = await request('POST', 'boards', {
      name: 'Sprint',
      items: [
        { name: 'Deploy', dependency: { '#ref': 'build' } },
        { '#id': 'build', 'name': 'Build', 'dependency': { id: 1 } }
      ]
    })
    expect(response.status).toBe(201)
    const rows: { id: number; name: string; dependencyId: number }[] = await db
      .select()
      .from(itemsTable)
      .where(eq(itemsTable.boardId, response.data.id))
    const byName = Object.fromEntries(rows.map(row => [row.name, row]))
    expect(byName.Build.dependencyId).toBe(1)
    expect(byName.Deploy.dependencyId).toBe(byName.Build.id)
    expect(byName.Build.id).toBeLessThan(byName.Deploy.id)
  })

  it('resolves a NOT NULL #ref across sibling branches and preserves through links', async () => {
    const [existingTag] = await insertRows(db, tagsTable, { name: 'Backend' })
    const response = await request('POST', 'projects', {
      name: 'Dito v9',
      // `tasks` is declared before `members`, and `assigneeId` is NOT NULL:
      tasks: [{ title: 'Graph sort', assignee: { '#ref': 'lead' } }],
      members: [{ '#id': 'lead', 'name': 'Ada' }],
      tags: [{ id: existingTag.id }]
    })
    expect(response.status).toBe(201)
    expect(response.data.members).toMatchObject([{ name: 'Ada' }])
    expect(response.data.tasks).toMatchObject([
      {
        title: 'Graph sort',
        assigneeId: response.data.members[0].id,
        assignee: { name: 'Ada' }
      }
    ])
    expect(response.data.tags).toMatchObject([{ id: existingTag.id }])
  })

  it('breaks a nullable parent-child cycle by deferring the nullable key', async () => {
    playlistUpdateHooks.length = 0
    let response: Awaited<ReturnType<typeof request>>
    const writes = await collectWrites(async () => {
      response = await request('POST', 'playlists', {
        name: 'Featured',
        featuredTrack: { '#ref': 'opener' },
        tracks: [{ '#id': 'opener', 'title': 'Opener', 'order': 0 }]
      })
    })
    expect(response!.status).toBe(201)
    const [opener] = response!.data.tracks
    expect(response!.data.featuredTrackId).toBe(opener.id)
    expect(response!.data.featuredTrack.id).toBe(opener.id)
    expect(
      writes.filter(statement => /^update\b/i.test(statement))
    ).toHaveLength(1)
    // Deferred key patches go through writeUpdate() so hooks run:
    expect(playlistUpdateHooks).toEqual([
      { id: response!.data.id, featuredTrackId: opener.id }
    ])
  })

  it('breaks a nullable sibling cycle by deferring one key', async () => {
    let response: Awaited<ReturnType<typeof request>>
    const writes = await collectWrites(async () => {
      response = await request('POST', 'playlists', {
        name: 'Loop',
        tracks: [
          {
            '#id': 'a',
            'title': 'A',
            'order': 0,
            'nextTrack': { '#ref': 'b' }
          },
          { '#id': 'b', 'title': 'B', 'order': 1, 'nextTrack': { '#ref': 'a' } }
        ]
      })
    })
    expect(response!.status).toBe(201)
    const [a, b] = response!.data.tracks
    expect(a.nextTrackId).toBe(b.id)
    expect(b.nextTrackId).toBe(a.id)
    expect(
      writes.filter(statement => /^update\b/i.test(statement))
    ).toHaveLength(1)
  })

  it('rejects unbreakable NOT NULL cycles with HTTP 400 and rolls back', async () => {
    // Sibling NOT NULL cycle:
    const siblingCycle = await request('POST', 'boards', {
      name: 'Deadlock',
      items: [
        { '#id': 'a', 'name': 'A', 'dependency': { '#ref': 'b' } },
        { '#id': 'b', 'name': 'B', 'dependency': { '#ref': 'a' } }
      ]
    })
    expect(siblingCycle.status).toBe(400)
    expect(siblingCycle.data.message).toBe(
      'The graph contains cyclic references.'
    )
    expect(await db.select().from(boardsTable)).toEqual([])
    expect(await db.select().from(itemsTable)).toEqual([])

    // Parent-child NOT NULL cycle:
    const parentCycle = await request('POST', 'strict-playlists', {
      name: 'Deadlock',
      featuredTrack: { '#ref': 'opener' },
      tracks: [{ '#id': 'opener', 'title': 'Opener' }]
    })
    expect(parentCycle.status).toBe(400)
    expect(parentCycle.data.message).toBe(
      'The graph contains cyclic references.'
    )
    expect(await db.select().from(strictPlaylistsTable)).toEqual([])
    expect(await db.select().from(strictTracksTable)).toEqual([])
  })

  it('handles PATCH adding forward-#ref rows alongside updates and deletes', async () => {
    const created = await request('POST', 'playlists', {
      name: 'Mix',
      tracks: [
        { title: 'Keep', order: 0 },
        { title: 'Drop', order: 1 }
      ]
    })
    const [keep] = created.data.tracks
    const patched = await request('PATCH', `playlists/${created.data.id}`, {
      tracks: [
        { id: keep.id, title: 'Kept', order: 0 },
        { title: 'Intro', order: 1, nextTrack: { '#ref': 'outro' } },
        { '#id': 'outro', 'title': 'Outro', 'order': 2 }
      ]
    })
    expect(patched.status).toBe(200)
    const [kept, intro, outro] = patched.data.tracks
    expect(kept.title).toBe('Kept')
    expect(intro.nextTrackId).toBe(outro.id)
    expect(outro.id).toBeLessThan(intro.id)
  })

  it('handles self-referencing #ref (nullable deferred, NOT NULL rejected)', async () => {
    const nullableSelf = await request('POST', 'playlists', {
      name: 'Self Loop',
      tracks: [
        {
          '#id': 'solo',
          'title': 'Solo',
          'order': 0,
          'nextTrack': { '#ref': 'solo' }
        }
      ]
    })
    expect(nullableSelf.status).toBe(201)
    const [solo] = nullableSelf.data.tracks
    expect(solo.nextTrackId).toBe(solo.id)

    const strictSelf = await request('POST', 'boards', {
      name: 'Strict Self',
      items: [
        { '#id': 'solo', 'name': 'Solo', 'dependency': { '#ref': 'solo' } }
      ]
    })
    expect(strictSelf.status).toBe(400)
    expect(strictSelf.data.message).toBe(
      'The graph contains cyclic references.'
    )
    expect(await db.select().from(boardsTable)).toEqual([])
  })

  it('rejects unknown #ref targets with HTTP 400 and rolls back', async () => {
    const response = await request('POST', 'playlists', {
      name: 'Broken',
      tracks: [{ title: 'Lost', nextTrack: { '#ref': 'missing' } }]
    })
    expect(response.status).toBe(400)
    expect(response.data.message).toBe(`Unknown graph reference: 'missing'.`)
    expect(await db.select().from(playlistsTable)).toEqual([])
    expect(await db.select().from(tracksTable)).toEqual([])
  })
})
