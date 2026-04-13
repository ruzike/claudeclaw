import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import readline from 'node:readline'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import https from 'node:https'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PROJECT_ROOT = path.resolve(__dirname, '..')
const ENV_PATH = path.join(PROJECT_ROOT, '.env')
const CLAUDE_MD_PATH = path.join(PROJECT_ROOT, 'CLAUDE.md')

// ─── ANSI colors ──────────────────────────────────────────────────────
const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  cyan: '\x1b[36m',
  magenta: '\x1b[35m',
}
const ok = (s: string): string => `${C.green}✓${C.reset} ${s}`
const warn = (s: string): string => `${C.yellow}⚠${C.reset} ${s}`
const err = (s: string): string => `${C.red}✗${C.reset} ${s}`
const step = (s: string): string => `${C.cyan}▸${C.reset} ${s}`

const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
function ask(prompt: string): Promise<string> {
  return new Promise((resolve) => rl.question(prompt, (answer) => resolve(answer)))
}

function printBanner(): void {
  const bannerPath = path.join(PROJECT_ROOT, 'banner.txt')
  if (fs.existsSync(bannerPath)) {
    process.stdout.write(fs.readFileSync(bannerPath, 'utf8') + '\n')
  } else {
    console.log(`\n${C.bold}${C.magenta}ClaudeClaw Setup${C.reset}\n`)
  }
}

// ─── .env helpers ─────────────────────────────────────────────────────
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

function writeEnv(values: Record<string, string>): void {
  const merged = { ...readEnv(), ...values }
  const lines: string[] = []
  for (const [k, v] of Object.entries(merged)) {
    const needs = /\s|["']/.test(v)
    lines.push(needs ? `${k}="${v.replace(/"/g, '\\"')}"` : `${k}=${v}`)
  }
  fs.writeFileSync(ENV_PATH, lines.join('\n') + '\n', 'utf8')
}

// ─── checks ───────────────────────────────────────────────────────────
function checkNode(): boolean {
  const major = Number(process.versions.node.split('.')[0])
  if (major < 20) {
    console.log(err(`Node ${process.versions.node} — need >= 20`))
    return false
  }
  console.log(ok(`Node ${process.versions.node}`))
  return true
}

function checkClaude(): boolean {
  const r = spawnSync('claude', ['--version'], { encoding: 'utf8' })
  if (r.status !== 0) {
    console.log(err('claude CLI not found in PATH'))
    console.log(
      `  Install: https://docs.anthropic.com/claude/docs/claude-code and run \`claude login\``
    )
    return false
  }
  console.log(ok(`claude CLI: ${(r.stdout || '').trim()}`))
  return true
}

function build(): boolean {
  console.log(step('Running `npm run build`...'))
  const r = spawnSync('npm', ['run', 'build'], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
  })
  if (r.status !== 0) {
    console.log(err('build failed'))
    return false
  }
  console.log(ok('build ok'))
  return true
}

// ─── Telegram token test ──────────────────────────────────────────────
function testTelegramToken(token: string): Promise<{ ok: boolean; username?: string }> {
  return new Promise((resolve) => {
    https
      .get(`https://api.telegram.org/bot${token}/getMe`, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c) => chunks.push(c as Buffer))
        res.on('end', () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
            if (parsed.ok) resolve({ ok: true, username: parsed.result?.username })
            else resolve({ ok: false })
          } catch {
            resolve({ ok: false })
          }
        })
      })
      .on('error', () => resolve({ ok: false }))
  })
}

