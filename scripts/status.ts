import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PROJECT_ROOT = path.resolve(__dirname, '..')
const ENV_PATH = path.join(PROJECT_ROOT, '.env')
const DB_PATH = path.join(PROJECT_ROOT, 'store', 'claudeclaw.db')
const PID_FILE = path.join(PROJECT_ROOT, 'store', 'claudeclaw.pid')

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
}
const ok = (s: string): string => `${C.green}✓${C.reset} ${s}`
const warn = (s: string): string => `${C.yellow}⚠${C.reset} ${s}`
const err = (s: string): string => `${C.red}✗${C.reset} ${s}`

function readEnv(): Record<string, string> {
  if (!fs.existsSync(ENV_PATH)) return {}
  const out: Record<string, string> = {}
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#')) continue
    const eq = t.indexOf('=')
    if (eq === -1) continue
    let v = t.slice(eq + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1)
    }
    out[t.slice(0, eq).trim()] = v
  }
  return out
}

function testTelegram(token: string): Promise<boolean> {
  return new Promise((resolve) => {
    https
      .get(`https://api.telegram.org/bot${token}/getMe`, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c as Buffer))
        res.on('end', () => {
          try {
            const j = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            resolve(Boolean(j.ok))
          } catch {
            resolve(false)
          }
        })
      })
      .on('error', () => resolve(false))
  })
}

async function main(): Promise<void> {
  console.log(`${C.bold}${C.cyan}ClaudeClaw status${C.reset}\n`)

  // Node
  const major = Number(process.versions.node.split('.')[0])
  console.log(major >= 20 ? ok(`Node ${process.versions.node}`) : err(`Node ${process.versions.node} (need >=20)`))

  // claude CLI
  const c = spawnSync('claude', ['--version'], { encoding: 'utf8' })
  console.log(c.status === 0 ? ok(`claude CLI: ${(c.stdout || '').trim()}`) : err('claude CLI not found'))

  const env = readEnv()

  // Telegram token
  if (!env.TELEGRAM_BOT_TOKEN) {
    console.log(err('TELEGRAM_BOT_TOKEN not set'))
  } else {
    const valid = await testTelegram(env.TELEGRAM_BOT_TOKEN)
    console.log(valid ? ok('Telegram token valid') : err('Telegram token rejected'))
  }

  // Chat ID
  console.log(env.ALLOWED_CHAT_ID ? ok(`ALLOWED_CHAT_ID: ${env.ALLOWED_CHAT_ID}`) : warn('ALLOWED_CHAT_ID not set (first-run mode, anyone can message)'))

  // Groq
  console.log(env.GROQ_API_KEY ? ok('Groq key set (voice STT enabled)') : warn('Groq key not set (no voice transcription)'))

  // DB
  if (fs.existsSync(DB_PATH)) {
    const size = fs.statSync(DB_PATH).size
    console.log(ok(`Database: ${DB_PATH} (${Math.round(size / 1024)} KB)`))
  } else {
    console.log(warn(`Database not yet created at ${DB_PATH}`))
  }

  // PID / running
  if (fs.existsSync(PID_FILE)) {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8').trim())
    try {
      process.kill(pid, 0)
      console.log(ok(`Process running (PID ${pid})`))
    } catch {
      console.log(warn(`PID file stale (${pid} not alive)`))
    }
  } else {
    console.log(warn('No PID file — bot not running'))
  }

  // Service
  if (process.platform === 'darwin') {
    const r = spawnSync('launchctl', ['list', 'com.claudeclaw.app'], { encoding: 'utf8' })
    console.log(r.status === 0 ? ok('launchd service loaded') : warn('launchd service not loaded'))
  } else if (process.platform === 'linux') {
    const r = spawnSync('systemctl', ['--user', 'is-active', 'claudeclaw.service'], {
      encoding: 'utf8',
    })
    const state = (r.stdout || '').trim()
    console.log(state === 'active' ? ok('systemd service active') : warn(`systemd service: ${state || 'unknown'}`))
  }

  console.log()
}

main().catch((e) => {
  console.error(err((e as Error).message))
  process.exit(1)
})
