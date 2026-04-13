# ClaudeClaw Source Audit
**Date:** 2026-04-13  
**Source:** /home/claw/claudeclaw/src/  
**Status:** Read-only audit, no changes made

---

## 13. package.json

```json
{
  "name": "claudeclaw",
  "version": "1.0.0",
  "type": "module",
  "description": "Personal AI assistant — Telegram remote control for Claude Code running on your machine",
  "scripts": {
    "build": "tsc",
    "start": "node dist/index.js",
    "dev": "tsx src/index.ts",
    "setup": "tsx scripts/setup.ts",
    "status": "tsx scripts/status.ts",
    "schedule": "node dist/schedule-cli.js",
    "test": "vitest run",
    "typecheck": "tsc --noEmit"
  },
  "engines": { "node": ">=20" },
  "dependencies": {
    "@anthropic-ai/claude-agent-sdk": "^0.1.0",
    "better-sqlite3": "^11.3.0",
    "cron-parser": "^4.9.0",
    "grammy": "^1.30.0",
    "pino": "^9.5.0",
    "pino-pretty": "^11.3.0"
  },
  "devDependencies": {
    "@types/better-sqlite3": "^7.6.11",
    "@types/node": "^22.9.0",
    "tsx": "^4.19.2",
    "typescript": "^5.6.3",
    "vitest": "^2.1.5"
  }
}
```

## 14. tsconfig.json

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "resolveJsonModule": true,
    "forceConsistentCasingInFileNames": true,
    "declaration": false,
    "sourceMap": false
  },
  "include": ["src/**/*"],
  "exclude": ["node_modules", "dist", "scripts", "**/*.test.ts"]
}
```

## 15. .env (keys hidden)

```
TELEGRAM_BOT_TOKEN=[HIDDEN]
ALLOWED_CHAT_ID=[HIDDEN]
GROQ_API_KEY=[HIDDEN]
```

Note: No `ANTHROPIC_API_KEY` — agent runs via Claude CLI OAuth subprocess.

---

## 16. store/ directory

```
total 1092
-rw-r--r--  claudeclaw.db      61440  Apr 13 11:07  (base DB)
-rw-r--r--  claudeclaw.db-shm  32768  Apr 13 11:34  (WAL shared memory)
-rw-r--r--  claudeclaw.db-wal  1009432 Apr 13 11:33  (WAL log — active writes)
-rw-r--r--  claudeclaw.pid     5      Apr 13 11:07
```

WAL is ~1 MB — active writes happening. DB is live.

## 17. workspace/ directory

```
workspace/
└── uploads/    (empty — no uploaded files currently)
```

---

## 1. src/index.ts

Entry point. Startup sequence:
1. Print banner (banner.txt if exists)
2. Check TELEGRAM_BOT_TOKEN
3. Acquire PID lock (kills existing instance if alive)
4. `initDatabase()`
5. `runDecaySweep()` + daily decay interval
6. `cleanupOldUploads()`
7. `createBot()`
8. `initScheduler()` with Telegram sender callback
9. Graceful shutdown on SIGINT/SIGTERM

```typescript
import fs from 'node:fs'
import path from 'node:path'
import { PID_FILE, STORE_DIR, UPLOADS_DIR, TELEGRAM_BOT_TOKEN } from './config.js'
import { initDatabase, closeDb } from './db.js'
import { runDecaySweep } from './memory.js'
import { cleanupOldUploads } from './media.js'
import { createBot, sendTelegramMessage } from './bot.js'
import { initScheduler, stopScheduler } from './scheduler.js'
import { logger } from './logger.js'

function ensureDirs(): void {
  for (const d of [STORE_DIR, UPLOADS_DIR]) {
    if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true })
  }
}

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch { return false }
}

function acquireLock(): void {
  ensureDirs()
  if (fs.existsSync(PID_FILE)) {
    const raw = fs.readFileSync(PID_FILE, 'utf8').trim()
    const oldPid = Number(raw)
    if (oldPid && oldPid !== process.pid && processAlive(oldPid)) {
      logger.warn({ oldPid }, 'killing existing ClaudeClaw instance')
      try { process.kill(oldPid, 'SIGTERM') } catch { /* ignore */ }
    }
  }
  fs.writeFileSync(PID_FILE, String(process.pid), 'utf8')
}

function releaseLock(): void {
  try { if (fs.existsSync(PID_FILE)) fs.unlinkSync(PID_FILE) } catch { /* ignore */ }
}

