# Asana Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Integrate Asana into all ClaudeClaw agents with full CRUD task management, OAuth 2.0 auth, real-time webhooks, and Telegram `/asana` commands.

**Architecture:** Standalone `asana-client.ts` wraps the Asana REST API with native `fetch`. OAuth tokens are stored in SQLite. A `node:http` server running in the same process handles OAuth callback and incoming Asana webhook events. Agents receive Asana context injected into their prompts, and their responses are parsed for structured `[ASANA:action:...]` commands.

**Tech Stack:** TypeScript (strict, ESM), better-sqlite3, node:http, native fetch (Node ≥20), Grammy (Telegram), vitest

---

## File Map

| File | Action | Responsibility |
|------|--------|----------------|
| `src/config.ts` | Modify | Add ASANA_* constants |
| `src/db.ts` | Modify | Add `asana_tokens` + `asana_webhooks` tables and helper functions |
| `src/asana-oauth.ts` | Create | OAuth 2.0 flow, token storage, auto-refresh |
| `src/asana-client.ts` | Create | Asana REST API client (fetch-based) |
| `src/asana-webhook.ts` | Create | node:http server — OAuth callback + webhook events |
| `src/asana-commands.ts` | Create | Telegram `/asana` command handlers |
| `src/asana-tools.ts` | Create | Agent context injection + output parser for Asana actions |
| `src/agent.ts` | Modify | Inject Asana context into agent prompts |
| `src/bot.ts` | Modify | Register `/asana` commands + parse Asana actions from responses |
| `src/index.ts` | Modify | Start/stop webhook server alongside the bot |
| `agents/*/SOUL.md` | Modify | Teach agents the `[ASANA:action:...]` command format |
| `tests/asana-client.test.ts` | Create | Unit tests for Asana API client |
| `tests/asana-oauth.test.ts` | Create | Unit tests for OAuth token logic |
| `tests/asana-tools.test.ts` | Create | Unit tests for context builder + action parser |

---

## Task 1: Config and database schema

**Files:**
- Modify: `src/config.ts`
- Modify: `src/db.ts`

- [ ] **Step 1: Add Asana constants to config.ts**

Open `src/config.ts` and add after the existing exports:

```typescript
export const ASANA_CLIENT_ID     = env['ASANA_CLIENT_ID']     ?? ''
export const ASANA_CLIENT_SECRET = env['ASANA_CLIENT_SECRET'] ?? ''
export const ASANA_REDIRECT_URI  = env['ASANA_REDIRECT_URI']  ?? ''
export const ASANA_WEBHOOK_PORT  = Number(env['ASANA_WEBHOOK_PORT'] ?? '3456')

// Comma-separated list of Asana project GIDs to expose to agents
export const ASANA_PROJECT_IDS: string[] = (env['ASANA_PROJECT_IDS'] ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)
```

- [ ] **Step 2: Add Asana tables to the SQL block in db.ts initDatabase()**

Inside `initDatabase()` in `src/db.ts`, find the `db.prepare(...)` / SQL block and add these two tables **after** the `scheduled_tasks` table definition (before the closing backtick):

```sql
    CREATE TABLE IF NOT EXISTS asana_tokens (
      id            INTEGER PRIMARY KEY,
      access_token  TEXT    NOT NULL,
      refresh_token TEXT    NOT NULL,
      expires_at    INTEGER NOT NULL,
      user_gid      TEXT    NOT NULL,
      created_at    INTEGER DEFAULT (unixepoch())
    );

    CREATE TABLE IF NOT EXISTS asana_webhooks (
      id           TEXT PRIMARY KEY,
      resource_gid TEXT    NOT NULL,
      secret       TEXT    NOT NULL,
      active       INTEGER NOT NULL DEFAULT 1,
      created_at   INTEGER DEFAULT (unixepoch())
    );
```

- [ ] **Step 3: Add Asana DB helper functions to db.ts**

Add the following exported functions to `src/db.ts` before `closeDb()`:

