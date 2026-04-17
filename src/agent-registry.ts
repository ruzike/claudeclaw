import fs from 'node:fs'
import path from 'node:path'
import { AGENTS_DIR, CLAUDE_MD_PATH } from './config.js'
import { logger } from './logger.js'

export interface AgentConfig {
  id: string
  name: string
  soulPath: string
  model: string
  temperature: number
  description: string
}

export const DEFAULT_AGENT_ID = 'assistant'

const DEFAULT_MODEL = 'claude-opus-4-7'
const DEFAULT_TEMPERATURE = 1.0

// Human-readable display names for known agents
const AGENT_NAMES: Record<string, string> = {
  'assistant':       'Личный Ассистент',
  'ops-coordinator': 'Операционный Координатор',
  'qc-officer':      'ОКК Контролёр',
  'strategist':      'Стратег',
  'systems':         'Внедренец-Системщик',
  'finance':         'Финансовый Аналитик',
  'hr':              'HR & Рекрутер',
  'sales':           'Продажный Эксперт',
}

let registryCache: Map<string, AgentConfig> | null = null

// Scan agents/ directory and build registry from subdirectories that contain SOUL.md.
// Directories starting with '_' (e.g. _template) are skipped.
export function loadAgentRegistry(): Map<string, AgentConfig> {
  if (registryCache) return registryCache

  const registry = new Map<string, AgentConfig>()

  if (!fs.existsSync(AGENTS_DIR)) {
    logger.warn({ agentsDir: AGENTS_DIR }, 'agents directory not found, registry is empty')
    registryCache = registry
    return registry
  }

  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(AGENTS_DIR, { withFileTypes: true })
  } catch (err) {
    logger.error({ err, agentsDir: AGENTS_DIR }, 'failed to read agents directory')
    registryCache = registry
    return registry
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    if (entry.name.startsWith('_')) continue // skip _template and similar

    const agentId = entry.name
    const soulPath = path.join(AGENTS_DIR, agentId, 'SOUL.md')
    const hasSoul = fs.existsSync(soulPath)

    const config: AgentConfig = {
      id: agentId,
      name: AGENT_NAMES[agentId] ?? agentId,
      soulPath,
      model: DEFAULT_MODEL,
      temperature: DEFAULT_TEMPERATURE,
      description: '',
    }

    registry.set(agentId, config)
    logger.debug({ agentId, hasSoul }, 'agent registered')
  }

  logger.info(
    { count: registry.size, agents: [...registry.keys()] },
    'agent registry loaded'
  )
  registryCache = registry
  return registry
}

// Returns config for the given agent ID, or undefined if not found.
export function getAgent(agentId: string = DEFAULT_AGENT_ID): AgentConfig | undefined {
  return loadAgentRegistry().get(agentId)
}

// Returns all registered agents (excludes _template entries).
export function listAgents(): AgentConfig[] {
  return [...loadAgentRegistry().values()]
}

// Invalidate cache — useful after adding new agent directories at runtime.
export function reloadRegistry(): void {
  registryCache = null
  loadAgentRegistry()
}

// Load the personality prompt for an agent.
// Falls back to CLAUDE.md if the agent's SOUL.md is missing or unreadable.
export function loadSoulMd(agentId: string = DEFAULT_AGENT_ID): string {
  const agent = getAgent(agentId)

  if (agent) {
    if (fs.existsSync(agent.soulPath)) {
      try {
        const content = fs.readFileSync(agent.soulPath, 'utf8')
        if (content.trim()) {
          logger.debug({ agentId, soulPath: agent.soulPath }, 'loaded SOUL.md')
          return content
        }
      } catch (err) {
        logger.warn({ err, agentId, soulPath: agent.soulPath }, 'failed to read SOUL.md')
      }
    } else {
      logger.debug({ agentId }, 'SOUL.md not found, falling back to CLAUDE.md')
    }
  } else {
    logger.warn({ agentId }, 'unknown agent ID, falling back to CLAUDE.md')
  }

  // Fallback
  try {
    return fs.readFileSync(CLAUDE_MD_PATH, 'utf8')
  } catch {
    return ''
  }
}