function printBanner(): void {
  const bannerPath = path.join(STORE_DIR, '..', 'banner.txt')
  if (fs.existsSync(bannerPath)) process.stdout.write(fs.readFileSync(bannerPath, 'utf8') + '\n')
  else process.stdout.write('\nClaudeClaw — starting up\n\n')
}

async function main(): Promise<void> {
  printBanner()
  if (!TELEGRAM_BOT_TOKEN) {
    console.error('✗ TELEGRAM_BOT_TOKEN is not set.\n  Run `npm run setup` or add it to .env.')
    process.exit(1)
  }
  acquireLock()
  initDatabase()
  runDecaySweep()
  const decayTimer = setInterval(runDecaySweep, 24 * 60 * 60 * 1000)
  cleanupOldUploads()
  const bot = createBot()
  initScheduler(async (chatId, text) => { await sendTelegramMessage(chatId, text) })
  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'shutting down')
    clearInterval(decayTimer)
    stopScheduler()
    bot.stop().catch(() => {}).finally(() => { closeDb(); releaseLock(); process.exit(0) })
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('uncaughtException', (err) => { logger.error({ err }, 'uncaught exception') })
  process.on('unhandledRejection', (err) => { logger.error({ err }, 'unhandled rejection') })
  logger.info('ClaudeClaw running — press Ctrl+C to stop')
  await bot.start({
    onStart: (info) => logger.info({ username: info.username }, 'telegram bot ready'),
  })
}

main().catch((err) => { logger.error({ err }, 'fatal startup error'); releaseLock(); process.exit(1) })
```

---

## 2. src/agent.ts

Core agent runner. Uses `@anthropic-ai/claude-agent-sdk` `query()`.

Key behavior:
- Reads `CLAUDE.md` and prepends it as identity/personality to every prompt
- Uses `permissionMode: 'bypassPermissions'`
- `settingSources: ['project', 'user']`
- Streams events, captures `result` event text and `session_id` from `system/init`
- Sends typing action every `TYPING_REFRESH_MS` (4000ms) while running

```typescript
import fs from 'node:fs'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { PROJECT_ROOT, CLAUDE_MD_PATH, TYPING_REFRESH_MS } from './config.js'
import { logger } from './logger.js'

export interface AgentResult {
  text: string | null
  newSessionId?: string
}

function loadClaudeMd(): string {
  try { return fs.readFileSync(CLAUDE_MD_PATH, 'utf8') } catch { return '' }
}

function buildMessage(userMessage: string): string {
  const md = loadClaudeMd()
  if (!md.trim()) return userMessage
  return (
    'You MUST follow these instructions at all times, this is your identity and personality:\n\n' +
    md + '\n\n---\nUser message:\n' + userMessage
  )
}

