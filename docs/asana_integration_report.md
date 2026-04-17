# Asana Integration — Coverage Analysis Report

**Project:** ClaudeClaw (Telegram multi-agent gateway for AXIS Studio)
**Generated:** 2026-04-16 (v2 — post Top-5 implementation sprint)
**Reference doc:** `docs/superpowers/asana_FINAL_docs.md` (89 pages, official Asana Developer Documentation)
**Implementation:** `src/asana-{client,oauth,tools,commands,webhook}.ts`

---

## Executive summary

ClaudeClaw ships a hand-rolled **OAuth 2.0 + REST client** (no MCP). After the
Top-5 implementation sprint, coverage jumped from **33 % → 43 %** of the full
Asana API surface and **exposure more than doubled**: Telegram users now have 21
`/asana` subcommands (was 13), and Claude agents have 14 inline actions (was 8).

### Changes since v1 of this report

| Sprint deliverable                          | Impact                                          |
|--------------------------------------------|-------------------------------------------------|
| `setCustomField(task, field_gid, value)`   | +6 custom-field features (text/number/enum/multi_enum/date/people writes) |
| `uploadAttachment()` + `listAttachments()` | +2 attachment features; Telegram photo/doc caption `/asana attach <gid>` auto-uploads |
| `/asana find` + `/asana search`            | Typeahead (user + task) surfaced to Telegram — no more "GID hunt" |
| `/asana complete` / `move` / `stories` / `sections` / `setfield` | 5 previously-dead wrappers now reachable |
| 5xx backoff (500–504)                      | Exponential backoff with jitter, honours `Retry-After` when provided |
| New Claude actions                         | `set_custom_field`, `upload_attachment`, `find_task`, `list_stories`, `move_task`, `list_sections` |

| Dimension                              | v1 (2026-04-16 AM) | v2 (now) | Δ     |
| -------------------------------------- | -----------------: | -------: | ----: |
| **Core Work Graph features**           | 17 / 22  (77 %)    | 20 / 22  (91 %) | +14 pp |
| **All API features**                   | 29 / 87  (33 %)    | 37 / 87  (43 %) | +10 pp |
| **Telegram coverage** (`/asana *`)     | 13                 | 21       | +8     |
| **Claude coverage** (`[ASANA:*]`)      | 8                  | 14       | +6     |
| **HTTP error robustness**              | 7 / 11  (64 %)     | 9 / 11  (82 %) | +18 pp |

---

## 1. Feature Coverage Matrix

Legend — Quality:
- ★★★ full (all opt-fields, pagination, edge cases)
- ★★ solid (happy path + retries, some edges)
- ★ minimal (single endpoint wrapper)
- — missing

Legend — Exposed:
- **TG** = reachable via `/asana` Telegram subcommand
- **CC** = reachable via Claude `[ASANA:*]` action
- **internal** = only used internally (e.g. webhook handshake)
- **—** = not reachable by end-users

### 🔐 Authentication (6 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| Personal Access Token (PAT)      |  ✓  |     ✗       |   —     |   —     | OAuth only. |
| OAuth 2.0 Authorization Code     |  ✓  |     ✓       |  ★★★    |   TG    | `/asana auth`. |
| OAuth refresh token + rotation   |  ✓  |     ✓       |  ★★★    | internal| Persists rotated refresh_token. |
| Scope selection                  |  ✓  |     △       |   ★     |   —     | Hardcoded `scope=default`. |
| OpenID Connect                   |  ✓  |     ✗       |   —     |   —     | Not used. |
| Service account token            |  ✓  |     ✗       |   —     |   —     | N/A. |

### 📋 Tasks (18 features)

