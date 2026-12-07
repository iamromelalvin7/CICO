// Neon over HTTP. DATABASE_URL is server-only; the browser never sees it.

import { neon, type NeonQueryFunction } from '@neondatabase/serverless'
import { HttpError } from './http.js'

let client: NeonQueryFunction<false, false> | null = null

export function sql(): NeonQueryFunction<false, false> {
  if (client) return client
  const url = process.env.DATABASE_URL
  if (!url) throw new HttpError(503, 'Sync is not set up on the server.')
  client = neon(url)
  return client
}

export type TableName = 'categories' | 'transactions'

export function requireTable(value: unknown): TableName {
  if (value === 'categories' || value === 'transactions') return value
  throw new HttpError(400, 'Unknown table.')
}
