// Client for the sync server (api/sync.ts, backed by Neon). The browser never holds database
// credentials: each request carries the device's sync token, which /api/unlock issues once
// the PIN is entered (see sync/account.ts).

import type { Category, Transaction } from '../db'
import { db } from '../db'

// On unless a build turns it off (VITE_SYNC=off), e.g. a local-only copy.
export const remoteConfigured = import.meta.env.VITE_SYNC !== 'off'

const TOKEN_KEY = 'sync:token'

export type TableName = 'categories' | 'transactions'

// Server rows: the local shape without `synced`, plus the server's own write time.
export type RemoteRow<T> = Omit<T, 'synced'> & { server_updated_at: string }
export type RemoteCategory = RemoteRow<Category>
export type RemoteTransaction = RemoteRow<Transaction>

export class RemoteError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'RemoteError'
    this.status = status
  }
}

// ---- Device token ----

let token: string | null | undefined

export async function getToken(): Promise<string | null> {
  if (token === undefined) {
    const value = (await db.meta.get(TOKEN_KEY))?.value
    token = typeof value === 'string' ? value : null
  }
  return token
}

export async function hasToken(): Promise<boolean> {
  return (await getToken()) !== null
}

export async function setToken(value: string | null): Promise<void> {
  token = value
  if (value === null) await db.meta.delete(TOKEN_KEY)
  else await db.meta.put({ key: TOKEN_KEY, value })
}

// Fires when the server stops accepting this device's token (PIN changed elsewhere, or expired).
const signedOutListeners = new Set<() => void>()

export function onSignedOut(listener: () => void): () => void {
  signedOutListeners.add(listener)
  return () => signedOutListeners.delete(listener)
}

// ---- Requests ----

const TIMEOUT_MS = 20_000

export async function postJson<T>(path: string, body: object, auth: string | null = null): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
    },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new RemoteError(res.status, data.error ?? `Request failed (${res.status}).`)
  return data
}

async function request<T>(body: object): Promise<T> {
  if (!remoteConfigured) throw new RemoteError(0, 'Sync is turned off in this build.')
  const current = await getToken()
  if (!current) throw new RemoteError(401, 'Enter your PIN to sync.')
  try {
    return await postJson<T>('/api/sync', body, current)
  } catch (err) {
    if (err instanceof RemoteError && err.status === 401) {
      await setToken(null)
      signedOutListeners.forEach((l) => l())
    }
    throw err
  }
}

// Insert or update by id. The server keeps whichever version has the newer updated_at and
// skips the rest; returns the ids it accepted.
export async function upsertRows(table: TableName, rows: Array<{ id: string }>): Promise<Set<string>> {
  if (rows.length === 0) return new Set()
  const { accepted } = await request<{ accepted: string[] }>({ op: 'push', table, rows })
  return new Set(accepted)
}

export async function fetchRowsById<T>(table: TableName, ids: string[]): Promise<RemoteRow<T>[]> {
  if (ids.length === 0) return []
  const { rows } = await request<{ rows: RemoteRow<T>[] }>({ op: 'byIds', table, ids })
  return rows
}

export interface Cursor {
  // The server's timestamp exactly as it returned it (microsecond precision).
  ts: string
  id: string
}

// One page of changed rows, oldest first, ordered by (server_updated_at, id) so paging is
// stable even when many rows share a timestamp. Give `since` (inclusive) for the first page
// and `after` (the last row seen) for the pages that follow.
export async function fetchChangedRows<T>(
  table: TableName,
  from: { since: string } | { after: Cursor } | null,
  limit: number,
): Promise<RemoteRow<T>[]> {
  const { rows } = await request<{ rows: RemoteRow<T>[] }>({ op: 'changed', table, limit, ...(from ?? {}) })
  return rows
}

// ---- The shared PIN ----

export interface RemoteSetting<T> {
  value: T
  updated_at: string
}

export async function fetchPin<T>(): Promise<RemoteSetting<T> | null> {
  const { pin } = await request<{ pin: RemoteSetting<T> | null }>({ op: 'getPin' })
  return pin
}

// `replace` overwrites a stored PIN with an older updated_at (last write wins, enforced by the
// server); otherwise the write is skipped if a PIN already exists. When this device's PIN is
// the stored one afterwards, the server issues a token for it.
export async function putPin(setting: RemoteSetting<unknown>, { replace }: { replace: boolean }): Promise<void> {
  const result = await request<{ token?: string }>({ op: 'putPin', setting, replace })
  if (result.token) await setToken(result.token)
}