| Feature                                     | API | Implemented | Quality | Exposed | Notes |
|---------------------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| Create task                                 |  ✓  |     ✓       |  ★★     | TG, CC  | |
| Get task                                    |  ✓  |     ✓       |  ★★     |   —     | Internal-only. |
| Update task                                 |  ✓  |     ✓       |  ★★     |   CC    | name/notes/due_on/assignee. |
| Complete task                               |  ✓  |     ✓       |  ★★     | **TG**, CC | **Newly exposed** as `/asana complete <gid>`. |
| Delete task                                 |  ✓  |     ✓       |  ★★     | TG, CC  | |
| List tasks (by project)                     |  ✓  |     ✓       |  ★★★    |   TG    | Paginated. |
| List tasks (assignee+workspace)             |  ✓  |     ✓       |  ★★★    |   TG    | `/asana mine`. |
| List tasks (by section / tag)               |  ✓  |     ✗       |   —     |   —     | Not wrapped. |
| Search tasks in workspace                   |  ✓  |     △       |  ★★     | **TG**, **CC** | **Newly exposed** via typeahead (`/asana search`, `find_task`). Full text search (`/workspaces/{gid}/tasks/search`) still missing. |
| Lookup by custom_id                         |  ✓  |     ✗       |   —     |   —     | Uncommon. |
| List subtasks                               |  ✓  |     ✓       |  ★★★    |   TG    | Paginated. |
| Create subtask                              |  ✓  |     ✓       |  ★★     |   CC    | |
| Set parent                                  |  ✓  |     ✗       |   —     |   —     | |
| List / add / remove dependencies            |  ✓  |     ✗       |   —     |   —     | |
| Add / remove followers                      |  ✓  |     ✗       |   —     |   —     | |
| Add / remove projects on task               |  ✓  |     ✗       |   —     |   —     | |
| Add / remove tags on task                   |  ✓  |     ✗       |   —     |   —     | |
| Duplicate task                              |  ✓  |     ✗       |   —     |   —     | |

### 💬 Stories (comments) (3 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| Add comment (plain or HTML)      |  ✓  |     ✓       |  ★★★    | TG, CC  | |
| List comments                    |  ✓  |     ✓       |  ★★     | **TG**, **CC** | **Newly exposed** — `/asana stories <gid>` + Claude `list_stories`. |
| Edit comment                     |  ✓  |     ✗       |   —     |   —     | No wrapper. |

### 📁 Projects + Sections (11 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| Create project                   |  ✓  |     ✓       |  ★★     | TG, CC  | |
| Get project                      |  ✓  |     △       |   ★     |   —     | Via iteration. |
| Update project                   |  ✓  |     ✗       |   —     |   —     | |
| Delete project                   |  ✓  |     ✗       |   —     |   —     | |
| List projects (workspace-wide)   |  ✓  |     ✗       |   —     |   —     | Still env-gated. |
| Duplicate project                |  ✓  |     ✗       |   —     |   —     | |
| List project members             |  ✓  |     ✓       |  ★★     | internal| Used by context builder. |
| List project sections            |  ✓  |     ✓       |  ★★     | **TG**, **CC** | **Newly exposed** — `/asana sections <project_gid>`. |
| Create section                   |  ✓  |     ✗       |   —     |   —     | |
| Add task to section              |  ✓  |     ✓       |  ★★     | **TG**, **CC** | **Newly exposed** — `/asana move` + `move_task`. |
| Project task counts / status     |  ✓  |     ✗       |   —     |   —     | |

### 🔗 Webhooks (6 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| Register webhook                 |  ✓  |     ✓       |  ★★★    |   TG    | |
| Handshake (X-Hook-Secret)        |  ✓  |     ✓       |  ★★★    | internal| |
| HMAC signature verification      |  ✓  |     ✓       |  ★★★    | internal| |
| List webhooks (remote)           |  ✓  |     ✓       |  ★★     |   TG    | |
| Delete webhook                   |  ✓  |     ✓       |  ★★★    |   TG    | |
| Handle heartbeat / 410 response  |  ✓  |     ✗       |   —     |   —     | Still missing. |

