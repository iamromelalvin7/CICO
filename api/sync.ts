// POST /api/sync: the device's only way into the database. Needs a sync token from
// /api/unlock in the Authorization header.
//
//   { op: 'push', table, rows }            -> { accepted: id[] }  Last write wins (neon/schema.sql).
//   { op: 'byIds', table, ids }            -> { rows }
//   { op: 'changed', table, since?|after?, limit } -> { rows }  Oldest first.
//   { op: 'getPin' }                       -> { pin: { value, updated_at } | null }
//   { op: 'putPin', setting, replace }     -> { token? }  A new token when this PIN is now the stored one.
//
// Rows are returned through row_to_json so timestamps keep Postgres's microseconds: the pull
// cursor must match server_updated_at exactly.

import { loadPin, requireDevice, requirePinRecord, syncToken } from './_lib/auth.js'
import { requireTable, sql, type TableName } from './_lib/db.js'
import { HttpError, RateLimiter, isRecord, postHandler } from './_lib/http.js'

const limiter = new RateLimiter(240, 60_000)
const MAX_ROWS = 500
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const POST = postHandler(
  limiter,
  async (body, request) => {
    if (!isRecord(body)) throw new HttpError(400, 'Expected an object.')
    await requireDevice(request)
    switch (body.op) {
      case 'push':
        return push(requireTable(body.table), body.rows)
      case 'byIds':
        return byIds(requireTable(body.table), body.ids)
      case 'changed':
        return changed(requireTable(body.table), body)
      case 'getPin':
        return { pin: await loadPin() }
      case 'putPin':
        return putPin(body.setting, body.replace === true)
      default:
        throw new HttpError(400, 'Unknown op.')
    }
  },
  { maxBytes: 1024 * 1024 },
)

function requireIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > MAX_ROWS) throw new HttpError(400, 'Too many ids.')
  for (const id of value) if (typeof id !== 'string' || !UUID.test(id)) throw new HttpError(400, 'Invalid id.')
  return value as string[]
}

// Column lists are fixed here, never taken from the request.
const UPSERT: Record<TableName, string> = {
  categories: `
    insert into categories (id, name, color_or_icon, is_default, created_at, updated_at, deleted_at)
    select id, name, color_or_icon, is_default, created_at, updated_at, deleted_at
    from jsonb_populate_recordset(null::categories, $1::jsonb)
    on conflict (id) do update set
      name = excluded.name, color_or_icon = excluded.color_or_icon, is_default = excluded.is_default,
      created_at = excluded.created_at, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
    returning id`,
  transactions: `
    insert into transactions (id, amount, direction, category_id, description, occurred_at, created_at, updated_at, deleted_at)
    select id, amount, direction, category_id, description, occurred_at, created_at, updated_at, deleted_at
    from jsonb_populate_recordset(null::transactions, $1::jsonb)
    on conflict (id) do update set
      amount = excluded.amount, direction = excluded.direction, category_id = excluded.category_id,
      description = excluded.description, occurred_at = excluded.occurred_at,
      created_at = excluded.created_at, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at
    returning id`,
}

async function push(table: TableName, rows: unknown) {
  if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new HttpError(400, 'Too many rows.')
  if (rows.length === 0) return { accepted: [] }
  for (const row of rows) {
    if (!isRecord(row) || typeof row.id !== 'string' || !UUID.test(row.id)) throw new HttpError(400, 'Invalid row.')
  }
  const result = await sql().query(UPSERT[table], [JSON.stringify(rows)])
  return { accepted: result.map((r) => r.id as string) }
}

async function byIds(table: TableName, value: unknown) {
  const ids = requireIds(value)
  if (ids.length === 0) return { rows: [] }
  const rows = await sql().query(`select row_to_json(t) as r from ${table} t where id = any($1::uuid[])`, [ids])
  return { rows: rows.map((x) => x.r) }
}

async function changed(table: TableName, body: Record<string, unknown>) {
  const limit = Number(body.limit)
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ROWS) throw new HttpError(400, 'Invalid limit.')

  let where = 'true'
  const params: unknown[] = []
  if (typeof body.since === 'string') {
    if (Number.isNaN(Date.parse(body.since))) throw new HttpError(400, 'Invalid since.')
    params.push(body.since)
    where = 'server_updated_at >= $1::timestamptz'
  } else if (isRecord(body.after)) {
    const { ts, id } = body.after
    if (typeof ts !== 'string' || typeof id !== 'string' || !UUID.test(id)) throw new HttpError(400, 'Invalid cursor.')
    params.push(ts, id)
    // Same order as the ORDER BY, so paging never skips or repeats a row.
    where = '(server_updated_at, id) > ($1::timestamptz, $2::uuid)'
  }
  params.push(limit)
  const rows = await sql().query(
    `select row_to_json(t) as r from ${table} t where ${where} order by server_updated_at, id limit $${params.length}`,
    params,
  )
  return { rows: rows.map((x) => x.r) }
}

async function putPin(setting: unknown, replace: boolean) {
  if (!isRecord(setting) || typeof setting.updated_at !== 'string' || Number.isNaN(Date.parse(setting.updated_at))) {
    throw new HttpError(400, 'Invalid setting.')
  }
  const value = requirePinRecord(setting.value)
  const json = JSON.stringify(value)
  if (replace) {
    // The last-write-wins trigger skips this if the stored PIN is newer.
    await sql()`
      insert into settings (key, value, updated_at) values ('pin', ${json}::jsonb, ${setting.updated_at})
      on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at`
  } else {
    await sql()`
      insert into settings (key, value, updated_at) values ('pin', ${json}::jsonb, ${setting.updated_at})
      on conflict (key) do nothing`
  }
  const stored = await loadPin()
  // Only hand out a token for the PIN this device actually has.
  return stored && stored.value.hash === value.hash ? { token: syncToken(stored) } : {}
}