export async function runAgent(
  message: string,
  sessionId?: string,
  onTyping?: () => void
): Promise<AgentResult> {
  const prompt = buildMessage(message)
  let typingTimer: NodeJS.Timeout | null = null
  if (onTyping) {
    onTyping()
    typingTimer = setInterval(() => { try { onTyping() } catch { /* ignore */ } }, TYPING_REFRESH_MS)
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
      if (event.type === 'system' && (event as any).subtype === 'init') {
        const sid = (event as any).session_id
        if (sid) newSessionId = sid
        continue
      }
      if (event.type === 'result') {
        const ev = event as { result?: string; is_error?: boolean; subtype?: string }
        text = typeof ev.result === 'string' ? ev.result : null
        if (ev.is_error) logger.warn({ subtype: ev.subtype }, 'agent returned error result')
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
```

---

## 3. src/bot.ts

Telegram bot (grammy). Handlers:

| Handler | Behavior |
|---------|---------|
| `/start` | Welcome message with command list |
| `/chatid` | Reply with chat ID |
| `/newchat` | `clearSession()` |
| `/forget` | `clearSession()` (alias) |
| `message:voice` | Download → Groq transcription → `handleMessage()` |
| `message:photo` | Download → `buildPhotoMessage()` → `handleMessage()` |
| `message:document` | Download → `buildDocumentMessage()` → `handleMessage()` |
| `message:text` | `handleMessage()` directly |

`handleMessage()` flow:
1. `buildMemoryContext()` — FTS5 search + recent memories
2. Prepend memory context to raw message
3. Get `sessionId` from DB
4. `runAgent(fullMessage, sessionId, onTyping)`
5. `setSession()` if new session ID
6. `saveConversationTurn()` to memory
7. `formatForTelegram()` + `splitMessage()` → reply chunks

`formatForTelegram()`: Markdown → Telegram HTML (bold, italic, code, pre, links, checkboxes).

```typescript
// [full 229-line file — see /home/claw/claudeclaw/src/bot.ts]
```

---

## 4. src/config.ts

Central config. Reads `.env` via `readEnvFile()`, exports constants:

```typescript
export const TELEGRAM_BOT_TOKEN = env['TELEGRAM_BOT_TOKEN'] ?? ''
export const ALLOWED_CHAT_ID    = env['ALLOWED_CHAT_ID'] ?? ''
export const GROQ_API_KEY       = env['GROQ_API_KEY'] ?? ''
export const LOG_LEVEL          = env['LOG_LEVEL'] ?? 'info'
export const STORE_DIR          = path.join(PROJECT_ROOT, 'store')
export const UPLOADS_DIR        = path.join(PROJECT_ROOT, 'workspace', 'uploads')
export const DB_PATH            = path.join(STORE_DIR, 'claudeclaw.db')
export const PID_FILE           = path.join(STORE_DIR, 'claudeclaw.pid')
export const CLAUDE_MD_PATH     = path.join(PROJECT_ROOT, 'CLAUDE.md')
export const MAX_MESSAGE_LENGTH = 4096
export const TYPING_REFRESH_MS  = 4000
```

---

## 5. src/db.ts

SQLite via `better-sqlite3`. Schema (4 tables):

| Table | Purpose |
|-------|---------|
| `sessions` | chat_id → session_id mapping (Claude session resume) |
| `memories` | Dual-sector memory: semantic / episodic, salience float, FTS5-backed |
| `memories_fts` | Virtual FTS5 table, synced via triggers (AI/AD/AU) |
| `scheduled_tasks` | Cron tasks: id, chat_id, prompt, schedule, next_run, status |

Memory decay: `salience * 0.98` per day on records older than 24h, auto-delete below 0.1.  
Memory touch: `salience = MIN(salience + 0.1, 5.0)` on access.

All operations use prepared statements. WAL mode + foreign keys enabled.

---

## 6. src/env.ts

Env file utilities:
- `findProjectRoot()` — walks up from `__dirname` looking for `package.json`
- `readEnvFile(keys?)` — parses `.env`, strips quotes, optionally filters to specific keys
- `writeEnvFile(values)` — merges and writes back to `.env`

No `process.env` usage — reads directly from file. Allows running as different user than env owner.

---

## 7. src/memory.ts

Memory layer on top of `db.ts`:

- `buildMemoryContext(chatId, userMessage)`:
  1. `sanitizeFtsQuery()` — strips punctuation, filters words <3 chars, adds `*` wildcard, max 6 terms, OR-joined
  2. FTS5 search (top 3) + recent memories (top 5) → deduplicated
  3. Touch all hits (boost salience)
  4. Returns `[Memory context]\n- content (sector)\n...`

- `saveConversationTurn(chatId, userMsg, assistantMsg)`:
  - Skips messages ≤20 chars or starting with `/`
  - Semantic regex: `/\b(my|i am|i'?m|i prefer|remember|always|never|i like|i work)\b/i`
  - Semantic → salience 2.0, episodic → 1.0
  - Stores `User: ...\nAssistant: ...` (capped at 500/800 chars)

- `runDecaySweep()`: calls `decaySweep()`, logs changes

---

## 8. src/scheduler.ts

Cron scheduler (poll-based, 60s interval):

- `computeNextRun(cronExpression)` → next fire timestamp
- `validateCron()` → boolean
- `runDueTasks()` → iterates `getDueTasks()`, runs each via `runAgent()`
- `initScheduler(send)` → stores sender callback, starts `setInterval`
- `stopScheduler()` → clears timer

Each task execution:
1. Sends `⏰ Running scheduled task: ...` to chat
2. `runAgent(task.prompt)` — no session resume (stateless)
3. Sends result
4. `updateTaskAfterRun()` with next_run and last_result (truncated to 2000 chars)

---

## 9. src/schedule-cli.ts

CLI tool (`node dist/schedule-cli.js`). Commands:

```
create "<prompt>" "<cron>" <chat_id>
list
delete <id>
pause <id>
resume <id>
```

ID generation: `crypto.randomBytes(4).toString('hex')` (8-char hex).  
Standalone: calls `initDatabase()` directly, no bot required.

---

## 10. src/logger.ts

Pino logger. Dev mode (non-production): pino-pretty with colorize + HH:MM:ss.  
Production: plain JSON. Level from `process.env.LOG_LEVEL`.

```typescript
import pino from 'pino'
const createLogger = (pino as unknown as { default?: typeof pino }).default ?? pino
export const logger = createLogger({
  level: process.env.LOG_LEVEL ?? 'info',
  transport: process.env.NODE_ENV !== 'production'
    ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } }
    : undefined,
})
```

Note: `NODE_ENV` is not set in `.env` — currently running pino-pretty in production.

---

## 11. src/media.ts

Media download + message builders:

- `downloadMedia(botToken, fileId, filename?)`:
  1. `GET https://api.telegram.org/bot{token}/getFile?file_id=...` → file_path
  2. `GET https://api.telegram.org/file/bot{token}/{file_path}` → buffer
  3. Save to `workspace/uploads/{timestamp}_{sanitized_filename}`

- `buildPhotoMessage(localPath, caption?)` → text prompt for agent to analyze image
- `buildDocumentMessage(localPath, filename, caption?)` → text prompt to read file
- `buildVideoMessage(localPath, caption?)` → tells agent to use `gemini-api-dev` skill with GOOGLE_API_KEY (note: **unused** — no video handler in bot.ts)
- `cleanupOldUploads(maxAgeMs=24h)` → deletes old files from uploads dir

All HTTP done via raw `node:https` (no fetch, no axios).

---

## 12. src/voice.ts

Audio transcription via Groq Whisper API:

- `voiceCapabilities()` → `{ stt: true/false, tts: false }`
- `ensureOggExtension()` → renames `.oga` → `.ogg` (Telegram sends .oga, Groq needs .ogg)
- `transcribeAudio(filePath)`:
  1. Reads file buffer
  2. Builds multipart/form-data manually (no FormData)
  3. POST to `api.groq.com/openai/v1/audio/transcriptions` with model `whisper-large-v3`
  4. Returns `parsed.text`

Content-type detection: mp3/wav/m4a/ogg. Defaults to `audio/ogg`.

---

## Architecture Summary

```
Telegram (long-poll)
    │
    ▼
bot.ts (grammy)
    │
    ├── voice.ts (Groq Whisper STT)
    ├── media.ts (download → local file)
    ├── memory.ts (FTS5 context injection)
    │
    ▼
agent.ts
    │   CLAUDE.md prepended to every prompt
    │   permissionMode: bypassPermissions
    │
    ▼
@anthropic-ai/claude-agent-sdk query()
    │   subprocess: claude CLI (OAuth, not API key)
    │   cwd: PROJECT_ROOT
    │   settingSources: ['project', 'user']
    │
    ▼
Claude (full tool access)
    │
    └── result → bot.ts → formatForTelegram() → splitMessage() → reply

Parallel: scheduler.ts (60s poll) → runAgent() → sendTelegramMessage()
Storage:  db.ts (better-sqlite3, WAL)
          ├── sessions    (session resume per chat)
          ├── memories    (FTS5, decay, salience)
          └── scheduled_tasks (cron jobs)
```

---

## Notable Observations

1. **No ANTHROPIC_API_KEY** — SDK spawns `claude` CLI as subprocess. Authentication = Claude CLI OAuth tokens (stored in `~/.claude/`). Running as user `claw` with its own OAuth session.

2. **`buildVideoMessage` exists but is dead code** — `media.ts:94` has the function but `bot.ts` has no `message:video` handler.

3. **`NODE_ENV` not set** — pino-pretty is running in production (minor perf/log format issue).

4. **Memory context injected at bot layer, not agent layer** — `bot.ts:191` builds context before calling `runAgent()`, so memory is part of the "user message", not system prompt. The agent also gets CLAUDE.md prepended separately in `agent.ts`.

5. **Scheduler runs agents without session** — scheduled tasks call `runAgent(task.prompt)` with no sessionId, so each scheduled task gets a fresh Claude session.

6. **WAL file is 1 MB** — suggests active writes or a checkpoint hasn't run recently. Normal for a running service.

7. **`/memory` command listed in `/start` help but not implemented** in bot.ts — the help text mentions it but there's no `bot.command('memory', ...)` handler.

8. **`void path` at db.ts:260** — suppresses unused import warning for the `path` import (which is used only in the import chain from config). Minor lint quirk.
