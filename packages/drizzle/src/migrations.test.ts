import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { sql } from 'drizzle-orm'
import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import { migrate } from 'drizzle-orm/pglite/migrator'
import {
  boolean,
  index,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex
} from 'drizzle-orm/pg-core'
import { Application } from '@ditojs/app'
import { createUsers } from '@ditojs/auth'
import { createApi, createHono, defineController } from '@ditojs/server'
import { createDrizzleAdapter } from './adapter.ts'
import { defineModel } from './model.ts'
import { deleteRecord } from './save.ts'
import { assets } from './test/demo-schema.ts'
import { isPostgresTest } from './test/database.ts'
import { hashPassword } from '@ditojs/auth/internal'

const require = createRequire(import.meta.url)
const kitEntry = require.resolve('drizzle-kit')
const kitDir = path.dirname(kitEntry)
const kitBin = path.join(kitDir, 'bin.js')
const nodeModulesDir = path.dirname(kitDir)
const demoSchemaPath = path.resolve(import.meta.dirname, 'test/demo-schema.ts')

const usersTable = pgTable('users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  roles: jsonb('roles').$type<string[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  hash: text('hash'),
  lastLogin: timestamp('last_login', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true })
})

const sessionsTable = pgTable('sessions', {
  id: text('id').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true })
})

const credentialsTable = pgTable(
  'credentials',
  {
    id: serial('id').primaryKey(),
    type: text('type').notNull(),
    userModel: text('user_model').notNull(),
    userId: text('user_id').notNull(),
    key: text('key'),
    name: text('name'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true })
  },
  t => [
    uniqueIndex('credentials_user_model_key').on(t.userModel, t.key),
    index('credentials_user_model_user_id').on(t.userModel, t.userId)
  ]
)

const authSchemaSource = `
import {
  boolean,
  index,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex
} from 'drizzle-orm/pg-core'

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  roles: jsonb('roles').$type<string[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  hash: text('hash'),
  lastLogin: timestamp('last_login', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true })
})

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  value: jsonb('value').$type<Record<string, unknown>>().notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true })
})

export const credentials = pgTable(
  'credentials',
  {
    id: serial('id').primaryKey(),
    type: text('type').notNull(),
    userModel: text('user_model').notNull(),
    userId: text('user_id').notNull(),
    key: text('key'),
    name: text('name'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true })
  },
  t => [
    uniqueIndex('credentials_user_model_key').on(t.userModel, t.key),
    index('credentials_user_model_user_id').on(t.userModel, t.userId)
  ]
)
`

function runGenerate(args: string[]) {
  return execFileSync(process.execPath, [kitBin, 'generate', ...args], {
    encoding: 'utf8',
    env: { ...process.env, NODE_PATH: nodeModulesDir }
  })
}

