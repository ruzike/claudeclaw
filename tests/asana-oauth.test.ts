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

import { buildAuthUrl, getValidToken } from '../src/asana-oauth.js'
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
      expires_at: Date.now() + 60_000,
      user_gid: 'user123',
      created_at: Date.now(),
    })
    const token = await getValidToken()
    expect(token).toBe('valid-token')
  })
})
