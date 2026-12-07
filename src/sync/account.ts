// Talking to /api/unlock: whether the server has a PIN, unlocking sync with the PIN, and PIN
// recovery by emailed code. Every call that succeeds leaves this device with a sync token.

import { localPinRecord, takeServerPin, type StoredPin } from '../lock/pin'
import { postJson, remoteConfigured, RemoteError, setToken } from './remote'

type PinRecord = Omit<StoredPin, 'updated_at'>

interface TokenResponse {
  token: string
  pin: { value: PinRecord; updated_at: string }
}

export interface ServerStatus {
  hasPin: boolean
  // Masked, e.g. "ro•••••@gmail.com". Null when PIN reset by email isn't set up.
  recoveryEmail: string | null
}

// Null when the server can't be reached (offline, or sync turned off).
export async function serverStatus(): Promise<ServerStatus | null> {
  if (!remoteConfigured || !navigator.onLine) return null
  try {
    return await postJson<ServerStatus>('/api/unlock', { op: 'status' })
  } catch (err) {
    console.error('Sync status failed', err)
    return null
  }
}

export type UnlockResult =
  | { kind: 'ok' }
  | { kind: 'wrong'; message: string }
  // Too many wrong tries on the server.
  | { kind: 'wait'; message: string }
  // Couldn't reach the server; the caller may fall back to the PIN on this device.
  | { kind: 'unreachable' }

// Checks the PIN on the server. If the server has no PIN yet, this device's becomes it.
export async function unlockOnServer(pin: string): Promise<UnlockResult> {
  if (!remoteConfigured || !navigator.onLine) return { kind: 'unreachable' }
  try {
    const record = await localPinRecord()
    const res = await postJson<TokenResponse>('/api/unlock', { op: 'unlock', pin, ...(record ? { record } : {}) })
    await takeServerPin(res.pin)
    await setToken(res.token)
    return { kind: 'ok' }
  } catch (err) {
    if (err instanceof RemoteError) {
      if (err.status === 401 || err.status === 400) return { kind: 'wrong', message: err.message }
      if (err.status === 429) return { kind: 'wait', message: err.message }
    }
    console.error('Unlock on server failed', err)
    return { kind: 'unreachable' }
  }
}

// ---- Recovery ----

export class RecoveryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'RecoveryError'
  }
}

let resetTicket: string | null = null

async function recoveryCall<T>(body: object): Promise<T> {
  try {
    return await postJson<T>('/api/unlock', body)
  } catch (err) {
    if (err instanceof RemoteError && err.status > 0 && err.status < 500) throw new RecoveryError(err.message)
    if (err instanceof RemoteError && err.status === 503) throw new RecoveryError(err.message)
    console.error('PIN recovery failed', err)
    throw new RecoveryError("Couldn't reach the server. Check your connection and try again.")
  }
}

export async function sendRecoveryCode(): Promise<void> {
  await recoveryCall({ op: 'recover-send' })
}

export async function verifyRecoveryCode(code: string): Promise<void> {
  const { resetToken } = await recoveryCall<{ resetToken: string }>({ op: 'recover-verify', code })
  resetTicket = resetToken
}

// After a confirmed code: stores the PIN this device just set as everyone's PIN.
export async function finishReset(): Promise<void> {
  const record = await localPinRecord()
  if (!resetTicket || !record) return
  const res = await recoveryCall<TokenResponse>({ op: 'reset', resetToken: resetTicket, record })
  resetTicket = null
  await takeServerPin(res.pin)
  await setToken(res.token)
}
