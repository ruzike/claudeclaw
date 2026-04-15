import { query } from '@anthropic-ai/claude-agent-sdk'
import { PROJECT_ROOT, TYPING_REFRESH_MS } from './config.js'
import { loadSoulMd, DEFAULT_AGENT_ID } from './agent-registry.js'
import { logger } from './logger.js'
import { buildAsanaContext } from './asana-tools.js'

export interface AgentResult {
  text: string | null
  newSessionId?: string
}

async function buildMessage(userMessage: string, agentId: string): Promise<string> {
  const soul     = loadSoulMd(agentId)
  const asanaCtx = await buildAsanaContext()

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

export async function runAgent(
  message: string,
  sessionId?: string,
  onTyping?: () => void,
  agentId: string = DEFAULT_AGENT_ID
): Promise<AgentResult> {
  logger.info({ agentId }, 'running agent')
  const prompt = await buildMessage(message, agentId)

  let typingTimer: NodeJS.Timeout | null = null
  if (onTyping) {
    onTyping()
    typingTimer = setInterval(() => {
      try {
        onTyping()
      } catch {
        /* ignore */
      }
    }, TYPING_REFRESH_MS)
  }

  let text: string | null = null
  let newSessionId: string | undefined

  try {
    const iterator = query({
      prompt,
      options: {
        cwd: PROJECT_ROOT,
        resume: sessionId,
        settingSources: ['project', 'user'],
        permissionMode: 'bypassPermissions',
      },
    })

    for await (const event of iterator) {
      if (event.type === 'system' && (event as { subtype?: string }).subtype === 'init') {
        const sid = (event as { session_id?: string }).session_id
        if (sid) newSessionId = sid
        continue
      }
      if (event.type === 'result') {
        const ev = event as {
          result?: string
          is_error?: boolean
          subtype?: string
        }
        text = typeof ev.result === 'string' ? ev.result : null
        if (ev.is_error) {
          logger.warn({ subtype: ev.subtype }, 'agent returned error result')
        }
      }
    }
  } catch (err) {
    logger.error({ err }, 'runAgent failed')
    throw err
  } finally {
    if (typingTimer) clearInterval(typingTimer)
  }

  return { text, newSessionId }
}
