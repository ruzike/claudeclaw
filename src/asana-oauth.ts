import crypto from 'node:crypto'
import {
  ASANA_CLIENT_ID,
  ASANA_CLIENT_SECRET,
  ASANA_REDIRECT_URI,
} from './config.js'
import {
  getAsanaToken,
  saveAsanaToken,
  updateAsanaAccessToken,
} from './db.js'
import { logger } from './logger.js'

const AUTH_URL  = 'https://app.asana.com/-/oauth_authorize'
const TOKEN_URL = 'https://app.asana.com/-/oauth_token'
const EXPIRY_BUFFER_MS = 59_000  // refresh when less than 59 s remain

export function buildAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id:     ASANA_CLIENT_ID,
    redirect_uri:  ASANA_REDIRECT_URI,
    response_type: 'code',
    state,
    scope:         'default',
  })
  return `${AUTH_URL}?${params.toString()}`
}

interface TokenResponse {
  access_token:  string
  refresh_token: string
  expires_in:    number
  data: { gid: string }
}

export async function exchangeCode(code: string): Promise<void> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type:    'authorization_code',
      client_id:     ASANA_CLIENT_ID,
      client_secret: ASANA_CLIENT_SECRET,
      redirect_uri:  ASANA_REDIRECT_URI,
      code,
    }).toString(),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Asana token exchange failed: ${res.status} ${body}`)
  }

  const data = (await res.json()) as Partial<TokenResponse>
  if (!data.access_token || !data.refresh_token || typeof data.expires_in !== 'number' || !data.data?.gid) {
    throw new Error(`Asana token response malformed: ${JSON.stringify(data)}`)
  }
  const expiresAt = Date.now() + data.expires_in * 1000
  saveAsanaToken(data.access_token, data.refresh_token, expiresAt, data.data.gid)
  logger.info({ userGid: data.data.gid }, 'asana token saved')
}

async function doRefresh(refreshToken: string): Promise<string> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type:    'refresh_token',
      client_id:     ASANA_CLIENT_ID,
      client_secret: ASANA_CLIENT_SECRET,
      refresh_token: refreshToken,
    }).toString(),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Asana token refresh failed: ${res.status} ${body}`)
  }

  const data = (await res.json()) as Partial<TokenResponse>
  if (!data.access_token || typeof data.expires_in !== 'number') {
    throw new Error(`Asana refresh response malformed: ${JSON.stringify(data)}`)
  }
  const expiresAt = Date.now() + (data as TokenResponse).expires_in * 1000
  // If Asana rotated the refresh token, persist the new one
  if ((data as TokenResponse).refresh_token && (data as TokenResponse).refresh_token !== refreshToken) {
    // We don't have user_gid on refresh grants — fetch it from existing row
    const existing = getAsanaToken()
    saveAsanaToken(
      (data as TokenResponse).access_token,
      (data as TokenResponse).refresh_token,
      expiresAt,
      existing?.user_gid ?? ''
    )
  } else {
    updateAsanaAccessToken((data as TokenResponse).access_token, expiresAt)
  }
  logger.debug('asana access token refreshed')
  return (data as TokenResponse).access_token
}

export async function getValidToken(): Promise<string | null> {
  const row = getAsanaToken()
  if (!row) return null

  if (Date.now() < row.expires_at - EXPIRY_BUFFER_MS) {
    return row.access_token
  }

  try {
    return await doRefresh(row.refresh_token)
  } catch (err) {
    logger.error({ err }, 'asana token refresh failed')
    return null
  }
}

const pendingStates = new Set<string>()
const STATE_TTL_MS  = 10 * 60 * 1000  // 10 minutes

export function generateState(): string {
  const state = crypto.randomBytes(16).toString('hex')
  pendingStates.add(state)
  setTimeout(() => pendingStates.delete(state), STATE_TTL_MS)
  return state
}

export function consumeState(state: string): boolean {
  if (!pendingStates.has(state)) return false
  pendingStates.delete(state)
  return true
}