```typescript
// ─── asana tokens ─────────────────────────────────────────────────────

export interface AsanaTokenRow {
  id: number
  access_token: string
  refresh_token: string
  expires_at: number
  user_gid: string
  created_at: number
}

export function getAsanaToken(): AsanaTokenRow | null {
  return (
    (getDb()
      .prepare('SELECT * FROM asana_tokens ORDER BY id DESC LIMIT 1')
      .get() as AsanaTokenRow | undefined) ?? null
  )
}

export function saveAsanaToken(
  accessToken: string,
  refreshToken: string,
  expiresAt: number,
  userGid: string
): void {
  const db = getDb()
  db.prepare('DELETE FROM asana_tokens').run()
  db.prepare(
    `INSERT INTO asana_tokens (access_token, refresh_token, expires_at, user_gid)
     VALUES (?, ?, ?, ?)`
  ).run(accessToken, refreshToken, expiresAt, userGid)
}

export function updateAsanaAccessToken(accessToken: string, expiresAt: number): void {
  getDb()
    .prepare(
      `UPDATE asana_tokens
       SET access_token = ?, expires_at = ?
       WHERE id = (SELECT MAX(id) FROM asana_tokens)`
    )
    .run(accessToken, expiresAt)
}

// ─── asana webhooks ───────────────────────────────────────────────────

export interface AsanaWebhookRow {
  id: string
  resource_gid: string
  secret: string
  active: number
  created_at: number
}

export function saveAsanaWebhook(id: string, resourceGid: string, secret: string): void {
  getDb()
    .prepare(
      `INSERT INTO asana_webhooks (id, resource_gid, secret, active)
       VALUES (?, ?, ?, 1)
       ON CONFLICT(id) DO UPDATE SET secret = excluded.secret, active = 1`
    )
    .run(id, resourceGid, secret)
}

export function getAsanaWebhookSecret(webhookId: string): string | null {
  const row = getDb()
    .prepare('SELECT secret FROM asana_webhooks WHERE id = ? AND active = 1')
    .get(webhookId) as { secret: string } | undefined
  return row?.secret ?? null
}

export function listAsanaWebhooks(): AsanaWebhookRow[] {
  return getDb()
    .prepare('SELECT * FROM asana_webhooks WHERE active = 1')
    .all() as AsanaWebhookRow[]
}
```

- [ ] **Step 4: Run typecheck**

```bash
cd /root/claudeclaw && npm run typecheck
```

Expected: no errors.

- [ ] **Step 5: Commit**

```bash
git add src/config.ts src/db.ts
git commit -m "feat(asana): config constants and DB schema for tokens/webhooks"
```

---

## Task 2: Asana OAuth module

**Files:**
- Create: `src/asana-oauth.ts`
- Create: `tests/asana-oauth.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/asana-oauth.test.ts`:

```typescript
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
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /root/claudeclaw && npm test -- tests/asana-oauth.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Create src/asana-oauth.ts**

```typescript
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
const EXPIRY_BUFFER_MS = 60_000  // refresh 60 s before actual expiry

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

  const data = (await res.json()) as TokenResponse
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

  const data = (await res.json()) as TokenResponse
  const expiresAt = Date.now() + data.expires_in * 1000
  updateAsanaAccessToken(data.access_token, expiresAt)
  logger.debug('asana access token refreshed')
  return data.access_token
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

