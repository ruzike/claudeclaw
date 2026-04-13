import {
  insertMemory,
  searchMemoriesFts,
  recentMemories,
  touchMemory,
  decaySweep,
  type MemoryRow,
} from './db.js'
import { logger } from './logger.js'

const SEMANTIC_REGEX = /\b(my|i am|i'?m|i prefer|remember|always|never|i like|i work)\b/i

function sanitizeFtsQuery(input: string): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 6)
  if (cleaned.length === 0) return ''
  return cleaned.map((w) => `${w}*`).join(' OR ')
}

// Build memory context for an agent. FTS search + recent memories are both
// scoped to the given agentId so agents don't bleed into each other's memory.
export async function buildMemoryContext(
  chatId: string,
  userMessage: string,
  agentId = 'assistant'
): Promise<string> {
  const ftsQuery = sanitizeFtsQuery(userMessage)
  const hits = ftsQuery ? searchMemoriesFts(chatId, ftsQuery, 3, agentId) : []
  const recent = recentMemories(chatId, 5, agentId)

  const seen = new Set<number>()
  const merged: MemoryRow[] = []
  for (const m of [...hits, ...recent]) {
    if (seen.has(m.id)) continue
    seen.add(m.id)
    merged.push(m)
  }

  if (merged.length === 0) return ''

  for (const m of merged) touchMemory(m.id)

  const lines = merged.map((m) => `- ${m.content} (${m.sector})`)
  return `[Memory context]\n${lines.join('\n')}\n`
}

// Save a conversation turn scoped to the given agentId.
export async function saveConversationTurn(
  chatId: string,
  userMsg: string,
  assistantMsg: string,
  agentId = 'assistant'
): Promise<void> {
  if (!userMsg || userMsg.length <= 20) return
  if (userMsg.startsWith('/')) return

  const isSemantic = SEMANTIC_REGEX.test(userMsg)
  const sector = isSemantic ? 'semantic' : 'episodic'
  const salience = isSemantic ? 2.0 : 1.0

  const content = `User: ${userMsg.slice(0, 500)}\nAssistant: ${assistantMsg.slice(0, 800)}`
  insertMemory(chatId, content, sector, salience, null, agentId)
}

// Global decay — runs across all agents, no filter needed.
export function runDecaySweep(): void {
  const { decayed, deleted } = decaySweep()
  if (decayed || deleted) {
    logger.info({ decayed, deleted }, 'memory decay sweep complete')
  }
}