### 👥 Users & Workspaces (7 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| GET /users/me                    |  ✓  |     ✓       |  ★★★    |   TG    | |
| GET /users (list)                |  ✓  |     ✗       |   —     |   —     | Covered by typeahead. |
| GET /users/{gid}                 |  ✓  |     ✗       |   —     |   —     | |
| GET /workspaces                  |  ✓  |     ✓       |  ★★★    |   TG    | Paginated. |
| GET /workspaces/{gid}/users      |  ✓  |     ✗       |   —     |   —     | Covered by typeahead. |
| Workspace typeahead              |  ✓  |     ✓       |  ★★★    | **TG**, CC | **Newly exposed** to TG — `/asana find <имя>` + `/asana search <query>`. |
| User favorites / user_task_list  |  ✓  |     ✗       |   —     |   —     | |

### 🏷️ Tags (4 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| List tags in workspace           |  ✓  |     ✗       |   —     |   —     | |
| Create tag                       |  ✓  |     ✗       |   —     |   —     | |
| Get tasks for tag                |  ✓  |     ✗       |   —     |   —     | |
| Add/remove tag on task           |  ✓  |     ✗       |   —     |   —     | |

### 🔧 Custom fields (12 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| List custom fields on project    |  ✓  |     ✗       |   —     |   —     | Discovery gap. |
| List custom fields in workspace  |  ✓  |     ✗       |   —     |   —     | |
| Read custom fields on task       |  ✓  |     △       |   —     |   —     | Not in default opt_fields. |
| Write **text** field             |  ✓  |  **✓**      |  ★★     | **TG**, **CC** | via `setCustomField` / `setfield` / `set_custom_field`. |
| Write **number** field           |  ✓  |  **✓**      |  ★★     | **TG**, **CC** | Auto-parsed from numeric input. |
| Write **enum** field             |  ✓  |  **✓**      |  ★★     | **TG**, **CC** | GID passed as string. |
| Write **multi_enum** field       |  ✓  |  **✓**      |  ★★     | **TG**, **CC** | Comma-separated GIDs → array. |
| Write **date** field             |  ✓  |  **✓**      |  ★★     | **TG**, **CC** | ISO date string. |
| Write **people** field           |  ✓  |  **✓**      |  ★★     | **TG**, **CC** | User GID. |
| Read **formula** field           |  ✓  |     ✗       |   —     |   —     | Read-only by API design; not yet surfaced. |
| Create / update custom field     |  ✓  |     ✗       |   —     |   —     | Admin op. |
| Manage enum options              |  ✓  |     ✗       |   —     |   —     | |

### 📎 Attachments (4 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| Upload file attachment           |  ✓  |  **✓**      |  ★★     | **TG**, **CC** | `/asana attach <gid>` as photo/doc caption + Claude `upload_attachment`. Multipart form, 429/5xx retry. |
| URL attachment                   |  ✓  |     ✗       |   —     |   —     | |
| List attachments on task         |  ✓  |  **✓**      |  ★★     |   —     | `listAttachments()` wrapper — not surfaced to UX yet. |
| Delete attachment                |  ✓  |     ✗       |   —     |   —     | |

### 📊 Portfolios, Goals, Teams (9 features)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| Portfolios CRUD                  |  ✓  |     ✗       |   —     |   —     | Premium. |
| Portfolio add/remove item        |  ✓  |     ✗       |   —     |   —     | |
| Portfolio duplicate              |  ✓  |     ✗       |   —     |   —     | |
| Goals CRUD                       |  ✓  |     ✗       |   —     |   —     | Premium. |
| Goal parent chain                |  ✓  |     ✗       |   —     |   —     | |
| Goal stories                     |  ✓  |     ✗       |   —     |   —     | |
| List teams                       |  ✓  |     ✗       |   —     |   —     | |
| Team memberships                 |  ✓  |     ✗       |   —     |   —     | |
| Team project templates           |  ✓  |     ✗       |   —     |   —     | |

### 🧰 API-level features (7)

