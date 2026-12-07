// POST /api/unlock: the only endpoint a device can use without a sync token.
//
//   { op: 'status' }                 -> { hasPin, recoveryEmail }   (email masked)
//   { op: 'unlock', pin, record? }   -> { token, pin }   Checks the PIN. If the server has no
//                                       PIN yet, `record` (this device's hash) becomes it.
//   { op: 'recover-send' }           -> { sent: true }   Emails a one-time code.
//   { op: 'recover-verify', code }   -> { resetToken }   Valid for 15 minutes.
//   { op: 'reset', resetToken, record } -> { token, pin }  Replaces the PIN everywhere.

import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import {
  checkAttempts,
  checkResetToken,
  loadPin,
  pinMatches,
  recordAttempt,
  requirePinRecord,
  resetToken,
  syncToken,
  type StoredPin,
} from './_lib/auth.js'
import { sql } from './_lib/db.js'
import { HttpError, RateLimiter, isRecord, postHandler } from './_lib/http.js'

const limiter = new RateLimiter(20, 60_000)
const PIN_PATTERN = /^\d{4,6}$/
const CODE_MINUTES = 15
const CODE_TRIES = 5

export const POST = postHandler(limiter, async (body) => {
  if (!isRecord(body)) throw new HttpError(400, 'Expected an object.')
  switch (body.op) {
    case 'status':
      return status()
    case 'unlock':
      return unlock(body.pin, body.record)
    case 'recover-send':
      return recoverSend()
    case 'recover-verify':
      return recoverVerify(body.code)
    case 'reset':
      return reset(body.resetToken, body.record)
    default:
      throw new HttpError(400, 'Unknown op.')
  }
})

async function status() {
  const email = recoveryEmail()
  return { hasPin: (await loadPin()) !== null, recoveryEmail: email ? mask(email) : null }
}

async function unlock(pin: unknown, record: unknown) {
  if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) throw new HttpError(400, 'Enter a 4 to 6 digit PIN.')
  await checkAttempts()

  let stored = await loadPin()
  if (!stored) {
    // First device to sync: its PIN becomes everyone's. It must prove the hash is for this PIN.
    if (record === undefined) throw new HttpError(404, 'No PIN is set yet.')
    const value = requirePinRecord(record)
    if (!(await pinMatches(pin, value))) throw new HttpError(400, "That PIN doesn't match this device.")
    const now = new Date().toISOString()
    await sql()`
      insert into settings (key, value, updated_at) values ('pin', ${JSON.stringify(value)}::jsonb, ${now})
      on conflict (key) do nothing`
    stored = await loadPin()
    if (!stored) throw new HttpError(500, 'Could not save the PIN.')
  }

  const ok = await pinMatches(pin, stored.value)
  await recordAttempt(ok)
  if (!ok) throw new HttpError(401, "That PIN isn't right.")
  return { token: syncToken(stored), pin: stored }
}

// ---- Recovery by emailed code ----

interface RecoveryState {
  hash: string
  exp: number
  tries: number
}

function recoveryEmail(): string | null {
  return process.env.RECOVERY_EMAIL?.trim() || null
}

function mask(email: string): string {
  const [name, domain] = email.split('@')
  return `${name.slice(0, 2)}${'•'.repeat(Math.max(name.length - 2, 3))}@${domain}`
}

function codeHash(code: string): string {
  const key = process.env.SYNC_SECRET
  if (!key) throw new HttpError(503, 'Sync is not set up on the server.')
  return createHmac('sha256', key).update(`recovery:${code}`).digest('base64url')
}

async function saveRecovery(state: RecoveryState | null) {
  if (state === null) {
    await sql()`delete from settings where key = 'recovery'`
    return
  }
  // A fresh updated_at each time, so the last-write-wins trigger always accepts it.
  await sql()`
    insert into settings (key, value, updated_at) values ('recovery', ${JSON.stringify(state)}::jsonb, clock_timestamp())
    on conflict (key) do update set value = excluded.value, updated_at = clock_timestamp()`
}

async function recoverSend() {
  const to = recoveryEmail()
  const apiKey = process.env.RESEND_API_KEY
  if (!to || !apiKey) throw new HttpError(503, "PIN reset by email isn't set up on the server yet.")
  await checkAttempts()

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  await saveRecovery({ hash: codeHash(code), exp: Date.now() + CODE_MINUTES * 60_000, tries: 0 })

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.RECOVERY_FROM || 'CICO <onboarding@resend.dev>',
      to: [to],
      subject: `Your CICO code: ${code}`,
      text: `Your code to reset your CICO PIN is ${code}.\n\nIt works for ${CODE_MINUTES} minutes. If you didn't ask for it, ignore this email; your PIN stays the same.`,
    }),
  })
  if (!res.ok) {
    console.error('Resend failed', res.status, (await res.text().catch(() => '')).slice(0, 300))
    throw new HttpError(502, "Couldn't send the email. Try again in a moment.")
  }
  return { sent: true }
}

async function recoverVerify(code: unknown) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
    throw new HttpError(400, 'Enter the 6-digit code from the email.')
  }
  await checkAttempts()
  const [row] = await sql()`select value from settings where key = 'recovery'`
  const state = row?.value as RecoveryState | undefined
  const wrong = "That code isn't right or has expired. Check the latest email, or send a new code."
  if (!state || state.exp < Date.now() || state.tries >= CODE_TRIES) throw new HttpError(400, wrong)

  const given = Buffer.from(codeHash(code))
  const expected = Buffer.from(state.hash)
  const ok = given.length === expected.length && timingSafeEqual(given, expected)
  await recordAttempt(ok)
  if (!ok) {
    await saveRecovery({ ...state, tries: state.tries + 1 })
    throw new HttpError(400, wrong)
  }
  await saveRecovery(null)
  return { resetToken: resetToken() }
}

async function reset(token: unknown, record: unknown) {
  checkResetToken(token)
  const value = requirePinRecord(record)
  // The server's clock decides, so a device with a slow clock still replaces the old PIN.
  await sql()`
    insert into settings (key, value, updated_at) values ('pin', ${JSON.stringify(value)}::jsonb, clock_timestamp())
    on conflict (key) do update set value = excluded.value, updated_at = clock_timestamp()`
  const stored = (await loadPin()) as StoredPin
  return { token: syncToken(stored), pin: stored }
}