// ─── service install ──────────────────────────────────────────────────
function installLaunchd(): void {
  const plistPath = path.join(
    os.homedir(),
    'Library',
    'LaunchAgents',
    'com.claudeclaw.app.plist'
  )
  const nodeBin = process.execPath
  const entry = path.join(PROJECT_ROOT, 'dist', 'index.js')
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.claudeclaw.app</string>
  <key>ProgramArguments</key>
  <array>
    <string>${nodeBin}</string>
    <string>${entry}</string>
  </array>
  <key>WorkingDirectory</key><string>${PROJECT_ROOT}</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>/tmp/claudeclaw.log</string>
  <key>StandardErrorPath</key><string>/tmp/claudeclaw.log</string>
</dict>
</plist>
`
  fs.mkdirSync(path.dirname(plistPath), { recursive: true })
  fs.writeFileSync(plistPath, plist, 'utf8')
  spawnSync('launchctl', ['unload', plistPath], { stdio: 'ignore' })
  const r = spawnSync('launchctl', ['load', plistPath], { stdio: 'inherit' })
  if (r.status === 0) {
    console.log(ok(`launchd service installed at ${plistPath}`))
    console.log(`  logs: ${C.dim}/tmp/claudeclaw.log${C.reset}`)
  } else {
    console.log(warn('launchctl load failed — you can load it manually'))
  }
}

function installSystemd(): void {
  const unitDir = path.join(os.homedir(), '.config', 'systemd', 'user')
  const unitPath = path.join(unitDir, 'claudeclaw.service')
  const nodeBin = process.execPath
  const entry = path.join(PROJECT_ROOT, 'dist', 'index.js')
  const unit = `[Unit]
Description=ClaudeClaw personal AI assistant
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${PROJECT_ROOT}
ExecStart=${nodeBin} ${entry}
Restart=on-failure
RestartSec=5
StandardOutput=append:/tmp/claudeclaw.log
StandardError=append:/tmp/claudeclaw.log

[Install]
WantedBy=default.target
`
  fs.mkdirSync(unitDir, { recursive: true })
  fs.writeFileSync(unitPath, unit, 'utf8')
  spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'inherit' })
  spawnSync('systemctl', ['--user', 'enable', 'claudeclaw.service'], { stdio: 'inherit' })
  const r = spawnSync('systemctl', ['--user', 'restart', 'claudeclaw.service'], {
    stdio: 'inherit',
  })
  if (r.status === 0) {
    console.log(ok(`systemd user service installed at ${unitPath}`))
    console.log(`  status: ${C.dim}systemctl --user status claudeclaw${C.reset}`)
    console.log(`  logs:   ${C.dim}/tmp/claudeclaw.log${C.reset}`)
  } else {
    console.log(warn('systemctl restart failed — check `systemctl --user status claudeclaw`'))
  }
}

function installService(): void {
  console.log(step('Installing as background service...'))
  if (process.platform === 'darwin') installLaunchd()
  else if (process.platform === 'linux') installSystemd()
  else {
    console.log(warn(`Unsupported platform: ${process.platform}`))
    console.log('  Use PM2 manually: `npm install -g pm2 && pm2 start dist/index.js --name claudeclaw`')
  }
}

// ─── main ─────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  printBanner()
  console.log(`${C.bold}Let's get ClaudeClaw running.${C.reset}\n`)

  if (!checkNode()) process.exit(1)
  if (!checkClaude()) process.exit(1)

  console.log()
  if (!build()) process.exit(1)

  console.log()
  const existing = readEnv()
  const values: Record<string, string> = { ...existing }

  // Telegram token
  console.log(step('Telegram bot token'))
  console.log(
    `  ${C.dim}Get one from @BotFather on Telegram: send /newbot, follow the prompts.${C.reset}`
  )
  const tokenDefault = existing.TELEGRAM_BOT_TOKEN
    ? ` [${existing.TELEGRAM_BOT_TOKEN.slice(0, 10)}...]`
    : ''
  const token = (await ask(`  TELEGRAM_BOT_TOKEN${tokenDefault}: `)).trim() || existing.TELEGRAM_BOT_TOKEN || ''
  if (!token) {
    console.log(err('Token required. Aborting.'))
    process.exit(1)
  }
  const tokenTest = await testTelegramToken(token)
  if (!tokenTest.ok) {
    console.log(err('Telegram rejected that token. Aborting.'))
    process.exit(1)
  }
  console.log(ok(`Token valid (@${tokenTest.username})`))
  values.TELEGRAM_BOT_TOKEN = token

  // Groq key
  console.log()
  console.log(step('Groq API key (voice transcription)'))
  console.log(
    `  ${C.dim}Free tier at https://console.groq.com — press Enter to skip.${C.reset}`
  )
  const groqDefault = existing.GROQ_API_KEY ? ' [set]' : ''
  const groq = (await ask(`  GROQ_API_KEY${groqDefault}: `)).trim()
  if (groq) values.GROQ_API_KEY = groq
  else if (existing.GROQ_API_KEY) values.GROQ_API_KEY = existing.GROQ_API_KEY

  if (!values.LOG_LEVEL) values.LOG_LEVEL = 'info'

  writeEnv(values)
  console.log(ok(`Wrote .env`))

  // CLAUDE.md personalization
  console.log()
  console.log(step('Personalize CLAUDE.md'))
  const edit = (await ask(`  Open in $EDITOR now? [Y/n]: `)).trim().toLowerCase()
  if (edit !== 'n' && edit !== 'no') {
    const editor = process.env.EDITOR || (process.platform === 'darwin' ? 'nano' : 'nano')
    spawnSync(editor, [CLAUDE_MD_PATH], { stdio: 'inherit' })
  }

  // Service
  console.log()
  const svc = (await ask(`  Install as auto-start background service? [Y/n]: `))
    .trim()
    .toLowerCase()
  if (svc !== 'n' && svc !== 'no') installService()

  // Chat ID
  console.log()
  console.log(step('Get your chat ID'))
  if (!existing.ALLOWED_CHAT_ID) {
    console.log(`  1. Open Telegram and find your bot (@${tokenTest.username})`)
    console.log(`  2. Send /chatid`)
    console.log(`  3. The bot will reply with your chat ID`)
    const cid = (await ask(`  Paste chat ID here (or press Enter to skip): `)).trim()
    if (cid) {
      writeEnv({ ALLOWED_CHAT_ID: cid })
      console.log(ok(`ALLOWED_CHAT_ID set to ${cid}`))
      if (process.platform === 'darwin') {
        spawnSync('launchctl', ['kickstart', '-k', `gui/${process.getuid?.()}/com.claudeclaw.app`])
      } else if (process.platform === 'linux') {
        spawnSync('systemctl', ['--user', 'restart', 'claudeclaw.service'])
      }
    }
  } else {
    console.log(ok(`ALLOWED_CHAT_ID already set: ${existing.ALLOWED_CHAT_ID}`))
  }

  console.log()
  console.log(`${C.bold}${C.green}Setup complete.${C.reset}\n`)
  console.log('Next steps:')
  console.log(`  ${C.dim}•${C.reset} Send your bot a message on Telegram`)
  console.log(`  ${C.dim}•${C.reset} Run \`npm run status\` any time to check health`)
  console.log(`  ${C.dim}•${C.reset} Schedule a task:`)
  console.log(
    `    ${C.dim}node dist/schedule-cli.js create "Daily briefing" "0 9 * * *" YOUR_CHAT_ID${C.reset}`
  )
  console.log()

  rl.close()
}

main().catch((e) => {
  console.error(err((e as Error).message))
  rl.close()
  process.exit(1)
})
