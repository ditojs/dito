import type { ObjectionAdapter } from '../../ObjectionAdapter.ts'

export async function deleteExpiredRecords(adapter: ObjectionAdapter) {
  await adapter.app.setup()
  await adapter.deleteExpiredRecords()
  return true
}
