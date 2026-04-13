# ClaudeClaw Server Diagnostic
**Date:** 2026-04-13  
**Purpose:** Pre-build baseline before ClaudeClaw multi-agent gateway

---

## 1. System

| Parameter | Value |
|-----------|-------|
| OS | Ubuntu 24.04.3 LTS (Noble Numbat) |
| Kernel | 6.8.0-90-generic x86_64 |
| Host | ubuntu-4gb-hel1-6 (Hetzner VPS, Helsinki) |
| WSL | No — bare Linux VPS |
| RAM total | 3.7 GB |
| RAM used | 1.3 GB |
| RAM free | 298 MB (+ 2.5 GB buffer/cache available) |
| Swap | None |
| Disk (/) | 38 GB total, 2.9 GB used, 33 GB free (9%) |

---

## 2. Dev Tools

| Tool | Version | Status |
|------|---------|--------|
| Node.js | v22.22.2 | OK |
| npm | 10.9.7 | OK |
| Python | 3.12.3 | OK |
| pip3 | not installed | MISSING |
| Git | 2.43.0 | OK |
| Claude CLI | 2.1.104 | OK |
| OpenClaw | — | NOT INSTALLED |
| TypeScript (local) | ^5.6.3 | via node_modules |
| tsx (local) | ^4.19.2 | via node_modules |

---

## 3. OpenClaw State

- `~/.openclaw/` — does not exist
- `~/openclaw/` — does not exist
- `openclaw` binary — not found in PATH
- OpenClaw process — not running
- Crontab — empty (no scheduled tasks)

**Conclusion:** OpenClaw is not installed. ClaudeClaw is a fresh, independent project.

---

## 4. ClaudeClaw — Current State

### Two copies exist:

#### `/home/claw/claudeclaw/` — PRODUCTION (running)
- Deployed under system user `claw`
- Systemd service: `claudeclaw.service` — **active (running)**
- Started: Mon 2026-04-13 11:07:03 UTC (~1h 40min uptime at scan time)
- PID: 35364, Memory: 48.3 MB (peak: 477 MB)
- Bot username: **@axis_chief_bot**
- Has `src/`, `dist/`, `store/`, `workspace/uploads/`
- DB: `store/claudeclaw.db` (with WAL — active writes)
- PID file: `store/claudeclaw.pid`

#### `/root/claudeclaw/` — ROOT DEV COPY
- Same `package.json` as production (identical)
- Has `src/` and `dist/` (all files present)
- No `workspace/` directory
- DB: `store/claudeclaw.db` (no WAL — inactive)
- This is likely the development/root workspace

### Source files (both copies, identical structure):
```
src/
  agent.ts       — Claude SDK agent runner
  bot.ts         — Telegram bot (grammy)
  config.ts      — Runtime config
  db.ts          — SQLite wrapper
  env.ts         — Env var validation
  index.ts       — Entry point
  logger.ts      — pino logger
  media.ts       — Media handling
  memory.ts      — Memory system (FTS5 SQLite)
  schedule-cli.ts — CLI for managing scheduled tasks
  scheduler.ts   — Cron scheduler
  voice.ts       — Voice transcription (Groq/Whisper)
```

### Key dependencies:
```
@anthropic-ai/claude-agent-sdk  ^0.1.0   — Claude agent SDK (core)
better-sqlite3                  ^11.3.0  — SQLite
cron-parser                     ^4.9.0   — Cron scheduling
grammy                          ^1.30.0  — Telegram bot framework
pino                            ^9.5.0   — Logging
pino-pretty                     ^11.3.0  — Log formatting
```

---

## 5. Telegram Bot

| Parameter | Value |
|-----------|-------|
| Bot username | @axis_chief_bot |
| Token (first 5 chars) | 86837... |
| getMe response | OK |
| Allowed chat ID | 11044... |

Bot is live and responding to Telegram API.

---

## 6. Configuration (.env)

Both copies use the same `.env` values:

| Variable | Status |
|----------|--------|
| TELEGRAM_BOT_TOKEN | Set [HIDDEN] |
| ALLOWED_CHAT_ID | Set [HIDDEN] |
| GROQ_API_KEY | Set [HIDDEN] |
| ANTHROPIC_API_KEY | **NOT in .env** |
| LOG_LEVEL | not set (defaults to `info`) |

Note: `ANTHROPIC_API_KEY` is not in `.env` — the current agent likely uses Claude CLI OAuth (subprocess via `claude` binary), not direct API key auth.

---

## 7. Network & Ports

| Port | Process | Note |
|------|---------|------|
| 22 | sshd | SSH |
| 53 | systemd-resolve | DNS (loopback only) |

No web server, no gateway port exposed. Production service runs without an HTTP interface (Telegram long-polling only).

### Anthropic API reachability:
- `curl https://api.anthropic.com` → **404** (expected — root path, API is reachable)

---

## 8. Anthropic API Key

- `ANTHROPIC_API_KEY` environment variable: **not set**
- Claude CLI: installed and authenticated via OAuth (v2.1.104)
- Agent authentication method: likely subprocess `claude` CLI (see `agent.ts`)

---

## 9. Agent / Memory Files

- SOUL.md files: **none found**
- MEMORY.md: `/root/.claude/projects/-root-claudeclaw/memory/MEMORY.md` (auto-memory for this Claude Code session)
- Python workspace scripts: **none found**

---

## 10. Summary & Notes for ClaudeClaw Multi-Agent Build

### What exists:
- Working ClaudeClaw v1 Telegram bot (`@axis_chief_bot`) running in production
- Grammy + Claude CLI subprocess agent + SQLite memory + Groq voice transcription
- Scheduler with cron support
- Deployed as systemd service under user `claw`

### What's missing / gaps for multi-agent gateway:
1. **No ANTHROPIC_API_KEY** — direct SDK usage requires this; current code uses CLI subprocess
2. **No HTTP gateway** — no port exposed for multi-agent routing
3. **No agent configuration files** (SOUL.md, persona files) — everything hardcoded in source
4. **No Groq/Whisper fallback** — if Groq key expires, voice dies
5. **pip3 not installed** — if Python tooling needed
6. **No swap** — only 298 MB free RAM; peak memory hit 477 MB last run

### Recommendations before building:
- Add `ANTHROPIC_API_KEY` to `.env` for direct SDK usage
- Decide: extend existing codebase vs. fresh gateway alongside it
- Consider swap file (at least 1 GB) given low free RAM