export function generateState(): string {
  return crypto.randomBytes(16).toString('hex')
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd /root/claudeclaw && npm test -- tests/asana-oauth.test.ts
```

Expected: PASS — 3 tests passing.

- [ ] **Step 5: Typecheck**

```bash
npm run typecheck
```

- [ ] **Step 6: Commit**

```bash
git add src/asana-oauth.ts tests/asana-oauth.test.ts
git commit -m "feat(asana): OAuth 2.0 client with token storage and auto-refresh"
```

---

## Task 3: Asana REST API client

**Files:**
- Create: `src/asana-client.ts`
- Create: `tests/asana-client.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `tests/asana-client.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/asana-oauth.js', () => ({
  getValidToken: vi.fn().mockResolvedValue('test-token'),
}))

vi.mock('../src/config.js', () => ({
  ASANA_PROJECT_IDS: ['proj1', 'proj2'],
}))

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

import {
  listProjects,
  listTasks,
  createTask,
  completeTask,
} from '../src/asana-client.js'

function okResponse(data: unknown) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve({ data }),
    headers: { get: () => null },
  } as unknown as Response)
}

describe('asana-client', () => {
  beforeEach(() => vi.clearAllMocks())

  it('listProjects fetches each configured project', async () => {
    mockFetch
      .mockResolvedValueOnce(okResponse({ gid: 'proj1', name: 'Project 1' }))
      .mockResolvedValueOnce(okResponse({ gid: 'proj2', name: 'Project 2' }))

    const projects = await listProjects()
    expect(projects).toHaveLength(2)
    expect(projects[0].name).toBe('Project 1')
    expect(mockFetch).toHaveBeenCalledTimes(2)
  })

  it('createTask posts to Asana and returns gid', async () => {
    mockFetch.mockResolvedValueOnce(
      okResponse({ gid: 'task123', name: 'Test task', permalink_url: 'https://app.asana.com/0/task123' })
    )
    const result = await createTask({ name: 'Test task', project_id: 'proj1' })
    expect(result.gid).toBe('task123')
    const [url, opts] = mockFetch.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/tasks')
    expect(opts.method).toBe('POST')
  })

  it('listTasks returns array of tasks', async () => {
    mockFetch.mockResolvedValueOnce(
      okResponse([{ gid: 't1', name: 'Task 1', due_on: null, assignee: null, completed: false }])
    )
    const tasks = await listTasks({ project_id: 'proj1' })
    expect(tasks).toHaveLength(1)
    expect(tasks[0].gid).toBe('t1')
  })

  it('completeTask sends completed: true', async () => {
    mockFetch.mockResolvedValueOnce(okResponse({ gid: 't1', completed: true }))
    await completeTask('t1')
    const [, opts] = mockFetch.mock.calls[0] as [string, RequestInit]
    const body = JSON.parse(opts.body as string)
    expect(body.data.completed).toBe(true)
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /root/claudeclaw && npm test -- tests/asana-client.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Create src/asana-client.ts**

```typescript
import { getValidToken } from './asana-oauth.js'
import { ASANA_PROJECT_IDS } from './config.js'
import { logger } from './logger.js'

const BASE       = 'https://app.asana.com/api/1.0'
const MAX_RETRY  = 3

// ─── base fetch ───────────────────────────────────────────────────────

async function asanaFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = await getValidToken()
  if (!token) throw new Error('Asana не авторизован. Используйте /asana auth')

  const url = path.startsWith('http') ? path : `${BASE}${path}`

  for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization:  `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept:         'application/json',
        ...(options.headers ?? {}),
      },
    })

    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After') ?? '5')
      logger.warn({ attempt, wait }, 'asana rate limit — retrying')
      await new Promise((r) => setTimeout(r, wait * 1000))
      continue
    }

    if (!res.ok) {
      const body = await res.text()
      throw new Error(`Asana API error ${res.status}: ${body}`)
    }

    const json = (await res.json()) as { data: T }
    return json.data
  }

  throw new Error('Asana request failed after retries')
}

// ─── types ────────────────────────────────────────────────────────────

export interface AsanaProject { gid: string; name: string }

export interface AsanaTask {
  gid: string
  name: string
  notes?: string
  due_on: string | null
  assignee: { gid: string; name: string } | null
  completed: boolean
  permalink_url?: string
}

export interface AsanaMember { gid: string; name: string }

export interface CreateTaskParams {
  name: string
  notes?: string
  due_on?: string
  project_id?: string
  assignee_gid?: string
}

export interface UpdateTaskParams {
  name?: string
  notes?: string
  due_on?: string
  assignee_gid?: string
}

// ─── projects ─────────────────────────────────────────────────────────

export async function listProjects(): Promise<AsanaProject[]> {
  const results: AsanaProject[] = []
  for (const gid of ASANA_PROJECT_IDS) {
    try {
      const p = await asanaFetch<AsanaProject>(`/projects/${gid}?opt_fields=gid,name`)
      results.push(p)
    } catch (err) {
      logger.warn({ gid, err }, 'failed to fetch project')
    }
  }
  return results
}

// ─── tasks ────────────────────────────────────────────────────────────

export async function listTasks(opts: { project_id?: string; assignee?: string } = {}): Promise<AsanaTask[]> {
  const pids = opts.project_id ? [opts.project_id] : ASANA_PROJECT_IDS
  const all: AsanaTask[] = []

  for (const pid of pids) {
    const params = new URLSearchParams({
      project:          pid,
      opt_fields:       'gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url',
      completed_since:  'now',
    })
    if (opts.assignee) params.set('assignee', opts.assignee)
    const tasks = await asanaFetch<AsanaTask[]>(`/tasks?${params.toString()}`)
    all.push(...tasks)
  }

  return all
}

export async function getTask(taskId: string): Promise<AsanaTask> {
  return asanaFetch<AsanaTask>(
    `/tasks/${taskId}?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url`
  )
}

export async function createTask(params: CreateTaskParams): Promise<AsanaTask> {
  const body: Record<string, unknown> = { name: params.name }
  if (params.notes)        body.notes    = params.notes
  if (params.due_on)       body.due_on   = params.due_on
  if (params.assignee_gid) body.assignee = params.assignee_gid
  body.projects = [params.project_id ?? ASANA_PROJECT_IDS[0] ?? '']

  return asanaFetch<AsanaTask>('/tasks', {
    method: 'POST',
    body:   JSON.stringify({ data: body }),
  })
}

export async function updateTask(taskId: string, params: UpdateTaskParams): Promise<AsanaTask> {
  const body: Record<string, unknown> = {}
  if (params.name !== undefined)         body.name     = params.name
  if (params.notes !== undefined)        body.notes    = params.notes
  if (params.due_on !== undefined)       body.due_on   = params.due_on
  if (params.assignee_gid !== undefined) body.assignee = params.assignee_gid

  return asanaFetch<AsanaTask>(`/tasks/${taskId}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: body }),
  })
}

export async function completeTask(taskId: string): Promise<AsanaTask> {
  return asanaFetch<AsanaTask>(`/tasks/${taskId}`, {
    method: 'PUT',
    body:   JSON.stringify({ data: { completed: true } }),
  })
}

// ─── members ──────────────────────────────────────────────────────────

