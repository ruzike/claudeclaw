# Asana Integration Design
**Date:** 2026-04-15
**Project:** ClaudeClaw v2 (Multi-Agent Telegram Gateway)
**Status:** Approved

---

## Overview

Full Asana integration for all ClaudeClaw agents. Agents can read, create, update, and complete tasks via Claude tool use. Users can also interact with Asana via Telegram commands. Real-time updates flow from Asana to Telegram via webhooks.

---

## 1. Architecture

### New files

| File | Purpose |
|------|---------|
| `src/asana-client.ts` | Asana REST API client (native fetch, retry, rate limit handling) |
| `src/asana-oauth.ts` | OAuth 2.0 authorization flow + token storage/refresh |
| `src/asana-tools.ts` | Claude tool definitions injected into all agents |
| `src/asana-webhook.ts` | `node:http` server for incoming Asana webhook events |
| `src/asana-commands.ts` | Telegram `/asana *` command handlers |

### Modified files

| File | Change |
|------|--------|
| `src/agent.ts` | Inject Asana tools into all agent `query()` calls |
| `src/bot.ts` | Register `/asana` command and route to `asana-commands.ts` |
| `src/db.ts` | Add `asana_tokens` table |
| `src/config.ts` | Add `ASANA_*` constants |
| `src/index.ts` | Start webhook HTTP server alongside the Telegram bot |

### Environment variables (`.env`)

```
ASANA_CLIENT_ID=...
ASANA_CLIENT_SECRET=...
ASANA_REDIRECT_URI=https://<server-ip>:3456/asana/callback
ASANA_PROJECT_IDS=123456789,987654321
ASANA_WEBHOOK_PORT=3456
```

`ASANA_PROJECT_IDS` is a comma-separated list of Asana project GIDs. All agent tool calls are scoped to these projects.

### Process model

Everything runs in a single systemd process. The webhook HTTP server starts via `node:http` in `index.ts` alongside the Grammy Telegram long-poll bot.

---

## 2. OAuth 2.0 Flow

### Authorization sequence

```
User sends /asana auth in Telegram
  → bot generates authorization URL (asana-oauth.ts)
  → bot sends URL to user
  → user opens URL in browser, approves AXIS in Asana
  → Asana redirects to ASANA_REDIRECT_URI
  → asana-webhook.ts handles GET /asana/callback?code=...
  → asana-oauth.ts exchanges code for access_token + refresh_token
  → tokens saved to SQLite asana_tokens table
  → bot sends "✅ Asana подключена" to Telegram
```

### Database schema

```sql
CREATE TABLE asana_tokens (
  id            INTEGER PRIMARY KEY,
  access_token  TEXT    NOT NULL,
  refresh_token TEXT    NOT NULL,
  expires_at    INTEGER NOT NULL,  -- unix timestamp
  user_gid      TEXT    NOT NULL,  -- Asana user GID
  created_at    INTEGER DEFAULT (unixepoch())
);
```

### Token refresh

`asana-oauth.ts` checks `expires_at` before every API call. If the token is expired, it automatically exchanges `refresh_token` for a new `access_token` and updates the database row. No manual intervention required.

---

## 3. Claude Tools

Defined in `asana-tools.ts`, injected into all agents via `agent.ts`.

### Tool definitions

```
asana_list_projects()
  Returns: list of configured projects (from ASANA_PROJECT_IDS) with names and GIDs

asana_list_tasks(project_id?: string, assignee?: string)
  Returns: open tasks, optionally filtered by project or assignee

asana_get_task(task_id: string)
  Returns: full task details (name, notes, due_on, assignee, completion status)

asana_create_task(name: string, notes?: string, due_on?: string, project_id?: string, assignee_gid?: string)
  Returns: created task GID and Asana URL

asana_update_task(task_id: string, fields: { name?: string, notes?: string, due_on?: string, assignee_gid?: string })
  Returns: updated task GID

asana_complete_task(task_id: string)
  Returns: confirmation

asana_list_members(project_id: string)
  Returns: list of project members with name and GID — used by agents to resolve assignee_gid before creating/updating tasks
```

### Usage example

> User: "Поставь Мирасу задачу сдать чертежи ЖК ТОКИО до пятницы"
>
> Ops Coordinator calls: `asana_create_task("Чертежи ЖК ТОКИО", due_on="2026-04-18", assignee_gid="<miras_gid>", project_id="<tokyo_project_id>")`

All agents share the same tool set. Project scope is enforced via `ASANA_PROJECT_IDS` — agents cannot access projects outside this list.

---

## 4. Webhooks

### How it works

```
Asana → POST https://<server>:3456/asana/webhook
  → asana-webhook.ts verifies handshake (X-Hook-Secret header) on first call
  → subsequent calls verified via HMAC-SHA256 (X-Hook-Signature header)
  → events parsed: task.added / task.changed / task.removed
  → formatted notification sent to Telegram via bot
```

### Webhook registration

Run once after OAuth authorization:
```
/asana webhook register
```
This calls `POST /webhooks` in the Asana API with the target URL and event types.

### Telegram notification format

```
⚡ Asana: задача обновлена
📋 "Чертежи ЖК ТОКИО"
👤 Мирас → выполнено ✅
🔗 https://app.asana.com/0/...
```

### Infrastructure requirement

The Hetzner VPS has a public IP. Port `ASANA_WEBHOOK_PORT` (default 3456) must be opened in ufw:
```bash
sudo ufw allow 3456/tcp
```

---

## 5. Telegram Commands

Handled by `asana-commands.ts`, registered in `bot.ts`.

### Commands

| Command | Description |
|---------|-------------|
| `/asana auth` | Start OAuth authorization flow |
| `/asana projects` | List configured projects with task counts |
| `/asana tasks [project]` | List open tasks (all projects or specific one) |
| `/asana create <name>` | Quick task creation (agent asks for details) |
| `/asana webhook register` | Register webhook with Asana |
| `/asana status` | Show connection status (token valid, webhook active) |

### Command interaction with agents

`/asana` commands are routed independently of the active agent — they work at the bot level. Agents use tools internally during conversation. Both paths call the same `asana-client.ts` functions.

---

## 6. Error Handling

- **No token:** commands and tools return a clear message prompting `/asana auth`
- **Token expired:** auto-refreshed transparently before the API call
- **API rate limit (429):** `asana-client.ts` retries with exponential backoff (max 3 attempts)
- **Webhook signature mismatch:** request rejected with 401, logged via pino
- **Network error:** tool returns error string to agent (agent communicates this to user)

---

## 7. Testing Checklist

- [ ] OAuth flow completes and token saved to DB
- [ ] Token auto-refresh works when expired
- [ ] All 6 tools callable from each agent
- [ ] `/asana tasks` returns tasks from configured projects only
- [ ] Webhook handshake accepted by Asana
- [ ] Task change in Asana triggers Telegram notification
- [ ] `/asana status` correctly reports connection state
- [ ] Projects outside `ASANA_PROJECT_IDS` are inaccessible
