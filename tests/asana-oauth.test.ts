import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/db.js', () => ({
  getAsanaToken: vi.fn(),
  saveAsanaToken: vi.fn(),
  updateAsanaAccessToken: vi.fn(),
}))

vi.mock('../src/config.js', () => ({
  ASANA_CLIENT_ID: 'test-client-id',
  ASANA_CLIENT_SECRET: 'test-client-secret',
  ASANA_REDIRECT_URI: 'https://example.com/asana/callback',
}))

vi.mock('../src/logger.js', () => ({
  logger: { info: vi.fn(), debug: vi.fn(), error: vi.fn(), warn: vi.fn() },
}))

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

import { buildAuthUrl, getValidToken, generateState } from '../src/asana-oauth.js'
import { getAsanaToken } from '../src/db.js'

describe('asana-oauth', () => {
  beforeEach(() => vi.clearAllMocks())

  it('buildAuthUrl returns correct Asana OAuth URL', () => {
    const url = buildAuthUrl('state-abc')
    expect(url).toContain('https://app.asana.com/-/oauth_authorize')
    expect(url).toContain('client_id=test-client-id')
    expect(url).toContain('state=state-abc')
    expect(url).toContain('response_type=code')
  })

  it('getValidToken returns null when no token stored', async () => {
    vi.mocked(getAsanaToken).mockReturnValue(null)
    const token = await getValidToken()
    expect(token).toBeNull()
  })

  it('getValidToken returns access_token when not expired', async () => {
    vi.mocked(getAsanaToken).mockReturnValue({
      id: 1,
      access_token: 'valid-token',
      refresh_token: 'refresh-token',
      expires_at: Date.now() + 300_000,
      user_gid: 'user123',
      created_at: Date.now(),
    })
    const token = await getValidToken()
    expect(token).toBe('valid-token')
  })

  it('buildAuthUrl includes scope=default', () => {
    const url = buildAuthUrl('state-xyz')
    expect(url).toContain('scope=default')
  })

  it('generateState returns a 32-char hex string', () => {
    const state = generateState()
    expect(state).toMatch(/^[0-9a-f]{32}$/)
  })

  it('getValidToken returns null and logs error when refresh fails', async () => {
    vi.mocked(getAsanaToken).mockReturnValue({
      id: 1,
      access_token: 'old-token',
      refresh_token: 'refresh-token',
      expires_at: Date.now() - 1000,  // already expired
      user_gid: 'user123',
      created_at: Date.now(),
    })
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: () => Promise.resolve('unauthorized'),
    })
    const token = await getValidToken()
    expect(token).toBeNull()
  })
})