export async function listMembers(projectId: string): Promise<AsanaMember[]> {
  return asanaFetch<AsanaMember[]>(`/projects/${projectId}/members?opt_fields=gid,name`)
}

// ─── webhooks ─────────────────────────────────────────────────────────

export async function registerWebhook(
  resourceGid: string,
  targetUrl: string
): Promise<{ gid: string }> {
  return asanaFetch<{ gid: string }>('/webhooks', {
    method: 'POST',
    body:   JSON.stringify({
      data: {
        resource: resourceGid,
        target:   targetUrl,
        filters: [
          { resource_type: 'task', action: 'added' },
          { resource_type: 'task', action: 'changed' },
          { resource_type: 'task', action: 'removed' },
        ],
      },
    }),
  })
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /root/claudeclaw && npm test -- tests/asana-client.test.ts
```

Expected: PASS — 4 tests passing.

- [ ] **Step 5: Typecheck and commit**

```bash
npm run typecheck
git add src/asana-client.ts tests/asana-client.test.ts
git commit -m "feat(asana): REST API client with full CRUD and retry logic"
```

---

## Task 4: Webhook + OAuth callback server

**Files:**
- Create: `src/asana-webhook.ts`
- Modify: `src/index.ts`

- [ ] **Step 1: Create src/asana-webhook.ts**

```typescript
import http from 'node:http'
import crypto from 'node:crypto'
import { ASANA_WEBHOOK_PORT, ALLOWED_CHAT_ID } from './config.js'
import { exchangeCode } from './asana-oauth.js'
import { getAsanaWebhookSecret } from './db.js'
import { sendTelegramMessage } from './bot.js'
import { logger } from './logger.js'

interface AsanaEvent {
  action: string
  resource: { gid: string; name?: string; resource_type: string }
}

function verifySignature(secret: string, body: string, signature: string): boolean {
  const expected = crypto.createHmac('sha256', secret).update(body).digest('hex')
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
  } catch {
    return false
  }
}

async function handleOAuthCallback(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  const url = new URL(req.url ?? '/', `http://localhost`)
  const code  = url.searchParams.get('code')
  const error = url.searchParams.get('error')

  if (error || !code) {
    res.writeHead(400, { 'Content-Type': 'text/plain' })
    res.end(`OAuth error: ${error ?? 'missing code'}`)
    return
  }

  try {
    await exchangeCode(code)
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<h1>Asana подключена!</h1><p>Вернитесь в Telegram.</p>')
    logger.info('asana oauth callback: token saved')
    if (ALLOWED_CHAT_ID) {
      await sendTelegramMessage(ALLOWED_CHAT_ID, 'Asana успешно подключена!')
    }
  } catch (err) {
    logger.error({ err }, 'asana oauth callback failed')
    res.writeHead(500, { 'Content-Type': 'text/plain' })
    res.end('OAuth exchange failed')
  }
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString()
}

async function handleWebhookEvent(
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> {
  // Handshake: first request from Asana after webhook creation
  const hookSecret = req.headers['x-hook-secret']
  if (hookSecret) {
    const s = Array.isArray(hookSecret) ? hookSecret[0] : hookSecret
    logger.info('asana webhook handshake received')
    res.writeHead(200, { 'X-Hook-Secret': s })
    res.end()
    return
  }

  const body      = await readBody(req)
  const signature = req.headers['x-hook-signature']
  const requestId = req.headers['x-asana-request-id']

  if (!signature || !requestId) {
    res.writeHead(400)
    res.end('Missing headers')
    return
  }

  const sigStr = Array.isArray(signature) ? signature[0] : signature
  const idStr  = Array.isArray(requestId) ? requestId[0] : requestId

  const secret = getAsanaWebhookSecret(idStr)
  if (secret && !verifySignature(secret, body, sigStr)) {
    logger.warn({ webhookId: idStr }, 'asana webhook signature mismatch')
    res.writeHead(401)
    res.end('Invalid signature')
    return
  }

  res.writeHead(200)
  res.end()

  try {
    const payload = JSON.parse(body) as { events?: AsanaEvent[] }
    for (const event of payload.events ?? []) {
      if (event.resource.resource_type !== 'task') continue
      const iconMap: Record<string, string> = { added: '+', changed: '~', removed: '-' }
      const icon = iconMap[event.action] ?? '?'
      const msg  = `[Asana ${icon}] ${event.resource.name ?? event.resource.gid}`
      if (ALLOWED_CHAT_ID) {
        await sendTelegramMessage(ALLOWED_CHAT_ID, msg).catch((err: unknown) => {
          logger.error({ err }, 'asana notification send failed')
        })
      }
    }
  } catch (err) {
    logger.error({ err }, 'asana event processing failed')
  }
}

export function createAsanaWebhookServer(): http.Server {
  return http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
    try {
      if (req.method === 'GET'  && pathname === '/asana/callback') {
        await handleOAuthCallback(req, res)
      } else if (req.method === 'POST' && pathname === '/asana/webhook') {
        await handleWebhookEvent(req, res)
      } else {
        res.writeHead(404)
        res.end('Not found')
      }
    } catch (err) {
      logger.error({ err, pathname }, 'asana server error')
      if (!res.headersSent) { res.writeHead(500); res.end('Internal error') }
    }
  })
}

