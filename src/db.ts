import fs from 'node:fs'
import Database from 'better-sqlite3'
import { DB_PATH, STORE_DIR } from './config.js'
import { logger } from './logger.js'

const BetterSqlite3 =
  (Database as unknown as { default?: typeof Database }).default ?? Database

let dbInstance: Database.Database | null = null

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
}

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance
  ensureDir(STORE_DIR)
  const db = new BetterSqlite3(DB_PATH)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  dbInstance = db
  return db
}

// ─── schema migrations ────────────────────────────────────────────────

type PragmaColumn = { name: string }

function tableColumns(db: Database.Database, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as PragmaColumn[]).map(
    (c) => c.name
  )
}

function migrateSchema(db: Database.Database): void {
  // ── sessions: v1 had chat_id TEXT PRIMARY KEY (single agent)
  //              v2 needs PRIMARY KEY (chat_id, agent_id)
  //    SQLite cannot ALTER a PRIMARY KEY, so we recreate the table.
  const sessionCols = tableColumns(db, 'sessions')
  if (!sessionCols.includes('agent_id')) {
    logger.info('db migration: adding agent_id to sessions (recreating table)')
    db.exec(`
      CREATE TABLE sessions_new (
        chat_id    TEXT NOT NULL,
        agent_id   TEXT NOT NULL DEFAULT 'assistant',
        session_id TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, agent_id)
      );
      INSERT OR IGNORE INTO sessions_new (chat_id, agent_id, session_id, updated_at)
        SELECT chat_id, 'assistant', session_id, updated_at FROM sessions;
      DROP TABLE sessions;
      ALTER TABLE sessions_new RENAME TO sessions;
    `)
    logger.info('db migration: sessions table updated')
  }

  // ── memories: can safely add column (existing rows get DEFAULT 'assistant')
  const memoryCols = tableColumns(db, 'memories')
  if (!memoryCols.includes('agent_id')) {
    logger.info('db migration: adding agent_id to memories')
    db.exec(`ALTER TABLE memories ADD COLUMN agent_id TEXT NOT NULL DEFAULT 'assistant'`)
    logger.info('db migration: memories table updated')
  }

  // Composite indexes for per-agent queries (idempotent)
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_memories_agent_chat ON memories(chat_id, agent_id);
  `)

  // ── scheduled_tasks: add agent_id column
  const taskCols = tableColumns(db, 'scheduled_tasks')
  if (!taskCols.includes('agent_id')) {
    logger.info('db migration: adding agent_id to scheduled_tasks')
    db.exec(`ALTER TABLE scheduled_tasks ADD COLUMN agent_id TEXT NOT NULL DEFAULT 'assistant'`)
    logger.info('db migration: scheduled_tasks table updated')
  }
}

export function initDatabase(): void {
  const db = getDb()

  // Create all tables with the v2 schema.
  // For existing DBs the CREATE TABLE IF NOT EXISTS is a no-op,
  // and migrateSchema() handles the ALTER/recreate steps below.
  db.exec(`
    CREATE TABLE IF NOT EXISTS sessions (
      chat_id    TEXT NOT NULL,
      agent_id   TEXT NOT NULL DEFAULT 'assistant',
      session_id TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (chat_id, agent_id)
    );

    CREATE TABLE IF NOT EXISTS memories (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id     TEXT NOT NULL,
      agent_id    TEXT NOT NULL DEFAULT 'assistant',
      topic_key   TEXT,
      content     TEXT NOT NULL,
      sector      TEXT NOT NULL CHECK(sector IN ('semantic','episodic')),
      salience    REAL NOT NULL DEFAULT 1.0,
      created_at  INTEGER NOT NULL,
      accessed_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_memories_chat     ON memories(chat_id);
    CREATE INDEX IF NOT EXISTS idx_memories_accessed ON memories(accessed_at DESC);
    CREATE INDEX IF NOT EXISTS idx_memories_salience    ON memories(salience);

    CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
      content,
      content='memories',
      content_rowid='id'
    );

    CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
      INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
    END;
    CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, content) VALUES('delete', old.id, old.content);
    END;
    CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
      INSERT INTO memories_fts(memories_fts, rowid, content) VALUES('delete', old.id, old.content);
      INSERT INTO memories_fts(rowid, content) VALUES (new.id, new.content);
    END;

    CREATE TABLE IF NOT EXISTS scheduled_tasks (
      id          TEXT PRIMARY KEY,
      chat_id     TEXT NOT NULL,
      agent_id    TEXT NOT NULL DEFAULT 'assistant',
      prompt      TEXT NOT NULL,
      schedule    TEXT NOT NULL,
      next_run    INTEGER NOT NULL,
      last_run    INTEGER,
      last_result TEXT,
      status      TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','paused')),
      created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_due ON scheduled_tasks(status, next_run);

    CREATE TABLE IF NOT EXISTS asana_tokens (
      id            INTEGER PRIMARY KEY,
      access_token  TEXT    NOT NULL,
      refresh_token TEXT    NOT NULL,
      expires_at    INTEGER NOT NULL,
      user_gid      TEXT    NOT NULL,
      created_at    INTEGER DEFAULT (unixepoch() * 1000)
    );

    CREATE TABLE IF NOT EXISTS asana_webhooks (
      id           TEXT PRIMARY KEY,
      resource_gid TEXT    NOT NULL,
      secret       TEXT    NOT NULL,
      active       INTEGER NOT NULL DEFAULT 1,
      created_at   INTEGER DEFAULT (unixepoch() * 1000)
    );
    CREATE INDEX IF NOT EXISTS idx_asana_webhooks_resource ON asana_webhooks(resource_gid);
  `)

  migrateSchema(db)
  logger.debug({ path: DB_PATH }, 'database initialised')
}

// ─── sessions ─────────────────────────────────────────────────────────

export interface SessionRow {
  chat_id: string
  agent_id: string
  session_id: string
  updated_at: number
}

export function getSession(chatId: string, agentId = 'assistant'): string | null {
  const row = getDb()
    .prepare('SELECT session_id FROM sessions WHERE chat_id = ? AND agent_id = ?')
    .get(chatId, agentId) as { session_id: string } | undefined
  return row?.session_id ?? null
}

export function setSession(chatId: string, sessionId: string, agentId = 'assistant'): void {
  getDb()
    .prepare(
      `INSERT INTO sessions (chat_id, agent_id, session_id, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(chat_id, agent_id) DO UPDATE SET
         session_id = excluded.session_id,
         updated_at = excluded.updated_at`
    )
    .run(chatId, agentId, sessionId, Date.now())
}

export function clearSession(chatId: string, agentId = 'assistant'): void {
  getDb()
    .prepare('DELETE FROM sessions WHERE chat_id = ? AND agent_id = ?')
    .run(chatId, agentId)
}

// ─── memories ─────────────────────────────────────────────────────────

export interface MemoryRow {
  id: number
  chat_id: string
  agent_id: string
  topic_key: string | null
  content: string
  sector: 'semantic' | 'episodic'
  salience: number
  created_at: number
  accessed_at: number
}

export function insertMemory(
  chatId: string,
  content: string,
  sector: 'semantic' | 'episodic',
  salience = 1.0,
  topicKey: string | null = null,
  agentId = 'assistant'
): number {
  const now = Date.now()
  const info = getDb()
    .prepare(
      `INSERT INTO memories (chat_id, agent_id, topic_key, content, sector, salience, created_at, accessed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(chatId, agentId, topicKey, content, sector, salience, now, now)
  return info.lastInsertRowid as number
}

export function searchMemoriesFts(
  chatId: string,
  query: string,
  limit = 3,
  agentId = 'assistant'
): MemoryRow[] {
  if (!query.trim()) return []
  try {
    return getDb()
      .prepare(
        `SELECT m.* FROM memories m
         JOIN memories_fts f ON f.rowid = m.id
         WHERE m.chat_id = ? AND m.agent_id = ? AND memories_fts MATCH ?
         ORDER BY f.rank
         LIMIT ?`
      )
      .all(chatId, agentId, query, limit) as MemoryRow[]
  } catch {
    return []
  }
}

export function recentMemories(chatId: string, limit = 5, agentId = 'assistant'): MemoryRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM memories WHERE chat_id = ? AND agent_id = ? ORDER BY accessed_at DESC LIMIT ?`
    )
    .all(chatId, agentId, limit) as MemoryRow[]
}

export function touchMemory(id: number): void {
  getDb()
    .prepare(
      `UPDATE memories SET accessed_at = ?, salience = MIN(salience + 0.1, 5.0) WHERE id = ?`
    )
    .run(Date.now(), id)
}

// Decay runs across all agents — global maintenance, no agent filter.
export function decaySweep(): { decayed: number; deleted: number } {
  const db = getDb()
  const cutoff = Date.now() - 24 * 60 * 60 * 1000
  const decayed = db
    .prepare(`UPDATE memories SET salience = salience * 0.98 WHERE created_at < ?`)
    .run(cutoff).changes
  const deleted = db.prepare(`DELETE FROM memories WHERE salience < 0.1`).run().changes
  return { decayed, deleted }
}

export function countMemories(): number {
  const row = getDb().prepare('SELECT COUNT(*) as c FROM memories').get() as { c: number }
  return row.c
}

// ─── scheduled tasks ──────────────────────────────────────────────────

export interface ScheduledTaskRow {
  id: string
  chat_id: string
  agent_id: string
  prompt: string
  schedule: string
  next_run: number
  last_run: number | null
  last_result: string | null
  status: 'active' | 'paused'
  created_at: number
}

export function insertTask(task: ScheduledTaskRow): void {
  getDb()
    .prepare(
      `INSERT INTO scheduled_tasks (id, chat_id, agent_id, prompt, schedule, next_run, last_run, last_result, status, created_at)
       VALUES (@id, @chat_id, @agent_id, @prompt, @schedule, @next_run, @last_run, @last_result, @status, @created_at)`
    )
    .run(task)
}

export function listTasks(): ScheduledTaskRow[] {
  return getDb()
    .prepare('SELECT * FROM scheduled_tasks ORDER BY created_at DESC')
    .all() as ScheduledTaskRow[]
}

export function getDueTasks(now = Date.now()): ScheduledTaskRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM scheduled_tasks WHERE status = 'active' AND next_run <= ?`
    )
    .all(now) as ScheduledTaskRow[]
}

