import { getDb } from './db.js'
import { DEFAULT_AGENT_ID } from './agent-registry.js'
import { logger } from './logger.js'

// In-memory cache: chatId → agentId. Avoids a DB hit on every message.
const routingCache = new Map<string, string>()
let tableReady = false

function ensureTable(): void {
  if (tableReady) return
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS chat_routing (
      chat_id    TEXT PRIMARY KEY,
      agent_id   TEXT NOT NULL DEFAULT 'assistant',
      updated_at INTEGER NOT NULL
    );
  `)
  tableReady = true
}

// Returns the currently active agent for a chat.
// Falls back to DEFAULT_AGENT_ID ('assistant') if no routing record exists.
export function getActiveAgent(chatId: string): string {
  const cached = routingCache.get(chatId)
  if (cached !== undefined) return cached

  ensureTable()
  const row = getDb()
    .prepare('SELECT agent_id FROM chat_routing WHERE chat_id = ?')
    .get(chatId) as { agent_id: string } | undefined

  const agentId = row?.agent_id ?? DEFAULT_AGENT_ID
  routingCache.set(chatId, agentId)
  return agentId
}

// Switches the active agent for a chat and persists the choice.
export function setActiveAgent(chatId: string, agentId: string): void {
  ensureTable()
  routingCache.set(chatId, agentId)
  getDb()
    .prepare(
      `INSERT INTO chat_routing (chat_id, agent_id, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(chat_id) DO UPDATE SET
         agent_id   = excluded.agent_id,
         updated_at = excluded.updated_at`
    )
    .run(chatId, agentId, Date.now())
  logger.info({ chatId, agentId }, 'active agent switched')
}
