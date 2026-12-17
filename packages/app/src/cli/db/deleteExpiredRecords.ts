import type { Application } from '../../app/Application.ts'

export async function deleteExpiredRecords(app: Application) {
  await app.setup()
  await app.deleteExpiredRecords()
  return true
}