export function updateTaskAfterRun(
  id: string,
  nextRun: number,
  lastResult: string
): void {
  getDb()
    .prepare(
      `UPDATE scheduled_tasks SET next_run = ?, last_run = ?, last_result = ? WHERE id = ?`
    )
    .run(nextRun, Date.now(), lastResult.slice(0, 2000), id)
}

export function setTaskStatus(id: string, status: 'active' | 'paused'): boolean {
  const info = getDb()
    .prepare('UPDATE scheduled_tasks SET status = ? WHERE id = ?')
    .run(status, id)
  return info.changes > 0
}

export function deleteTask(id: string): boolean {
  const info = getDb().prepare('DELETE FROM scheduled_tasks WHERE id = ?').run(id)
  return info.changes > 0
}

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
  db.transaction(() => {
    db.prepare('DELETE FROM asana_tokens').run()
    db.prepare(
      `INSERT INTO asana_tokens (access_token, refresh_token, expires_at, user_gid)
       VALUES (?, ?, ?, ?)`
    ).run(accessToken, refreshToken, expiresAt, userGid)
  })()
}

export function updateAsanaAccessToken(accessToken: string, expiresAt: number): void {
  const info = getDb()
    .prepare(
      `UPDATE asana_tokens
       SET access_token = ?, expires_at = ?
       WHERE id = (SELECT MAX(id) FROM asana_tokens)`
    )
    .run(accessToken, expiresAt)
  if (info.changes === 0) {
    throw new Error('updateAsanaAccessToken: no token row found to update')
  }
}

