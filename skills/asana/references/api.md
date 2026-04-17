# Asana Skill — API Reference

Maps every CLI command to the underlying Asana REST endpoint and params. Use this when something doesn't behave as expected, or when you need to extend `asana.py`.

## Auth
- OAuth 2.0 Authorization Code + refresh rotation (scope `default`)
- Token stored in `asana_tokens` (SQLite) — `access_token`, `refresh_token`, `expires_at`, `user_gid`
- Refresh buffer: 59 s before expiry
- On refresh, if Asana rotates refresh_token, we persist the new one

## Base URL
`https://app.asana.com/api/1.0`

## Commands → Endpoints

### Core
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `me` | GET | `/users/me` | includes workspaces |
| `projects` | GET | `/workspaces/{ws}/projects?archived=false` | non-archived only |
| `all-projects` | GET | `/workspaces/{ws}/projects` | includes archived |
| `tasks <p>` | GET | `/tasks?project={p}` | client-side filter `completed=false` |

### Tasks
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `create <p> <title> [notes]` | POST | `/tasks` | body: `{name, projects:[p], notes?}` |
| `update <t> <title?> <notes?>` | PUT | `/tasks/{t}` | partial update |
| `complete <t>` | PUT | `/tasks/{t}` | body: `{completed: true}` |
| `delete <t>` | DELETE | `/tasks/{t}` | permanent |
| `delete-all <p>` | GET+DELETE | `/tasks?project={p}` then DELETE each | iterates all |
| `delete-pattern <p> <rx>` | GET+DELETE | same as above, filters by regex on `name` | |
| `duplicate <t> [title]` | POST | `/tasks/{t}/duplicate` | body: `{name?, include:[...]}` — async job |
| `set-parent <t> <parent>` | POST | `/tasks/{t}/setParent` | body: `{parent}` or `{parent:null}` |
| `task-projects <t>` | GET | `/tasks/{t}?opt_fields=projects.gid,projects.name` | |
| `task-add-project <t> <p>` | POST | `/tasks/{t}/addProject` | body: `{project}` |
| `task-remove-project <t> <p>` | POST | `/tasks/{t}/removeProject` | body: `{project}` |

### Subtasks
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `subtasks <t>` | GET | `/tasks/{t}/subtasks` | |
| `subtask-create <t> <title>` | POST | `/tasks/{t}/subtasks` | body: `{name}` |

### Search
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `search <p> <q>` | GET | `/tasks?project={p}` | **client-side** substring filter |
| `ftsearch <q> [p]` | GET | `/workspaces/{ws}/tasks/search?text={q}&projects.any={p?}` | **premium** full-text |
| `find-user <name>` | GET | `/workspaces/{ws}/typeahead?resource_type=user&query={name}` | picks first match |

### Assign / move / fields
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `assign <t> <name>` | GET+PUT | typeahead → PUT `/tasks/{t}` `{assignee}` | |
| `move <t> <section>` | GET+GET+POST | get task projects → list sections → `POST /sections/{sid}/addTask` | |
| `setfield <t> <field> <value>` | GET+PUT | get project custom_field_settings → PUT `/tasks/{t}` `{custom_fields:{gid:val}}` | enum value resolved by label |

### Stories (comments)
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `comment <t> <text>` | POST | `/tasks/{t}/stories` | body: `{text}` |
| `stories <t>` | GET | `/tasks/{t}/stories` | |
| `story-edit <s> <text>` | PUT | `/stories/{s}` | body: `{text}` |
| `story-delete <s>` | DELETE | `/stories/{s}` | |

### Followers
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `follow <t> <name>` | GET+POST | typeahead → `POST /tasks/{t}/addFollowers` `{followers:[gid]}` | |
| `unfollow <t> <name>` | GET+POST | typeahead → `POST /tasks/{t}/removeFollowers` `{followers:[gid]}` | |

### Dependencies
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `deps <t>` | GET | `/tasks/{t}/dependencies` | |
| `dep-add <t> <d>` | POST | `/tasks/{t}/addDependencies` | body: `{dependencies:[d]}` |
| `dep-remove <t> <d>` | POST | `/tasks/{t}/removeDependencies` | body: `{dependencies:[d]}` |