// The migrations are those of Postgres:
describe.runIf(isPostgresTest)(
  'drizzle-kit migrations and programmatic migrate()',
  () => {
    let workDir: string
    let configPath: string
    let authSchemaPath: string
    let migrationsFolder: string
    let client: PGlite

    beforeAll(async () => {
      workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'dito-drizzle-mig-'))
      authSchemaPath = path.join(workDir, 'auth-schema.ts')
      migrationsFolder = path.join(workDir, 'migrations')
      configPath = path.join(workDir, 'drizzle.config.ts')

      await fs.writeFile(authSchemaPath, authSchemaSource)
      const schemaPaths = [
        JSON.stringify(demoSchemaPath),
        JSON.stringify(authSchemaPath)
      ].join(', ')
      await fs.writeFile(
        configPath,
        `
import { defineConfig } from ${JSON.stringify(kitEntry)}

export default defineConfig({
  dialect: 'postgresql',
  schema: [${schemaPaths}],
  out: ${JSON.stringify(migrationsFolder)}
})
`
      )

      runGenerate(['--config', configPath, '--name', 'initial'])
      client = await PGlite.create()
    })

    afterAll(async () => {
      await client.close()
      await fs.rm(workDir, { recursive: true, force: true })
    })

    it('generates and applies migrations for demo, assets, and auth tables', async () => {
      const entries = await fs.readdir(migrationsFolder)
      expect(entries.length).toBe(1)
      expect(entries[0]).toMatch(/_initial$/)

      const generatedSql = await fs.readFile(
        path.join(migrationsFolder, entries[0], 'migration.sql'),
        'utf8'
      )
      expect(generatedSql).toContain(
        '"documents" jsonb DEFAULT \'[]\' NOT NULL'
      )
      expect(generatedSql).toContain('"roles" jsonb DEFAULT \'[]\' NOT NULL')
      expect(generatedSql).toContain('timestamp with time zone')
      expect(generatedSql).toContain(
        'CREATE UNIQUE INDEX "book_genre_pair" ON "book_genres"'
      )
      expect(generatedSql).toContain(
        'CREATE UNIQUE INDEX "credentials_user_model_key" ON "credentials"'
      )
      expect(generatedSql).toContain(
        'CREATE INDEX "credentials_user_model_user_id" ON "credentials"'
      )
      expect(generatedSql).toContain('ON DELETE CASCADE')

      const db = drizzle({ client })
      await migrate(db, { migrationsFolder })
      // Re-running migrate() on an up-to-date database is a no-op:
      await migrate(db, { migrationsFolder })

      const tables = await db.execute(
        sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
      )
      expect(tables.rows.map(row => row.tablename)).toStrictEqual([
        'addresses',
        'assets',
        'blurbs',
        'book_genres',
        'books',
        'credentials',
        'customers',
        'editions',
        'genres',
        'imprints',
        'order_items',
        'orders',
        'print_runs',
        'printings',
        'proofs',
        'sessions',
        'users'
      ])

      const indexes = await db.execute(
        sql`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' ORDER BY indexname`
      )
      const indexNames = indexes.rows.map(row => row.indexname)
      expect(indexNames).toContain('book_genre_pair')
      expect(indexNames).toContain('credentials_user_model_key')
      expect(indexNames).toContain('credentials_user_model_user_id')

      const applied = await db.execute(
        sql`SELECT name FROM drizzle.__drizzle_migrations`
      )
      expect(applied.rows.length).toBe(1)
    })

    it('works with @ditojs/auth and assets on the migrated tables', async () => {
      const authSchema = { usersTable, sessionsTable, credentialsTable, assets }
      const AdminUser = defineModel({
        schema: authSchema,
        table: 'usersTable',
        timestamps: true,
        properties: {
          hash: { hidden: true }
        }
      })
      const Session = defineModel({
        schema: authSchema,
        table: 'sessionsTable'
      })
      const Credential = defineModel({
        schema: authSchema,
        table: 'credentialsTable'
      })
      const Asset = defineModel({ schema: authSchema, table: 'assets' })

      const adapter = createDrizzleAdapter({
        models: { AdminUser, Session, Credential, Asset },
        database: relations => drizzle({ client, relations }),
        assets: { model: Asset }
      })
      const app = new Application({
        config: {
          log: false,
          app: { keys: ['test-migration-key'] }
        },
        adapters: { main: adapter }
      })
      await app.setup()

      const users = createUsers(AdminUser, {
        find: {
          where: { active: true },
          properties: {
            id: true,
            username: true,
            displayName: true,
            roles: true
          }
        },
        secrets: ['session-secret-0123456789abcdef'],
        session: {
          model: Session,
          cookieName: 'mig.sess',
          expiresAfter: '1h',
          secure: false
        },
        credentials: { model: Credential },
        name: 'Dito Migration Test'
      })

      const usersController = defineController({
        path: 'users',
        mixins: [users.defineActions()]
      })

      const hono = createHono({ csrf: false })
      hono.route(
        '/api',
        createApi({
          adapter,
          users,
          controllers: [usersController]
        })
      )

      const [alice] = await adapter.db
        .insert(usersTable)
        .values({
          username: 'alice',
          displayName: 'Alice',
          hash: await hashPassword('s3cret-password')
        })
        .returning()
      expect(alice.roles).toStrictEqual([])

      const loginRes = await hono.fetch(
        new Request('http://localhost/api/users/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            username: 'alice',
            password: 's3cret-password'
          })
        })
      )
      expect(loginRes.status).toBe(200)
      const cookie = loginRes.headers.get('set-cookie')?.split(';')[0]
      expect(cookie).toBeTruthy()

      const selfRes = await hono.fetch(
        new Request('http://localhost/api/users/self', {
          headers: { Cookie: cookie! }
        })
      )
      expect(selfRes.status).toBe(200)
      const selfBody = (await selfRes.json()) as {
        username: string
        roles: string[]
      }
      expect(selfBody.username).toBe('alice')
      expect(selfBody.roles).toStrictEqual([])
      expect('hash' in selfBody).toBe(false)

      // Credentials uniqueIndex on (user_model, key) and delete cascade:
      const credentials = adapter.createCredentials(AdminUser, Credential)
      await credentials.insert(alice, 'webauthn', {
        key: 'cred-1',
        name: 'Key 1',
        data: { counter: 0 }
      })
      await expect(
        credentials.insert(alice, 'webauthn', {
          key: 'cred-1',
          name: 'Duplicate',
          data: { counter: 0 }
        })
      ).rejects.toThrow()

      await deleteRecord(adapter, adapter.db, AdminUser, alice.id)
      expect(await credentials.list(alice, 'webauthn')).toStrictEqual([])

      // Migrated assets table tracks jsonb file and counts:
      const file: any = {
        key: 'mig-file.pdf',
        name: 'mig-file.pdf',
        type: 'application/pdf',
        size: 42
      }
      await adapter.assets!.createAssets(adapter.db, 'documents', [file])
      await adapter.assets!.incrementCounts(adapter.db, [file])
      expect(await adapter.assets!.getCount(adapter.db, 'mig-file.pdf')).toBe(1)
      await adapter.assets!.decrementCounts(adapter.db, ['mig-file.pdf'])
      expect(await adapter.assets!.getCount(adapter.db, 'mig-file.pdf')).toBe(0)
    })

    it('generates and applies incremental migrations and skips no-ops', async () => {
      await fs.appendFile(
        authSchemaPath,
        `
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    action: text('action').notNull(),
    meta: jsonb('meta').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow()
  },
  t => [index('audit_logs_action_idx').on(t.action)]
)
`
      )

      runGenerate(['--config', configPath, '--name', 'add_audit_logs'])
      const db = drizzle({ client })
      await migrate(db, { migrationsFolder })

      const applied = await db.execute(
        sql`SELECT name FROM drizzle.__drizzle_migrations ORDER BY id`
      )
      expect(applied.rows.length).toBe(2)
      expect(applied.rows[1].name).toMatch(/_add_audit_logs$/)

      const inserted = await db.execute(
        sql`INSERT INTO "audit_logs" ("action") VALUES ('login') RETURNING "action", "meta"`
      )
      expect(inserted.rows[0]).toStrictEqual({ action: 'login', meta: {} })

      const noOpOutput = runGenerate(['--config', configPath])
      expect(noOpOutput).toContain('No schema changes')
      expect((await fs.readdir(migrationsFolder)).length).toBe(2)
    })
  }
)