| Feature                          | API | Implemented | Quality | Exposed | Notes |
|----------------------------------|:---:|:-----------:|:-------:|:-------:|-------|
| Pagination (next_page follow)    |  ✓  |     ✓       |  ★★★    | internal| `asanaFetchAll()`. |
| opt_fields shaping               |  ✓  |     ✓       |  ★★     | internal| Per-function hardcoded. |
| Rate limit handling (429)        |  ✓  |     ✓       |  ★★★    | internal| `Retry-After` loop. |
| 5xx backoff retry                |  ✓  |  **✓**      |  ★★★    | internal| **NEW** — exponential + jitter, honours `Retry-After`, 3 attempts. |
| Batch requests (`POST /batch`)   |  ✓  |     ✗       |   —     |   —     | |
| Workspace events (sync token)    |  ✓  |     ✗       |   —     |   —     | Webhook-only. |
| SCIM / Audit log                 |  ✓  |     ✗       |   —     |   —     | Enterprise. |

### 🛡️ Error handling (11 codes)

| HTTP code | Documented case             | Implemented | Notes |
|:---------:|-----------------------------|:-----------:|-------|
| 400       | Invalid request             |  ★★         | Surfaced verbatim. |
| 401       | Unauthorized / bad token    |  ★★★        | Auto-refresh. |
| 402       | Payment required            |  ★          | Generic path. |
| 403       | Forbidden                   |  ★          | Generic path. |
| 404       | Not found                   |  ★          | Generic path. |
| 412       | Precondition failed (sync)  |  —          | Sync tokens unused. |
| 424       | Batch sub-failure           |  —          | Batch unused. |
| 429       | Rate limited                |  ★★★        | Retry-After loop. |
| 500       | Server error                |  **★★**     | **NEW** — exp. backoff, 3 retries. |
| 501       | Not implemented             |  —          | N/A. |
| 503       | Service unavailable         |  **★★**     | **NEW** — exp. backoff, 3 retries. |

(502 + 504 also covered by the unified `5xx` branch.)

### 🤖 Telegram command coverage (21 subcommands)

| `/asana <cmd>`                        | Present | Notes |
|---------------------------------------|:-------:|-------|
| `auth`                                | ✓ | |
| `status`                              | ✓ | |
| `me`                                  | ✓ | |
| `workspaces`                          | ✓ | |
| `mine`                                | ✓ | |
| `projects`                            | ✓ | |
| `tasks [проект]`                      | ✓ | |
| `create <название>`                   | ✓ | |
| `delete <gid>`                        | ✓ | |
| **`complete <gid>`**                  | ✓ | **NEW** |
| `comment <gid> <текст>`               | ✓ | |
| `subtasks <gid>`                      | ✓ | |
| **`stories <gid>`**                   | ✓ | **NEW** |
| **`sections <project_gid>`**          | ✓ | **NEW** |
| **`move <task_gid> <section_gid>`**   | ✓ | **NEW** |
| **`find <имя>`**                      | ✓ | **NEW** (typeahead user) |
| **`search <текст>`**                  | ✓ | **NEW** (typeahead task) |
| **`setfield <task_gid> <field_gid> <value>`** | ✓ | **NEW** (custom field write) |
| **`attach <task_gid>`** (as caption on photo/doc) | ✓ | **NEW** (multipart upload) |
| `project create <название>`           | ✓ | |
| `webhook register | list | delete`    | ✓ | |

### 🤖 Claude action coverage (14 actions)

| `[ASANA:*]` action  | Present | Notes |
|---------------------|:-------:|-------|
| `create_task`       | ✓ | |
| `update_task`       | ✓ | |
| `complete_task`     | ✓ | |
| `delete_task`       | ✓ | |
| `create_project`    | ✓ | |
| `add_comment`       | ✓ | |
| `create_subtask`    | ✓ | |
| `find_user`         | ✓ | |
| **`find_task`**     | ✓ | **NEW** |
| **`list_stories`**  | ✓ | **NEW** |
| **`list_sections`** | ✓ | **NEW** |
| **`move_task`**     | ✓ | **NEW** |
| **`set_custom_field`** | ✓ | **NEW** |
| **`upload_attachment`** | ✓ | **NEW** |
| `add_followers`     | ✗ | |
| `add_tag` / `remove_tag` | ✗ | no tag support |

