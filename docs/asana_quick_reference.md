# Asana API — Quick Reference (ClaudeClaw)

Concise operational cheat sheet. Full spec: `docs/superpowers/asana_FINAL_docs.md`.
Integration code: `src/asana-*.ts`.

---

## Base

| Thing          | Value                                       |
| -------------- | ------------------------------------------- |
| API base URL   | `https://app.asana.com/api/1.0`             |
| OAuth authorize| `https://app.asana.com/-/oauth_authorize`   |
| OAuth token    | `https://app.asana.com/-/oauth_token`       |
| Auth header    | `Authorization: Bearer <access_token>`      |
| Content-Type   | `application/json`                          |
| All IDs        | `gid` — string, globally unique             |

---

## Authentication

### Personal Access Token (PAT) — for scripts/testing
1. developer console → **+ Create new token** → copy once.
2. Pass directly: `Authorization: Bearer <PAT>`.
3. Never commit. Treat like a password.

### OAuth 2.0 (Authorization Code) — what ClaudeClaw uses
```
GET  https://app.asana.com/-/oauth_authorize
     ?client_id=...&redirect_uri=...&response_type=code&state=...&scope=default
  ↓ user approves
GET  {redirect_uri}?code=...&state=...
  ↓ server exchanges
POST https://app.asana.com/-/oauth_token
     grant_type=authorization_code
     client_id=...&client_secret=...&redirect_uri=...&code=...
  → { access_token, refresh_token, expires_in:3600, data:{gid,name,email} }
```

### Refresh
```
POST https://app.asana.com/-/oauth_token
     grant_type=refresh_token
     client_id=...&client_secret=...&refresh_token=...
  → new access_token (+ possibly rotated refresh_token)
```
Refresh when `Date.now() > expires_at - 59_000`. If Asana rotates the refresh
token, persist the new one.

### Scopes
`default` (full access on behalf of user) is what we use. Finer scopes exist:
`users:read`, `tasks:read`, `tasks:write`, `stories:read`, `stories:write`,
`projects:read`, `projects:write`, `workspaces:read`, etc.

---

## High-signal endpoints

### Users / Workspaces
```
GET /users/me?opt_fields=gid,name,email,workspaces.gid,workspaces.name
GET /workspaces?opt_fields=gid,name,is_organization
GET /workspaces/{gid}/users?opt_fields=gid,name,email
GET /workspaces/{gid}/typeahead?resource_type=user&query=...&count=20
```

### Projects
```
GET    /projects/{gid}?opt_fields=gid,name,color
POST   /projects                  { data:{ workspace, name, notes, color } }
GET    /projects/{gid}/sections
GET    /projects/{gid}/members
```

### Tasks (CRUD)
```
POST   /tasks                     { data:{ name, notes, due_on, projects:[gid], assignee } }
GET    /tasks/{gid}?opt_fields=name,notes,due_on,assignee.name,completed,permalink_url
PUT    /tasks/{gid}               { data:{ name?, notes?, due_on?, assignee?, completed? } }
DELETE /tasks/{gid}                     → { data: {} }
GET    /tasks?project={gid}&completed_since=now&limit=100
GET    /tasks?assignee=me&workspace={gid}&completed_since=now
```

### Subtasks
```
GET    /tasks/{gid}/subtasks
POST   /tasks/{gid}/subtasks      { data:{ name, notes?, due_on?, assignee? } }
```

### Stories (comments)
```
POST   /tasks/{gid}/stories       { data:{ text: "..." } }
                                  { data:{ html_text: "<body>...</body>" } }
GET    /tasks/{gid}/stories?opt_fields=text,html_text,created_at,created_by.name,type
PUT    /stories/{story_gid}       edit a comment
```

### Sections
```
POST   /sections/{gid}/addTask    { data:{ task: "<task_gid>" } }
POST   /projects/{gid}/sections   { data:{ name } }
```

### Custom fields
- Pass GIDs, **not** text values, for `enum` and `multi_enum`.
- Set on task: `PUT /tasks/{gid}  { data:{ custom_fields:{ "<field_gid>": "<enum_gid>" }}}`
- Read: `GET /tasks/{gid}?opt_fields=custom_fields`

### Attachments
```
POST   /attachments   multipart/form-data: file + parent=<task_gid>
GET    /tasks/{gid}/attachments
```

### Webhooks
```
POST   /webhooks                  { data:{ resource:"<gid>", target:"https://...", filters:[...] } }
GET    /webhooks?workspace={gid}
DELETE /webhooks/{gid}
```
- **Handshake:** Asana sends an empty POST with `X-Hook-Secret`. Respond `200`
  echoing the same header. Persist the secret — you will need it to verify events.
- **Event verification:** `X-Hook-Signature: sha256=<hex>` = `HMAC_SHA256(secret, rawBody)`.
  Use `crypto.timingSafeEqual` to compare.
