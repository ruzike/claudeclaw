import path from 'node:path'
import { readEnvFile, PROJECT_ROOT } from './env.js'

const env = readEnvFile()

export const TELEGRAM_BOT_TOKEN = env['TELEGRAM_BOT_TOKEN'] ?? ''
export const ALLOWED_CHAT_ID = env['ALLOWED_CHAT_ID'] ?? ''
export const GROQ_API_KEY = env['GROQ_API_KEY'] ?? ''
export const LOG_LEVEL = env['LOG_LEVEL'] ?? 'info'

export { PROJECT_ROOT }
export const STORE_DIR = path.join(PROJECT_ROOT, 'store')
export const UPLOADS_DIR = path.join(PROJECT_ROOT, 'workspace', 'uploads')
export const DB_PATH = path.join(STORE_DIR, 'claudeclaw.db')
export const PID_FILE = path.join(STORE_DIR, 'claudeclaw.pid')
export const CLAUDE_MD_PATH = path.join(PROJECT_ROOT, 'CLAUDE.md')
export const AGENTS_DIR = path.join(PROJECT_ROOT, 'agents')

export const MAX_MESSAGE_LENGTH = 4096
export const TYPING_REFRESH_MS = 4000

export const ASANA_CLIENT_ID      = env['ASANA_CLIENT_ID']      ?? ''
export const ASANA_CLIENT_SECRET  = env['ASANA_CLIENT_SECRET']  ?? ''
export const ASANA_REDIRECT_URI   = env['ASANA_REDIRECT_URI']   ?? ''
export const ASANA_WEBHOOK_PORT   = Number(env['ASANA_WEBHOOK_PORT'] ?? '3456')
// Public base URL for Asana webhook target (must be reachable by Asana servers).
// Example: http://62.238.4.201:3456
export const ASANA_WEBHOOK_TARGET = env['ASANA_WEBHOOK_TARGET'] ?? ''

// Comma-separated list of Asana project GIDs to expose to agents
export const ASANA_PROJECT_IDS: string[] = (env['ASANA_PROJECT_IDS'] ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean)

export function requireTelegramToken(): string {
  if (!TELEGRAM_BOT_TOKEN) {
    throw new Error(
      'TELEGRAM_BOT_TOKEN is not set. Run `npm run setup` or add it to .env manually.'
    )
  }
  return TELEGRAM_BOT_TOKEN
}