// ─── asana webhooks ───────────────────────────────────────────────────

export interface AsanaWebhookRow {
  id: string
  resource_gid: string
  secret: string
  active: 0 | 1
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

// Returns secret from any active registered webhook (for event signature verification).
// We register one webhook per project, so any active secret is the right one.
export function getAnyAsanaWebhookSecret(): string | null {
  const row = getDb()
    .prepare("SELECT secret FROM asana_webhooks WHERE active = 1 AND secret != '' ORDER BY created_at DESC LIMIT 1")
    .get() as { secret: string } | undefined
  return row?.secret ?? null
}

// Saves the handshake secret into the most recently created webhook row (placeholder '').
// SQLite does not support ORDER BY/LIMIT in UPDATE, so use a subquery.
export function updateMostRecentWebhookSecret(secret: string): void {
  getDb()
    .prepare(`UPDATE asana_webhooks SET secret = ? WHERE id = (
      SELECT id FROM asana_webhooks WHERE active = 1 AND secret = '' ORDER BY rowid DESC LIMIT 1
    )`)
    .run(secret)
}

// Renames a webhook row id (used to swap placeholder → real GID after API call).
export function updateWebhookId(oldId: string, newId: string): void {
  getDb()
    .prepare('UPDATE asana_webhooks SET id = ? WHERE id = ?')
    .run(newId, oldId)
}

export function listAsanaWebhooks(): AsanaWebhookRow[] {
  return getDb()
    .prepare('SELECT * FROM asana_webhooks WHERE active = 1')
    .all() as AsanaWebhookRow[]
}

export function deactivateAsanaWebhook(id: string): boolean {
  const info = getDb()
    .prepare('UPDATE asana_webhooks SET active = 0 WHERE id = ?')
    .run(id)
  return info.changes > 0
}

export function closeDb(): void {
  if (dbInstance) {
    dbInstance.close()
    dbInstance = null
  }
}