- If you no longer want a webhook, either DELETE it or return HTTP `410` on any
  event — Asana will stop delivering and remove it.

### Batch
```
POST /batch   { data:{ actions:[ {method, relative_path, data}, ... ] } }
```
Up to 10 subrequests per call. Each returned in the same order.

---

## Pagination

Every list endpoint that can return many records supports pagination:

```
GET /tasks?project=...&limit=100
  → { data:[...], next_page: { offset, path, uri } | null }
```
- `limit` — 1–100 (default 50). **Always set explicitly.**
- Follow `next_page.uri` until it's `null`.
- Offsets expire after some time and must come from a *previous* response —
  never construct them yourself.

In ClaudeClaw: `asanaFetchAll<T>(path)` handles this automatically.

---

## Rate limiting

| Tier           | Limit             |
| -------------- | ----------------- |
| Paid           | 150 req/min       |
| Free           | 50 req/min        |
| Concurrent     | 50 concurrent (paid) |
| Search endpoint| 60/min/org extra cap |

On 429:
```
HTTP/1.1 429 Too Many Requests
Retry-After: 30
```
Wait `Retry-After` seconds (cap at 60 to avoid UI hangs), then retry. Client
library retries up to 3 times.

---

## Error codes

| Code | Meaning                          | Common cause                              |
| ---- | -------------------------------- | ----------------------------------------- |
| 400  | Invalid Request                  | Missing required field, bad GID format    |
| 401  | Unauthorized                     | Expired/revoked token → refresh or re-auth|
| 402  | Payment Required                 | Premium feature on free tier              |
| 403  | Forbidden                        | Scope/permissions insufficient            |
| 404  | Not Found                        | GID deleted, or not visible to this token |
| 412  | Precondition Failed              | Sync token expired                        |
| 424  | Failed Dependency                | Batch subrequest fell through             |
| 429  | Too Many Requests                | Respect `Retry-After`                     |
| 500  | Internal Server Error            | Retry with backoff                        |
| 501  | Not Implemented                  | Should not happen in stable API           |
| 503  | Service Unavailable              | Backoff and retry                         |

Response envelope for errors:
```json
{ "errors": [ { "message": "...", "help": "...", "phrase": "..." } ] }
```

---

## opt_fields (response shaping)

Default responses return only `gid`, `name`, `resource_type`. For anything else
pass `opt_fields=a,b,c.nested`:
```
GET /tasks/{gid}?opt_fields=name,notes,due_on,assignee.name,assignee.gid,custom_fields.name,custom_fields.enum_value.name
```

- Cuts payload size
- Makes response shape explicit (self-documenting request)
- Supports dotted paths into related objects
- `opt_pretty=true` for indented JSON (dev only)

---

## Common recipes

### Find a user's GID by name (for assignee)
```
GET /workspaces/{ws}/typeahead?resource_type=user&query=Ruslan&count=5
```

### Create a task assigned to me, due Friday
```
POST /tasks
{
  "data": {
    "name": "Finish deck",
    "assignee": "me",
    "due_on": "2026-04-17",
    "projects": ["<project_gid>"]
  }
}
```

### List only my open tasks in a workspace (paginated)
```
GET /tasks?assignee=me&workspace={ws}&completed_since=now&limit=100&opt_fields=gid,name,due_on,projects.name
```

### Archive a project
```
PUT /projects/{gid}  { "data": { "archived": true } }
```

### Register a webhook that fires on task changes in a project
```
POST /webhooks
{
  "data": {
    "resource": "<project_gid>",
    "target":   "https://example.com/asana/webhook",
    "filters":  [
      { "resource_type": "task", "action": "added" },
      { "resource_type": "task", "action": "changed" },
      { "resource_type": "task", "action": "removed" }
    ]
  }
}
```

---

## MCP vs REST — where does ClaudeClaw stand?

Asana offers two MCP servers for AI clients:
- **v1 beta** `https://mcp.asana.com/sse` — **shuts down 2026-05-11**. Do not use.
- **v2**      `https://mcp.asana.com/v2/mcp` — OAuth2, requires registered client.

ClaudeClaw **does not use MCP** — it ships a hand-rolled OAuth + REST client so
agents call Asana via inline tool syntax (`[ASANA:action:key=v;...]`). This is
narrower than MCP (only the actions we implement) but gives full control over
retries, caching, and Telegram-specific UX. If you ever want to add MCP in
parallel, nothing here blocks it — the REST client is self-contained.

---

## Links

- API reference: https://developers.asana.com/reference
- Full docs (local, 89 pages): `docs/superpowers/asana_FINAL_docs.md`
- Postman collection: https://developers.asana.com/docs/postman-collection
- Node SDK migration (v3): https://developers.asana.com/docs/migration-guide-v3-node-sdk