export function startAsanaWebhookServer(): http.Server {
  const server = createAsanaWebhookServer()
  server.listen(ASANA_WEBHOOK_PORT, () => {
    logger.info({ port: ASANA_WEBHOOK_PORT }, 'asana webhook server listening')
  })
  return server
}
```

- [ ] **Step 2: Modify src/index.ts to start/stop the webhook server**

Add this import near the top of `src/index.ts` (alongside other imports):

```typescript
import { startAsanaWebhookServer } from './asana-webhook.js'
import type http from 'node:http'
```

Inside `main()`, after `const bot = createBot()`, add:

```typescript
  let webhookServer: http.Server | null = null
  try {
    webhookServer = startAsanaWebhookServer()
  } catch (err) {
    logger.warn({ err }, 'asana webhook server failed to start (non-fatal)')
  }
```

Inside the `shutdown` function, before `bot.stop()`:

```typescript
    if (webhookServer) webhookServer.close()
```

- [ ] **Step 3: Typecheck and commit**

```bash
cd /root/claudeclaw && npm run typecheck
git add src/asana-webhook.ts src/index.ts
git commit -m "feat(asana): webhook server for OAuth callback and real-time events"
```

---

## Task 5: Telegram /asana commands

**Files:**
- Create: `src/asana-commands.ts`
- Modify: `src/bot.ts`

- [ ] **Step 1: Create src/asana-commands.ts**

```typescript
import type { Bot, Context } from 'grammy'
import { ASANA_CLIENT_ID, ASANA_REDIRECT_URI, ASANA_PROJECT_IDS } from './config.js'
import { getAsanaToken, listAsanaWebhooks } from './db.js'
import { buildAuthUrl, generateState, getValidToken } from './asana-oauth.js'
import { listProjects, listTasks, createTask, registerWebhook } from './asana-client.js'
import { logger } from './logger.js'

async function handleAuth(ctx: Context): Promise<void> {
  if (!ASANA_CLIENT_ID) {
    await ctx.reply('ASANA_CLIENT_ID не настроен. Добавьте в .env и перезапустите.')
    return
  }
  const url = buildAuthUrl(generateState())
  await ctx.reply(`Откройте ссылку для авторизации Asana:\n\n${url}`)
}