### Tags
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `tags` | GET | `/workspaces/{ws}/tags` | |
| `tag-create <name>` | POST | `/tags` | body: `{name, workspace}` |
| `tag-add <t> <tag>` | GET+POST | resolve tag → `POST /tasks/{t}/addTag` `{tag}` | |
| `tag-remove <t> <tag>` | GET+POST | resolve tag → `POST /tasks/{t}/removeTag` `{tag}` | |
| `tag-tasks <tag>` | GET+GET | resolve tag → `/tags/{gid}/tasks` | |

### Sections
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `sections <p>` | GET | `/projects/{p}/sections` | |
| `section-create <p> <name>` | POST | `/projects/{p}/sections` | body: `{name}` |
| `section-delete <s>` | DELETE | `/sections/{s}` | |

### Attachments
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `attachments <t>` | GET | `/tasks/{t}/attachments` | |
| `attach-url <t> <url> [name]` | POST | `/attachments` | body: `{parent, resource_subtype:'external', url, name?}` |
| `attach-delete <a>` | DELETE | `/attachments/{a}` | |

### Users & teams
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `users` | GET | `/workspaces/{ws}/users` | |
| `user <name>` | GET+GET | typeahead → `/users/{gid}` | |
| `teams` | GET | `/organizations/{ws}/teams` (fallback `/users/me/teams?organization={ws}`) | |

### Project extras
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `project-update <p> <name>` | PUT | `/projects/{p}` | body: `{name}` |
| `project-counts <p>` | GET | `/projects/{p}/task_counts` | num_tasks, num_incomplete_tasks, num_completed_tasks, num_milestones |
| `project-members <p>` | GET | `/projects/{p}?opt_fields=members.gid,members.name` | |

### Portfolios (premium)
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `portfolios` | GET | `/portfolios?workspace={ws}&owner={me}` | |
| `portfolio-items <pf>` | GET | `/portfolios/{pf}/items` | |
| `portfolio-add <pf> <item>` | POST | `/portfolios/{pf}/addItem` | body: `{item}` |
| `portfolio-remove <pf> <item>` | POST | `/portfolios/{pf}/removeItem` | body: `{item}` |

### Goals (premium)
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `goals` | GET | `/goals?workspace={ws}` | |
| `goal-create <title> [ws]` | POST | `/goals` | body: `{name, workspace}` |
| `goal-stories <g>` | GET | `/status_updates?parent={g}` | goal status updates (not stories) |

### Webhooks
| Command | Method | Endpoint | Notes |
|---------|--------|----------|-------|
| `webhooks` | GET | `/webhooks?workspace={ws}` | lists all active |
| `webhook-delete <w>` | DELETE | `/webhooks/{w}` | registration stays in Telegram `/asana webhook register` |

## Pagination
`fetch_all()` drives every list call. Sets `limit=100`, follows `next_page.offset` until exhausted. Safe for projects with thousands of tasks.

## Retry / Rate limit
- 429 → read `Retry-After`, cap at 60 s, retry up to 3×
- 401 → print clear message and exit (agent relays `/asana auth` to user)
- 402 → premium feature blocked; print and exit
- Network errors → print exception, exit 1

## Name → GID resolution

### Users
`GET /workspaces/{ws}/typeahead?resource_type=user&query={name}` — picks first match. Works for partial Latin names; Cyrillic queries may not match Latin-stored profiles.

### Sections
`GET /projects/{p}/sections` — exact case-insensitive match first, then substring fallback.

### Tags
`GET /workspaces/{ws}/tags` — exact case-insensitive name match.

### Custom fields
`GET /projects/{p}?opt_fields=custom_field_settings.custom_field.*` — case-insensitive name match. For `enum` subtype, looks up the option GID by its label.

For `number` subtype, casts to float.
For anything else, passes the raw string.

## Extending

Add a new command:
1. Add `cmd_foo()` function
2. Add `elif cmd == 'foo':` in `main()`
3. Update USAGE docstring
4. Update SKILL.md's "All Commands" section
5. Add row to this api.md table

Keep output plain-text with one-line summary so the agent can quote it verbatim.
