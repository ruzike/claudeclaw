---
name: asana
description: "Manage Asana projects, tasks, sections, assignees, comments, custom fields, tags, followers, dependencies, attachments, portfolios, goals and webhooks via a single Python CLI. Use when any agent needs to: create/update/complete/delete/search tasks; list or filter by assignee, tag, due date; manage subtasks; assign people; move between sections; set custom fields; add/remove followers; link dependencies; add comments; tag tasks; attach URLs; list workspace users/teams/portfolios/goals; manage webhooks; bulk-delete. Triggers on: создать задачу, удалить задачи, назначить на, переместить в, закрыть задачу, подзадача, подписать, зависимость, тег, вложение, портфолио, цель, создать секцию, create task, delete all tasks, assign, move to section, follow, dependency, tag, attachment, portfolio, goal, webhook."
---

# Asana Skill

Manage AXIS Asana workspace via a single Python CLI (`asana.py`, 50+ commands).
One bash command = one complete action; agent reads plain-text output and reports to user — no multi-turn chains.

## Quick Start

```bash
SCRIPT=/home/claw/claudeclaw/skills/asana/scripts/asana.py

# Все проекты
python3 $SCRIPT projects

# Задачи в проекте
python3 $SCRIPT tasks 1214072670665925

# Создать задачу
python3 $SCRIPT create 1214072670665925 'Завершить визуализации ЖК Токио до 2026-04-25' 'А3, 12 листов'

# Удалить ВСЕ задачи в проекте (одна команда — полный batch)
python3 $SCRIPT delete-all 1214072670665925

# Удалить по шаблону (regex)
python3 $SCRIPT delete-pattern 1214072670665925 '🧪'

# Назначить / переместить / установить поле — по имени, GID резолвится внутри
python3 $SCRIPT assign 1210000000000001 Мирас
python3 $SCRIPT move   1210000000000001 Done
python3 $SCRIPT setfield 1210000000000001 Приоритет High

# Комментарий / поиск / полнотекстовый поиск
python3 $SCRIPT comment  1210000000000001 'Готово, проверяй'
python3 $SCRIPT search   1214072670665925 'визуализация'
python3 $SCRIPT ftsearch 'смета' 1214072670665925
```

## Projects

| GID | Project |
|-----|---------|
| 1214072670665925 | АЭРОПОРТ |
| 1214091105726186 | CED TOWERS |
| 1214092334090651 | ЖК ЛОНДОН |
| 1214097006256981 | ЖК ТОКИО |
| 1214097006341278 | ЕСИЛЬ СИТИ 2 |
| 1214101831894821 | СЭД ОФИС |

Run `python3 $SCRIPT projects` for the canonical list.

## Members

| GID | Member |
|-----|--------|
| 1214072869430542 | Ruslan Khalitov (владелец) |

`python3 $SCRIPT assign/follow/user <name>` резолвит имя через typeahead. Для кириллических имён собственных используй Latin-написание если задано в профиле (напр. `Ruslan`, `Miras`, `Bakhytzhan`).

## All Commands

### Core
```
asana.py me                                     — current user + workspace
asana.py projects                               — non-archived projects
asana.py all-projects                           — all projects (incl archived)
asana.py tasks <project_id>                     — open tasks in project
```

### Tasks
```
asana.py create <project_id> 'Title' [Notes]    — create task
asana.py update <task_id> 'Title' [Notes]       — update task
asana.py complete <task_id>                     — complete task
asana.py delete <task_id>                       — delete task
asana.py delete-all <project_id>                — delete ALL tasks in project
asana.py delete-pattern <project_id> 'regex'    — delete by regex
asana.py duplicate <task_id> [new_title]        — duplicate task (async job)
asana.py set-parent <task_id> <parent_id>       — attach/detach as subtask
asana.py task-projects <task_id>                — projects task belongs to
asana.py task-add-project <task_id> <project_id>    — add to project
asana.py task-remove-project <task_id> <project_id> — remove from project
```

### Subtasks
```
asana.py subtasks <task_id>                     — list subtasks
asana.py subtask-create <task_id> 'Title'       — create subtask
```