async function handleStatus(ctx: Context): Promise<void> {
  const row      = getAsanaToken()
  const webhooks = listAsanaWebhooks()

  if (!row) { await ctx.reply('Asana не авторизована. Используйте /asana auth'); return }

  const valid  = await getValidToken()
  const lines  = [
    `Токен: ${valid ? 'активен' : 'недействителен'}`,
    `Пользователь: ${row.user_gid}`,
    `Проектов: ${ASANA_PROJECT_IDS.length}`,
    `Вебхуки: ${webhooks.length > 0 ? `${webhooks.length} активных` : 'не зарегистрированы'}`,
  ]
  await ctx.reply(`<b>Статус Asana</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' })
}

async function handleProjects(ctx: Context): Promise<void> {
  if (!(await getValidToken())) { await ctx.reply('Asana не авторизована. /asana auth'); return }
  const projects = await listProjects()
  if (projects.length === 0) { await ctx.reply('Проекты не найдены. Проверьте ASANA_PROJECT_IDS.'); return }
  const lines = projects.map((p) => `${p.name} (${p.gid})`)
  await ctx.reply(`<b>Проекты Asana:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' })
}

async function handleTasks(ctx: Context, projectName?: string): Promise<void> {
  if (!(await getValidToken())) { await ctx.reply('Asana не авторизована. /asana auth'); return }
  await ctx.replyWithChatAction('typing')

  let projectId: string | undefined
  if (projectName) {
    const all = await listProjects()
    projectId = all.find((p) => p.name.toLowerCase().includes(projectName.toLowerCase()))?.gid
  }

  const tasks = await listTasks({ project_id: projectId })
  if (tasks.length === 0) { await ctx.reply('Нет открытых задач.'); return }

  const lines = tasks.slice(0, 20).map((t) => {
    const due      = t.due_on ? `, ${t.due_on}` : ''
    const assignee = t.assignee ? ` — ${t.assignee.name}` : ''
    return `${t.name}${assignee}${due}`
  })
  const suffix = tasks.length > 20 ? ` (показано 20 из ${tasks.length})` : ''
  await ctx.reply(`<b>Задачи${suffix}:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' })
}

async function handleCreate(ctx: Context, name: string): Promise<void> {
  if (!(await getValidToken())) { await ctx.reply('Asana не авторизована. /asana auth'); return }
  if (!name.trim()) { await ctx.reply('Укажите название: /asana create <название>'); return }
  await ctx.replyWithChatAction('typing')
  const task = await createTask({ name: name.trim() })
  await ctx.reply(`Задача создана: ${task.name}\n${task.permalink_url ?? ''}`)
}

async function handleWebhookRegister(ctx: Context): Promise<void> {
  if (!(await getValidToken())) { await ctx.reply('Asana не авторизована. /asana auth'); return }
  if (!ASANA_REDIRECT_URI) { await ctx.reply('ASANA_REDIRECT_URI не настроен в .env'); return }

  const base      = ASANA_REDIRECT_URI.replace('/asana/callback', '')
  const targetUrl = `${base}/asana/webhook`
  let registered  = 0

  for (const gid of ASANA_PROJECT_IDS) {
    try {
      await registerWebhook(gid, targetUrl)
      registered++
    } catch (err) {
      logger.error({ err, gid }, 'webhook registration failed')
    }
  }

  await ctx.reply(
    registered > 0
      ? `Вебхуки зарегистрированы для ${registered} проект(а).\nTarget: ${targetUrl}`
      : 'Не удалось зарегистрировать вебхуки. Проверьте логи.'
  )
}

export async function handleAsanaCommand(ctx: Context): Promise<void> {
  const parts = ((ctx.match as string | undefined) ?? '').trim().split(/\s+/)
  const sub   = parts[0]?.toLowerCase() ?? ''
  const rest  = parts.slice(1).join(' ')

  try {
    switch (sub) {
      case 'auth':    return await handleAuth(ctx)
      case 'status':  return await handleStatus(ctx)
      case 'projects':return await handleProjects(ctx)
      case 'tasks':   return await handleTasks(ctx, rest || undefined)
      case 'create':  return await handleCreate(ctx, rest)
      case 'webhook':
        if (parts[1] === 'register') return await handleWebhookRegister(ctx)
        await ctx.reply('Использование: /asana webhook register')
        return
      default:
        await ctx.reply(
          '<b>Команды Asana:</b>\n' +
          '/asana auth\n/asana status\n/asana projects\n' +
          '/asana tasks [проект]\n/asana create &lt;название&gt;\n' +
          '/asana webhook register',
          { parse_mode: 'HTML' }
        )
    }
  } catch (err) {
    logger.error({ err, sub }, 'asana command failed')
    await ctx.reply(`Ошибка: ${(err as Error).message}`)
  }
}

export function registerAsanaCommands(bot: Bot): void {
  bot.command('asana', handleAsanaCommand)
}
```

- [ ] **Step 2: Modify src/bot.ts**

Add import after existing bot.ts imports:

```typescript
import { registerAsanaCommands } from './asana-commands.js'
```

In `createBot()`, after the `bot.command('forget', ...)` block, add:

```typescript
  registerAsanaCommands(bot)
```

Update the `/start` reply to include `/asana` in the command list.

- [ ] **Step 3: Typecheck and commit**

```bash
cd /root/claudeclaw && npm run typecheck
git add src/asana-commands.ts src/bot.ts
git commit -m "feat(asana): Telegram /asana commands (auth, tasks, create, webhook)"
```

---

## Task 6: Agent integration — context injection and action parser

**Files:**
- Create: `src/asana-tools.ts`
- Create: `tests/asana-tools.test.ts`
- Modify: `src/agent.ts`
- Modify: `src/bot.ts`
- Modify: `agents/assistant/SOUL.md`
- Modify: `agents/ops-coordinator/SOUL.md`
- Modify: `agents/qc-officer/SOUL.md`

**Strategy:** Claude Agent SDK spawns a CLI subprocess that does not accept programmatic tool schemas. We integrate via two lightweight mechanisms:
1. **Context injection** — inject a summary of open Asana tasks into the agent's prompt before each query
2. **Action parsing** — after the agent responds, scan for `[ASANA:action:key=value]` patterns and execute them, sending results back to the user

- [ ] **Step 1: Write failing tests**

Create `tests/asana-tools.test.ts`:

```typescript
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../src/asana-client.js', () => ({
  listTasks:    vi.fn().mockResolvedValue([
    { gid: 't1', name: 'Чертежи', due_on: '2026-04-20', assignee: { gid: 'u1', name: 'Мирас' }, completed: false },
  ]),
  createTask:   vi.fn().mockResolvedValue({ gid: 't2', name: 'Новая задача', permalink_url: 'https://app.asana.com/0/t2' }),
  completeTask: vi.fn().mockResolvedValue({ gid: 't1', completed: true }),
  updateTask:   vi.fn().mockResolvedValue({ gid: 't1', name: 'Updated' }),
}))

vi.mock('../src/asana-oauth.js', () => ({
  getValidToken: vi.fn().mockResolvedValue('test-token'),
}))

import { buildAsanaContext, parseAsanaCommands, executeAsanaCommand } from '../src/asana-tools.js'
import { getValidToken } from '../src/asana-oauth.js'

describe('buildAsanaContext', () => {
  beforeEach(() => vi.clearAllMocks())

  it('returns empty string when no token', async () => {
    vi.mocked(getValidToken).mockResolvedValueOnce(null)
    expect(await buildAsanaContext()).toBe('')
  })

  it('returns task list when connected', async () => {
    const ctx = await buildAsanaContext()
    expect(ctx).toContain('Чертежи')
    expect(ctx).toContain('Мирас')
  })
})

describe('parseAsanaCommands', () => {
  it('returns empty array for plain text', () => {
    expect(parseAsanaCommands('Привет!')).toHaveLength(0)
  })

  it('parses create_task', () => {
    const cmds = parseAsanaCommands('[ASANA:create_task:name=Тест,due_on=2026-04-20]')
    expect(cmds).toHaveLength(1)
    expect(cmds[0].action).toBe('create_task')
    expect(cmds[0].params.name).toBe('Тест')
    expect(cmds[0].params.due_on).toBe('2026-04-20')
  })

  it('parses complete_task', () => {
    const cmds = parseAsanaCommands('[ASANA:complete_task:task_id=t1]')
    expect(cmds[0].action).toBe('complete_task')
    expect(cmds[0].params.task_id).toBe('t1')
  })
})

describe('executeAsanaCommand', () => {
  beforeEach(() => vi.clearAllMocks())

  it('create_task returns confirmation with task name', async () => {
    const result = await executeAsanaCommand({ action: 'create_task', params: { name: 'Тест' } })
    expect(result).toContain('Новая задача')
  })

  it('complete_task returns confirmation', async () => {
    const result = await executeAsanaCommand({ action: 'complete_task', params: { task_id: 't1' } })
    expect(result).toContain('выполнена')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd /root/claudeclaw && npm test -- tests/asana-tools.test.ts
```

Expected: FAIL — module not found.

- [ ] **Step 3: Create src/asana-tools.ts**

```typescript
import { getValidToken } from './asana-oauth.js'
import { listTasks, createTask, updateTask, completeTask } from './asana-client.js'
import { logger } from './logger.js'

// ─── context injection ────────────────────────────────────────────────

export async function buildAsanaContext(): Promise<string> {
  try {
    if (!(await getValidToken())) return ''
    const tasks = await listTasks()
    if (tasks.length === 0) return ''

    const lines = tasks.slice(0, 15).map((t) => {
      const due      = t.due_on ? `, срок: ${t.due_on}` : ''
      const assignee = t.assignee
        ? `, исполнитель: ${t.assignee.name} (gid: ${t.assignee.gid})`
        : ''
      return `- [${t.gid}] ${t.name}${assignee}${due}`
    })

    return (
      `\n\n[ASANA CONTEXT — открытые задачи (${tasks.length} шт.):\n` +
      lines.join('\n') +
      '\n]\n'
    )
  } catch (err) {
    logger.debug({ err }, 'buildAsanaContext skipped')
    return ''
  }
}

// ─── action parser ────────────────────────────────────────────────────

export interface AsanaCommand {
  action: string
  params: Record<string, string>
}

export function parseAsanaCommands(text: string): AsanaCommand[] {
  const re = /\[ASANA:([a-z_]+):([^\]]*)\]/g
  const out: AsanaCommand[] = []
  let m: RegExpExecArray | null

  while ((m = re.exec(text)) !== null) {
    const params: Record<string, string> = {}
    for (const pair of m[2].split(',')) {
      const eq = pair.indexOf('=')
      if (eq === -1) continue
      const k = pair.slice(0, eq).trim()
      const v = pair.slice(eq + 1).trim()
      if (k) params[k] = v
    }
    out.push({ action: m[1], params })
  }

  return out
}

// ─── action executor ──────────────────────────────────────────────────

export async function executeAsanaCommand(cmd: AsanaCommand): Promise<string> {
  const { action, params } = cmd
  try {
    switch (action) {
      case 'create_task': {
        if (!params.name) return 'create_task: укажите name'
        const task = await createTask({
          name:         params.name,
          notes:        params.notes,
          due_on:       params.due_on,
          project_id:   params.project_id,
          assignee_gid: params.assignee_gid,
        })
        return `Задача создана: "${task.name}" ${task.permalink_url ?? ''}`
      }
      case 'complete_task': {
        if (!params.task_id) return 'complete_task: укажите task_id'
        await completeTask(params.task_id)
        return `Задача ${params.task_id} выполнена`
      }
      case 'update_task': {
        if (!params.task_id) return 'update_task: укажите task_id'
        await updateTask(params.task_id, {
          name:         params.name,
          notes:        params.notes,
          due_on:       params.due_on,
          assignee_gid: params.assignee_gid,
        })
        return `Задача ${params.task_id} обновлена`
      }
      default:
        return `Неизвестное действие: ${action}`
    }
  } catch (err) {
    logger.error({ err, action }, 'executeAsanaCommand failed')
    return `Ошибка Asana (${action}): ${(err as Error).message}`
  }
}
```

- [ ] **Step 4: Run tests**

```bash
cd /root/claudeclaw && npm test -- tests/asana-tools.test.ts
```

Expected: PASS.

- [ ] **Step 5: Modify src/agent.ts for async buildMessage and context injection**

Add import at the top:

```typescript
import { buildAsanaContext } from './asana-tools.js'
```

Change `buildMessage` from sync to async and inject context:

```typescript
async function buildMessage(userMessage: string, agentId: string): Promise<string> {
  const soul      = loadSoulMd(agentId)
  const asanaCtx  = await buildAsanaContext()

  const parts: string[] = []
  if (soul.trim()) {
    parts.push(
      'You MUST follow these instructions at all times, this is your identity and personality:\n\n' +
      soul
    )
  }
  if (asanaCtx) parts.push(asanaCtx)
  parts.push('---\nUser message:\n' + userMessage)

  return parts.join('\n\n')
}
```

Update the call in `runAgent()`:

```typescript
  const prompt = await buildMessage(message, agentId)
```

- [ ] **Step 6: Modify src/bot.ts to execute parsed Asana actions**

Add import:

```typescript
import { parseAsanaCommands, executeAsanaCommand } from './asana-tools.js'
```

In `handleMessage()`, after `const reply = text?.trim() || '(no output)'`, add:

```typescript
    const asanaCmds = parseAsanaCommands(reply)
    for (const cmd of asanaCmds) {
      const result = await executeAsanaCommand(cmd)
      await ctx.reply(result)
    }
```

- [ ] **Step 7: Append Asana instructions to each agent SOUL.md**

Append the following block to the end of `agents/assistant/SOUL.md`, `agents/ops-coordinator/SOUL.md`, and `agents/qc-officer/SOUL.md`:

```markdown

---
## Управление задачами Asana

Текущие открытые задачи Asana автоматически включаются в твой контекст в блоке [ASANA CONTEXT].

Для выполнения действий с Asana используй этот формат прямо в своём ответе:

Создать задачу:
[ASANA:create_task:name=Название,due_on=YYYY-MM-DD,assignee_gid=GID]

Завершить задачу:
[ASANA:complete_task:task_id=GID]

Обновить задачу:
[ASANA:update_task:task_id=GID,name=Новое название,due_on=YYYY-MM-DD]

GID исполнителя и задачи берётся из [ASANA CONTEXT].
Всегда объясняй пользователю, какое действие выполняешь.
Команда выполняется системой автоматически после твоего ответа.
```

- [ ] **Step 8: Run all tests and typecheck**

```bash
cd /root/claudeclaw && npm test && npm run typecheck
```

Expected: all tests pass, no type errors.

- [ ] **Step 9: Commit**

```bash
git add src/asana-tools.ts tests/asana-tools.test.ts src/agent.ts src/bot.ts \
  agents/assistant/SOUL.md agents/ops-coordinator/SOUL.md agents/qc-officer/SOUL.md
git commit -m "feat(asana): agent context injection and Asana action parser"
```

---

## Task 7: Build and final verification

- [ ] **Step 1: Full build**

```bash
cd /root/claudeclaw && npm run build
```

Expected: `dist/` built with no compile errors.

- [ ] **Step 2: Run full test suite**

```bash
npm test
```

Expected: all tests passing.

- [ ] **Step 3: Add .env entries**

Add the following to `.env` (never commit this file):

```
ASANA_CLIENT_ID=
ASANA_CLIENT_SECRET=
ASANA_REDIRECT_URI=http://<SERVER_IP>:3456/asana/callback
ASANA_PROJECT_IDS=
ASANA_WEBHOOK_PORT=3456
```

- [ ] **Step 4: Open firewall port (run on Hetzner VPS only)**

```bash
sudo ufw allow 3456/tcp && sudo ufw status
```

Expected: rule `3456/tcp ALLOW` appears.

- [ ] **Step 5: Final commit**

```bash
git add .
git commit -m "feat(asana): complete integration — build and tests verified"
```

---

## Post-implementation manual checklist

- [ ] Run `/asana auth` — complete OAuth in browser — `/asana status` shows token active
- [ ] `/asana projects` returns configured projects
- [ ] `/asana tasks` returns open tasks
- [ ] `/asana create Test task` creates a task visible in Asana
- [ ] `/asana webhook register` succeeds, logs show handshake received
- [ ] Create a task in Asana UI — Telegram notification arrives
- [ ] Ask Операционный Координатор to create a task — verify `[ASANA:create_task:...]` executes
