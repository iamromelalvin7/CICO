// POST /api/apex: CICO's chat reaching Apex, the owner's life OS (its own Cloudflare Worker).
// Needs this device's sync token, then forwards with LINK_SECRET, which only the two servers hold.
//
//   { op: 'today' }                         -> Apex's snapshot (open tasks, today's plan, profile)
//   { op: 'act', name: 'add_task', args }   -> { ok, label, open_tasks }

import { requireDevice } from './_lib/auth.js'
import { HttpError, RateLimiter, isRecord, postHandler } from './_lib/http.js'

const limiter = new RateLimiter(30, 60_000)
const ACTIONS = new Set(['add_task'])

export const POST = postHandler(limiter, async (body, request) => {
  if (!isRecord(body)) throw new HttpError(400, 'Expected an object.')
  await requireDevice(request)
  const url = process.env.APEX_LINK_URL?.trim()
  const secret = process.env.LINK_SECRET?.trim()
  if (!url || !secret) throw new HttpError(503, 'Apex is not connected yet.')

  let forward: object
  if (body.op === 'today') forward = { op: 'today' }
  else if (body.op === 'act' && typeof body.name === 'string' && ACTIONS.has(body.name) && isRecord(body.args)) {
    forward = { op: 'act', name: body.name, args: body.args, source: 'CICO' }
  } else throw new HttpError(400, 'Unknown request.')

  const res = await fetch(`${url}/v1/link/apex`, {
    method: 'POST',
    signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${secret}` },
    body: JSON.stringify(forward),
  }).catch(() => null)
  if (!res) throw new HttpError(502, 'Could not reach Apex.')
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) throw new HttpError(res.status === 401 ? 502 : res.status, typeof data.error === 'string' ? data.error : 'Apex refused the request.')
  return data
})