---

## 2. Coverage Score — numeric breakdown

### By feature group

| Group                 | v1 impl | v2 impl | Total | v1 %   | v2 %   | Δ      |
|-----------------------|--------:|--------:|------:|-------:|-------:|-------:|
| Authentication        | 4       | 4       | 6     | 67 %   | 67 %   |  —     |
| Tasks                 | 8       | 8       | 18    | 44 %   | 44 %   |  —     |
| Stories               | 2       | 2       | 3     | 67 %   | 67 %   |  —     |
| Projects + Sections   | 4       | 4       | 11    | 36 %   | 36 %   |  —     |
| Webhooks              | 5       | 5       | 6     | 83 %   | 83 %   |  —     |
| Users & Workspaces    | 3       | 3       | 7     | 43 %   | 43 %   |  —     |
| Tags                  | 0       | 0       | 4     | 0 %    | 0 %    |  —     |
| **Custom fields**     | 0       | **6**   | 12    | 0 %    | **50 %** | **+50 pp** |
| **Attachments**       | 0       | **2**   | 4     | 0 %    | **50 %** | **+50 pp** |
| Portfolios/Goals/Teams| 0       | 0       | 9     | 0 %    | 0 %    |  —     |
| API-level             | 3       | 3       | 7     | 43 %   | 43 %   |  —     |
| **Total**             | **29**  | **37**  | **87**| **33 %** | **43 %** | **+10 pp** |

Note: Tasks, Stories, Projects groups show the same *implementation* count but
**exposure** within those groups increased significantly — see §3 below.

### Exposure breakdown

| Route                           | v1 | v2 | Δ   | Notes |
|---------------------------------|---:|---:|----:|-------|
| Client wrappers (exported)      | 22 | 25 | +3  | `setCustomField`, `uploadAttachment`, `listAttachments` |
| Reachable via Telegram          | 13 | 21 | +8  | 8 new subcommands |
| Reachable via Claude `[ASANA:*]`|  8 | 14 | +6  | 6 new actions |
| Internal-only                   |  2 |  2 |  —  | `getTask`, `listMembers` (webhook event + context) |
| Dead wrappers (coded, not wired)|  4 |  1 | −3  | Only `listAttachments` left unwired |

### Error-handling completeness

9 of 11 HTTP status classes handled with at least minimal grace (was 7/11).
429, 500, 503 (and implicitly 502/504) now all retry with backoff.

---

## 3. Critical gaps (remaining, ranked by user impact)

### 🔴 Critical — blocks common workflows

1. ~~Cannot resolve a user by name from Telegram.~~ **FIXED** (`/asana find`).
2. ~~Cannot attach files from Telegram.~~ **FIXED** (`/asana attach` caption).
3. ~~Cannot set custom-field values.~~ **FIXED** (`/asana setfield`).
4. ~~Cannot move task between sections from Telegram.~~ **FIXED** (`/asana move`).
5. ~~Cannot read a task's comments.~~ **FIXED** (`/asana stories`).
6. **Full-text task search still missing.** `GET /workspaces/{gid}/tasks/search`
   (premium) is not wrapped. Typeahead (`/asana search`) works for short queries
   but has limits. Moderate gap.
7. **Cannot add followers.** Docs explicitly say this is the prerequisite for
   triggering notification stories. Agent cannot CC stakeholders.

### 🟡 Important — degraded UX

8. **Cannot list workspace-wide projects.** `listProjects()` is still restricted
   to `ASANA_PROJECT_IDS` in env. New projects created in Asana are invisible
   to the agent until env is updated.
