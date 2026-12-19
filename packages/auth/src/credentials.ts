import type { AuthUser } from './users.ts'

// A passkey or the TOTP secret of a user.
export interface Credential {
  // The type of the id depends on the model that stores the credentials.
  id: number | string
  userId: string
  // A passkey's credential id, unique per source.
  key: string | null
  name: string | null
  data: any
  createdAt: Date | null
  lastUsedAt: Date | null
}

type CredentialUpdate = Pick<Credential, 'data'> & { lastUsedAt?: Date }

// The stored credentials of the users of one source. The package of an ORM
// implements it, outside of the request's transaction, so that TOTP failures
// stay counted when the request fails.
export interface Credentials {
  list(user: AuthUser, type: string): Promise<Credential[]>
  findFirst(user: AuthUser, type: string): Promise<Credential | null>
  findByKey(type: string, key: string): Promise<Credential | null>
  insert(
    user: AuthUser,
    type: string,
    values: Pick<Credential, 'data'> & Partial<Pick<Credential, 'key' | 'name'>>
  ): Promise<Credential>
  update(id: Credential['id'], values: CredentialUpdate): Promise<void>
  // Locks the credential until `callback` ends, so that parallel requests don't
  // accept the same code or miss a failure. Resolves to the callback's result.
  lockFirst<T>(
    user: AuthUser,
    type: string,
    callback: (
      credential: Credential | null,
      update: (values: CredentialUpdate) => Promise<void>
    ) => Promise<T>
  ): Promise<T>
  // Deletes the user's credentials of `type`, or only the one with `id`, and
  // resolves to their number. The `id` may come from a path, so that the
  // implementation validates it for the type of its model's id.
  delete(user: AuthUser, type: string, id?: string): Promise<number>
}