### Search
```
asana.py search <project_id> 'query'            — substring search (local filter)
asana.py ftsearch 'query' [project_id]          — full-text search (premium)
asana.py find-user 'name'                       — typeahead user lookup
```

### Assign / move / fields
```
asana.py assign   <task_id> <user_name>         — assign by name
asana.py move     <task_id> <section_name>      — move to section by name
asana.py setfield <task_id> <field> <value>     — custom field by name (enum-option resolved by label)
```

### Stories (comments)
```
asana.py comment       <task_id> 'text'         — add comment
asana.py stories       <task_id>                — list stories
asana.py story-edit    <story_id> 'text'        — edit own comment
asana.py story-delete  <story_id>               — delete comment
```

### Followers
```
asana.py follow   <task_id> <user_name>         — add follower by name
asana.py unfollow <task_id> <user_name>         — remove follower by name
```

### Dependencies
```
asana.py deps        <task_id>                  — list dependencies
asana.py dep-add     <task_id> <dep_task_id>    — add dependency
asana.py dep-remove  <task_id> <dep_task_id>    — remove dependency
```

### Tags
```
asana.py tags                                   — list workspace tags
asana.py tag-create 'name'                      — create tag
asana.py tag-add    <task_id> <tag_name>        — add tag to task
asana.py tag-remove <task_id> <tag_name>        — remove tag from task
asana.py tag-tasks  <tag_name>                  — tasks with tag
```

### Sections
```
asana.py sections         <project_id>          — list sections
asana.py section-create   <project_id> 'name'   — create section
asana.py section-delete   <section_id>          — delete section
```

### Attachments
```
asana.py attachments    <task_id>               — list attachments
asana.py attach-url     <task_id> <url> [name]  — attach external URL
asana.py attach-delete  <attachment_id>         — delete attachment
```

### Users & teams
```
asana.py users                                  — workspace users
asana.py user <name>                            — user details by name
asana.py teams                                  — workspace teams
```

### Project extras
```
asana.py project-update  <project_id> 'name'    — rename project
asana.py project-counts  <project_id>           — task counts (total/open/done/milestones)
asana.py project-members <project_id>           — members of project
```

### Portfolios (premium)
```
asana.py portfolios                             — list my portfolios
asana.py portfolio-items    <portfolio_id>      — items in portfolio
asana.py portfolio-add      <portfolio_id> <project_id>   — add project
asana.py portfolio-remove   <portfolio_id> <project_id>   — remove project
```

### Goals (premium)
```
asana.py goals                                  — list workspace goals
asana.py goal-create  'title' [workspace_gid]   — create goal
asana.py goal-stories <goal_id>                 — goal status updates
```

### Webhooks
```
asana.py webhooks                               — list active webhooks
asana.py webhook-delete <webhook_id>            — delete webhook
```

## Config & Auth

- **DB:** `/home/claw/claudeclaw/store/claudeclaw.db` — таблица `asana_tokens`
- **Env:** `/home/claw/claudeclaw/.env` — `ASANA_CLIENT_ID`, `ASANA_CLIENT_SECRET`
- **Token refresh:** автоматический, mirrors `src/asana-oauth.ts`. При 401 → `/asana auth` в Telegram.
- **Rate limit:** 429 с `Retry-After` (до 3 ретраев)
- **Pagination:** прозрачная (`limit=100` + `next_page.offset`)

Полная таблица эндпоинтов: `references/api.md`.

## Rules (АСБ)

Перед `create` / `subtask-create`:
- Заголовок с результативного глагола (Создать / Сдать / Внедрить / Разработать / Завершить / Отправить)
- Минимум 5 слов, понятна вне контекста
- В notes — измеримый результат и срок

Перед `delete` / `delete-all` / `delete-pattern` / `webhook-delete` / `attach-delete` / `story-delete` / `section-delete` / `portfolio-remove`:
- Если пользователь уже сказал «удали» — выполняй сразу, второго подтверждения не спрашивай
- Если команда пришла без явного delete-намерения — уточни

Premium-команды (`ftsearch`, `portfolios`, `goals`, `list_portfolios`): при 402 сообщи «требуется премиум Asana» и предложи `search` как альтернативу.