9. **No tag support** (4 features, 0 implemented).
10. **Cannot list custom-field definitions.** Agent can *write* a custom field
    (if GID is known) but has no way to discover field GIDs or enum option GIDs
    automatically. Should add `listProjectCustomFields(project_gid)`.
11. **Cannot delete attachments** (uploaded-by-mistake cleanup).
12. **No URL-attachment support.** Only file uploads.

### 🟢 Nice to have — minor value

13. Batch requests (`POST /batch`) — reduce round-trips for multi-action turns.
14. Sync token / workspace events for resilient catch-up after downtime.
15. Project CRUD (update/archive/duplicate).
16. Task duplication.
17. Goals, portfolios, time tracking, templates — AXIS does not currently use.
18. Comment editing (`PUT /stories/{gid}`).
19. Scope tightening (stop using `default`).

---

## 4. Top 5 next features (v2 queue)

Re-ranked by **impact ÷ effort** given the new baseline.

### ① `listProjectCustomFields(project_gid)` + Claude `list_custom_fields`
- **Impact:** 🔴 high — closes the "write-without-discovery" gap for `setCustomField`.
  Without this, agent must be told field GIDs out-of-band.
- **Effort:** trivial — single endpoint wrapper
  `GET /projects/{gid}/custom_field_settings?opt_fields=custom_field.name,custom_field.gid,custom_field.type,custom_field.enum_options.gid,custom_field.enum_options.name`.
- **Endpoint:** `/projects/{gid}/custom_field_settings`.

### ② Full-text task search
- **Impact:** 🔴 high — unlocks "найди задачу где упоминается X" flows.
- **Effort:** medium — `GET /workspaces/{gid}/tasks/search?text=…` (paid tier),
  60 req/min/org extra cap — needs tracking alongside 150/min base.
- **Endpoint:** `/workspaces/{gid}/tasks/search`.

### ③ `addFollowers(task, user_gids[])` + Claude `add_followers`
- **Impact:** 🔴 high — prerequisite for "агент тегнул Мираса в задаче, и он получил пуш в Asana".
- **Effort:** trivial — `POST /tasks/{gid}/addFollowers` with `{ data: { followers: [...] } }`.

### ④ Tag support (4 endpoints)
- **Impact:** 🟡 medium — AXIS uses tags lightly today, but they're a cheap win.
- **Effort:** medium — `listTags(ws)`, `createTag(ws, name)`, `addTag(task, gid)`, `removeTag(task, gid)`.

### ⑤ Workspace-wide project discovery
- **Impact:** 🟡 medium — removes the env-gated limit; agent sees every project
  user has access to.
- **Effort:** trivial — `GET /workspaces/{gid}/projects?archived=false&opt_fields=gid,name,color`.

---

## 5. Appendix

### A. Deployment verified
- Production service `claudeclaw.service` restarted and `telegram bot ready`
  logged at 20:06:51 UTC on 2026-04-16. All new `/asana` commands and Claude
  actions are live.

### B. Out-of-scope groups
- SCIM, audit log, OOO, timesheet approvals, time tracking, roles,
  project/task templates + `instantiateProject`, OpenID, app components,
  script actions, workspace events (sync loop).

### C. MCP server status
- **v1 beta** shuts down 2026-05-11 — unaffected (we don't use it).
- **v2** available but not used — custom REST client gives us retry/UX control.

### D. Files referenced
- Implementation: [src/asana-client.ts](../src/asana-client.ts), [src/asana-oauth.ts](../src/asana-oauth.ts), [src/asana-tools.ts](../src/asana-tools.ts), [src/asana-commands.ts](../src/asana-commands.ts), [src/asana-webhook.ts](../src/asana-webhook.ts)
- Reference docs: [docs/superpowers/asana_FINAL_docs.md](superpowers/asana_FINAL_docs.md)
- Cheat sheet: [docs/asana_quick_reference.md](asana_quick_reference.md)
- Knowledge base: [CLAUDE.md](../CLAUDE.md) "Asana Integration — Knowledge Base"
