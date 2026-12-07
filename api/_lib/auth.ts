// Who may sync: a device that proved it knows the PIN. The server checks the PIN against the
// salted PBKDF2 hash in `settings` (the same derivation as src/lock/pin.ts), limits wrong
// guesses in the database so the limit holds across function instances, and hands back a
// signed token. A token names the PIN version it was issued for, so changing the PIN signs
// every other device out of sync until the new PIN is entered there.

import { createHmac, timingSafeEqual } from 'node:crypto'
import { sql } from './db.js'
import { HttpError, isRecord } from './http.js'

const TOKEN_DAYS = 180
const RESET_MINUTES = 15
// Wrong PINs since the last right one: this many in 15 minutes, or in a day, locks unlocking.
const MAX_FAILS_15M = 5
const MAX_FAILS_DAY = 20

export interface PinRecord {
  salt: string
  hash: string
  iterations: number
}

export interface StoredPin {
  value: PinRecord
  updated_at: string
}

type TokenKind = 'sync' | 'reset'

interface TokenPayload {
  k: TokenKind
  exp: number
  // Sync tokens: the PIN's updated_at (ms) when issued.
  pv?: number
}

function secret(): string {
  const value = process.env.SYNC_SECRET
  if (!value || value.length < 32) throw new HttpError(503, 'Sync is not set up on the server.')
  return value
}

function b64url(data: Buffer | string): string {
  return Buffer.from(data).toString('base64url')
}

function sign(payload: TokenPayload): string {
  const body = b64url(JSON.stringify(payload))
  const mac = createHmac('sha256', secret()).update(body).digest('base64url')
  return `${body}.${mac}`
}

function read(token: string, kind: TokenKind): TokenPayload | null {
  const [body, mac] = token.split('.')
  if (!body || !mac) return null
  const expected = Buffer.from(createHmac('sha256', secret()).update(body).digest('base64url'))
  const given = Buffer.from(mac)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString()) as TokenPayload
    if (payload.k !== kind || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null
    return payload
  } catch {
    return null
  }
}

export function syncToken(pin: StoredPin): string {
  return sign({ k: 'sync', exp: Date.now() + TOKEN_DAYS * 86_400_000, pv: Date.parse(pin.updated_at) })
}

export function resetToken(): string {
  return sign({ k: 'reset', exp: Date.now() + RESET_MINUTES * 60_000 })
}

export function checkResetToken(token: unknown): void {
  if (typeof token !== 'string' || !read(token, 'reset')) {
    throw new HttpError(401, 'The reset has expired. Ask for a new code.')
  }
}

// Throws 401 unless the request carries a sync token for the current PIN.
export async function requireDevice(request: Request): Promise<void> {
  const header = request.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  const payload = token ? read(token, 'sync') : null
  if (!payload) throw new HttpError(401, 'Enter your PIN to sync.')
  const pin = await loadPin()
  if (!pin || Date.parse(pin.updated_at) !== payload.pv) {
    throw new HttpError(401, 'Your PIN changed. Enter the new PIN to sync.')
  }
}

export async function loadPin(): Promise<StoredPin | null> {
  const rows = await sql()`select value, to_json(updated_at) #>> '{}' as updated_at from settings where key = 'pin'`
  return (rows[0] as StoredPin | undefined) ?? null
}

export function requirePinRecord(value: unknown): PinRecord {
  if (
    !isRecord(value) ||
    typeof value.salt !== 'string' ||
    typeof value.hash !== 'string' ||
    typeof value.iterations !== 'number' ||
    value.salt.length > 64 ||
    value.hash.length > 128 ||
    !Number.isInteger(value.iterations) ||
    value.iterations < 100_000 ||
    value.iterations > 2_000_000
  ) {
    throw new HttpError(400, 'Invalid PIN record.')
  }
  return { salt: value.salt, hash: value.hash, iterations: value.iterations }
}

export async function pinMatches(pin: string, record: PinRecord): Promise<boolean> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
    'deriveBits',
  ])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(record.salt, 'base64'), iterations: record.iterations },
    key,
    256,
  )
  const derived = Buffer.from(bits)
  const stored = Buffer.from(record.hash, 'base64')
  return derived.length === stored.length && timingSafeEqual(derived, stored)
}

// Throws 429 while too many wrong PINs (or recovery codes) are on record.
export async function checkAttempts(): Promise<void> {
  const db = sql()
  await db`delete from pin_attempts where at < now() - interval '7 days'`
  const [row] = await db`
    select
      count(*) filter (where at > now() - interval '15 minutes')::int as recent,
      count(*)::int as day,
      extract(epoch from (min(at) filter (where at > now() - interval '15 minutes') + interval '15 minutes' - now()))::int as wait_recent,
      extract(epoch from (min(at) + interval '1 day' - now()))::int as wait_day
    from pin_attempts
    where not ok
      and at > now() - interval '1 day'
      and at > coalesce((select max(at) from pin_attempts where ok), '-infinity')`
  const { recent, day, wait_recent, wait_day } = row as Record<string, number>
  const wait = day >= MAX_FAILS_DAY ? wait_day : recent >= MAX_FAILS_15M ? wait_recent : 0
  if (wait > 0) {
    const minutes = Math.ceil(wait / 60)
    throw new HttpError(429, `Too many wrong tries. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`, {
      'retry-after': String(wait),
    })
  }
}

export async function recordAttempt(ok: boolean): Promise<void> {
  await sql()`insert into pin_attempts (ok) values (${ok})`
}
