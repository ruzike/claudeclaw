import cronParser from 'cron-parser'
import {
  getDueTasks,
  updateTaskAfterRun,
  type ScheduledTaskRow,
} from './db.js'
import { runAgent } from './agent.js'
import { getAgent } from './agent-registry.js'
import { logger } from './logger.js'

const { parseExpression } = cronParser as unknown as {
  parseExpression: (expr: string) => { next: () => { getTime: () => number } }
}

export type Sender = (chatId: string, text: string) => Promise<void>

const POLL_INTERVAL_MS = 60_000
let pollTimer: NodeJS.Timeout | null = null
let activeSender: Sender | null = null

export function computeNextRun(cronExpression: string): number {
  const interval = parseExpression(cronExpression)
  return interval.next().getTime()
}

export function validateCron(cronExpression: string): boolean {
  try {
    parseExpression(cronExpression)
    return true
  } catch {
    return false
  }
}

async function executeTask(task: ScheduledTaskRow, send: Sender): Promise<void> {
  const agentId = task.agent_id ?? 'assistant'
  const agentName = getAgent(agentId)?.name ?? agentId
  logger.info({ id: task.id, chat: task.chat_id, agentId }, 'running scheduled task')
  try {
    await send(task.chat_id, `⏰ ${agentName} выполняет: ${task.prompt.slice(0, 80)}`)
    const { text } = await runAgent(task.prompt, undefined, undefined, agentId)
    const result = text ?? '(no output)'
    await send(task.chat_id, result)
    const nextRun = computeNextRun(task.schedule)
    updateTaskAfterRun(task.id, nextRun, result)
  } catch (err) {
    logger.error({ err, id: task.id, agentId }, 'scheduled task failed')
    try {
      await send(task.chat_id, `⚠️ Scheduled task failed: ${(err as Error).message}`)
    } catch {
      /* ignore */
    }
    try {
      const nextRun = computeNextRun(task.schedule)
      updateTaskAfterRun(task.id, nextRun, `ERROR: ${(err as Error).message}`)
    } catch {
      /* ignore */
    }
  }
}

export async function runDueTasks(): Promise<void> {
  if (!activeSender) return
  const due = getDueTasks()
  for (const task of due) {
    await executeTask(task, activeSender)
  }
}

export function initScheduler(send: Sender): void {
  activeSender = send
  if (pollTimer) return
  pollTimer = setInterval(() => {
    runDueTasks().catch((err) => logger.error({ err }, 'scheduler tick failed'))
  }, POLL_INTERVAL_MS)
  logger.info('scheduler started')
}

export function stopScheduler(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  activeSender = null
}
