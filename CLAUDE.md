# CLAUDE.md — ClaudeClaw Multi-Agent Gateway
# Версия: 2.0
# Дата: 2026-04-13
# Автор: Руслан Халитов (собственник AXIS Studio)

---

## ЧТО ЭТО ЗА ПРОЕКТ

ClaudeClaw — мультиагентный Telegram gateway на базе Claude Agent SDK.
Цель: 8 AI-агентов автономно управляют компанией (архитектурная студия AXIS).
Методология: Академия Системного Бизнеса (АСБ).
Целевая автономность: 95%.

## ТЕКУЩЕЕ СОСТОЯНИЕ (v1)

ClaudeClaw v1 УЖЕ работает в production:
- Сервер: Hetzner VPS, Ubuntu 24.04, Helsinki
- Бот: @axis_chief_bot (Grammy + Claude Agent SDK)
- Сервис: systemd `claudeclaw.service`, user `claw`
- Production: /home/claw/claudeclaw/
- Dev: /root/claudeclaw/
- БД: SQLite (better-sqlite3, WAL mode)
- Память: FTS5 + salience decay
- Голос: Groq Whisper STT
- Auth: Claude CLI OAuth (НЕ API key)
- Scheduler: cron-based, 60s poll

### Архитектура v1:
```
Telegram → bot.ts (grammy) → memory.ts (FTS5 context) → agent.ts → Claude SDK query()
                                                                        ↓
                                                               claude CLI subprocess
                                                               (OAuth, bypassPermissions)
```

### Файлы v1:
```
src/
  index.ts       — Entry point, startup, PID lock, graceful shutdown
  agent.ts       — Claude SDK query(), CLAUDE.md prepend, session resume
  bot.ts         — Telegram handlers (text, voice, photo, document)
  config.ts      — Env reading, constants, paths
  db.ts          — SQLite schema (sessions, memories, memories_fts, scheduled_tasks)
  env.ts         — .env file parser (не process.env)
  memory.ts      — FTS5 search, salience decay, conversation save
  scheduler.ts   — Cron poll, runAgent per task
  schedule-cli.ts — CLI для управления cron задачами
  logger.ts      — pino + pino-pretty
  media.ts       — Telegram file download, prompt builders
  voice.ts       — Groq Whisper transcription
```

## ЧТО СТРОИМ (v2 — мультиагентность)

### 8 агентов (по фазам):

**Фаза 1 (MVP) — 3 агента:**
1. Личный Ассистент — фильтр входящих, делегирование, календарь
2. Операционный Координатор — управление командой, задачи, спринты
3. ОКК Контролёр — контроль качества, журнал роста, нарушения

**Фаза 2 (Расширение) — +3 агента:**
4. Стратег — долгосрочное планирование, аналитика рынка
5. Внедренец-Системщик — регламенты, ДИ, процессы
6. Финансовый Аналитик — бюджет, P&L, прогнозы

**Фаза 3 (Полная автономия) — +2 агента:**
7. HR & Рекрутер — найм, онбординг, аттестации
8. Продажный Эксперт — воронка, CRM, скрипты

### Что нужно добавить в v1 для мультиагентности:

1. **Router** — маршрутизация сообщений к нужному агенту
2. **Agent Registry** — конфиг агентов (SOUL.md, модель, tools, temperature)
3. **Agent-to-Agent Communication** — межагентные вызовы через tool use
4. **Per-Agent Memory** — изолированная память для каждого агента
5. **Per-Agent Sessions** — отдельные Claude sessions
6. **Multi-Bot Support** — несколько Telegram ботов (или один с routing)
7. **SOUL.md System** — файлы персональности для каждого агента

## АРХИТЕКТУРА v2

```
Telegram Bot(s)
    │
    ▼
router.ts (определяет какой агент нужен)
    │
    ├── /start, /agent <name>, /chatid — команды
    ├── Keyword routing (опционально)
    └── Default agent (Личный Ассистент)
    │
    ▼
agent-registry.ts (загружает конфиг агента)
    │
    ├── agents/assistant/SOUL.md
    ├── agents/ops-coordinator/SOUL.md
    ├── agents/qc-officer/SOUL.md
    └── agents/{id}/SOUL.md
    │
    ▼
agent.ts (расширенный)
    │
    ├── Загружает SOUL.md конкретного агента (вместо общего CLAUDE.md)
    ├── Использует per-agent session
    ├── Использует per-agent memory
    └── Имеет доступ к inter-agent tools
    │
    ▼
Claude SDK query() → claude CLI subprocess
```

### Структура файлов v2:
```
/home/claw/claudeclaw/
├── CLAUDE.md              ← ЭТО ЧТО СЕЙЧАС ЧИТАЕШЬ
├── src/
│   ├── index.ts           — Entry (без изменений)
│   ├── agent.ts           — МОДИФИЦИРОВАТЬ: per-agent SOUL.md
│   ├── bot.ts             — МОДИФИЦИРОВАТЬ: router integration
│   ├── router.ts          — НОВЫЙ: маршрутизация к агентам
│   ├── agent-registry.ts  — НОВЫЙ: реестр агентов, загрузка конфигов
│   ├── inter-agent.ts     — НОВЫЙ: agent-to-agent communication
│   ├── config.ts          — расширить paths
│   ├── db.ts              — расширить schema (agent_id в sessions/memories)
│   ├── memory.ts          — МОДИФИЦИРОВАТЬ: per-agent memory
│   ├── scheduler.ts       — расширить: agent_id per task
│   ├── schedule-cli.ts    — без изменений
│   ├── logger.ts          — без изменений
│   ├── media.ts           — без изменений
│   ├── voice.ts           — без изменений
│   └── env.ts             — без изменений
├── agents/                — НОВАЯ ПАПКА
│   ├── assistant/
│   │   └── SOUL.md        — System prompt Личного Ассистента
│   ├── ops-coordinator/
│   │   └── SOUL.md        — System prompt Ops Координатора
│   ├── qc-officer/
│   │   └── SOUL.md        — System prompt ОКК Контролёра
│   └── _template/
│       └── SOUL.md        — Шаблон для новых агентов
├── store/
│   └── claudeclaw.db      — SQLite (расширенная schema)
├── workspace/
│   └── uploads/
├── package.json
├── tsconfig.json
└── .env
```

## ПЛАН РАБОТ (пошаговый)

### ✅ ЭТАП 1: Agent Registry + SOUL.md система (завершён 2026-04-13)
**Задача:** Создать систему регистрации агентов и загрузки персональности
- ✅ Создан `src/agent-registry.ts` (AgentConfig, loadAgentRegistry, listAgents, loadSoulMd)
- ✅ Создана папка `agents/` с SOUL.md для 3 MVP агентов
- ✅ Модифицирован `agent.ts`: принимает `agentId`, загружает SOUL.md через loadSoulMd()
- ✅ Добавлен `AGENTS_DIR` в `config.ts`

### ✅ ЭТАП 2: Per-Agent Memory и Sessions (завершён 2026-04-13)
**Задача:** Изолировать память и сессии по агентам
- ✅ `sessions`: пересоздан с composite PK (chat_id, agent_id)
- ✅ `memories`: ALTER TABLE ADD COLUMN agent_id
- ✅ `scheduled_tasks`: ALTER TABLE ADD COLUMN agent_id
- ✅ Модифицирован `memory.ts`: buildMemoryContext и saveConversationTurn с agentId
- ✅ Автомиграция: старые записи → agent_id = 'assistant'

### ✅ ЭТАП 3: Router (завершён 2026-04-13)
**Задача:** Маршрутизация сообщений к правильному агенту
- ✅ Создан `src/router.ts` (chat_routing таблица, in-memory cache)
- ✅ Команда `/agents` — список с ✅ на текущем агенте
- ✅ Команда `/agent <id>` — переключение агента
- ✅ Default agent = assistant, sticky routing в БД
- ✅ handleMessage() передаёт agentId во все вызовы

### ✅ ЭТАП 4: Inter-Agent Communication (завершён 2026-04-13)
**Задача:** Агенты вызывают друг друга
- ✅ Создан `src/inter-agent.ts`
- ✅ callAgent(from, to, message, depth): max depth 3, timeout 120s
- ✅ Честные ошибки — без симуляции ответов
- ⏳ Подключение как Claude tool — требует правок SOUL.md (следующий шаг)

### ✅ ЭТАП 5: Scheduler v2 (завершён 2026-04-13)
**Задача:** Cron-задачи привязаны к агентам
- ✅ agent_id в scheduled_tasks (с миграцией)
- ✅ CLI: `schedule create "<prompt>" "<cron>" <chat_id> [agent_id]`
- ✅ list показывает agent_id
- ✅ Уведомление: "⏰ [Название агента] выполняет: ..."

## ПРАВИЛА РАБОТЫ

### Для Claude Code:
1. **НЕ ломай production** — бот @axis_chief_bot должен работать непрерывно
2. **Работай в /root/claudeclaw/** — dev копия, НЕ в /home/claw/claudeclaw/
3. **Тестируй перед деплоем** — `npm run typecheck` + `npm run build`
4. **Деплой** — скопировать dist/ в /home/claw/claudeclaw/dist/ + `sudo systemctl restart claudeclaw`
5. **Git commit** после каждого завершённого этапа
6. **Миграции БД** — обратная совместимость, НЕ удалять данные
7. **Один этап = один диалог** — не мешай этапы в одной сессии

### Стиль кода:
- TypeScript strict mode
- ESM modules (import/export)
- Prepared statements для SQLite
- pino для логирования
- Без внешних HTTP-фреймворков (бот = Telegram long-poll)
- Комментарии на английском, SOUL.md на русском

### Безопасность:
- НЕ хранить API ключи в коде
- НЕ коммитить .env в git
- ALLOWED_CHAT_ID проверяется для каждого сообщения
- Агенты НЕ могут выполнять финансовые операции без одобрения

## КОНТЕКСТ БИЗНЕСА

### Компания: AXIS Studio (архитектурное проектирование)
- Собственник: Руслан Халитов (Костанай, KZ)
- Команда: Мирас (чертежи/визуализация), Бахытжан (просчёты)
- Клиенты: CED GROUP, K7 GROUP, BAZIS-A
- Проекты: ЖК ТОКИО, ЖК ЛОНДОН, АЭРОПОРТ, CED TOWERS, ЕСИЛЬ СИТИ 2

### Методология: АСБ (Академия Системного Бизнеса)
- Формула делегирования: ЗАЧЕМ + РЕЗУЛЬТАТ + ГЛАГОЛ + ПЕРВЫЙ ШАГ
- PDCA-цикл для всех задач
- Матрица Эйзенхауэра для приоритизации
- ОКК: Журнал роста, точки роста (не "нарушения"), справочник нарушений

## ЗАВИСИМОСТИ

```json
{
  "@anthropic-ai/claude-agent-sdk": "^0.1.0",
  "better-sqlite3": "^11.3.0",
  "cron-parser": "^4.9.0",
  "grammy": "^1.30.0",
  "pino": "^9.5.0",
  "pino-pretty": "^11.3.0"
}
```

Node.js ≥ 20, TypeScript ^5.6.3, tsx для dev.
Auth: Claude CLI OAuth (claude v2.1.104).

## ИЗВЕСТНЫЕ ПРОБЛЕМЫ v1

1. NODE_ENV не установлен → pino-pretty в production
2. /memory команда указана в /start но не реализована
3. buildVideoMessage() — dead code (нет video handler)
4. Нет swap на сервере (298 MB free RAM, пик 477 MB)
5. ANTHROPIC_API_KEY отсутствует (используется CLI OAuth)

## НАЧАЛО РАБОТЫ

При каждом новом диалоге:
1. Прочитай этот файл
2. Определи текущий ЭТАП
3. Спроси: "Какой этап делаем?" если не указано
4. Работай в /root/claudeclaw/
5. После завершения этапа — обнови этот файл (отметь этап как ✅)

---

## Asana Integration — Knowledge Base

ClaudeClaw интегрируется с Asana через **собственный OAuth2 + REST-клиент** (не MCP).
Весь Asana-код живёт в `src/asana-*.ts`. Полная офиц. документация Asana (89 страниц,
~660 KB) лежит в `docs/superpowers/asana_FINAL_docs.md` — это единственный источник
истины для деталей API. Краткий cheat-sheet: `docs/asana_quick_reference.md`.

### Архитектура

```
Telegram /asana <cmd>   ─┐
                         ├─► asana-commands.ts  (grammy subcommand router)
Claude tool [ASANA:*]   ─┤
                         ├─► asana-tools.ts     (parser + executor)
                         │
                         └─► asana-client.ts    (REST wrappers, pagination, 429 retry)
                                 │
                                 └─► asana-oauth.ts   (token lifecycle)
                                         │
                                         └─► db.ts (asana_tokens, asana_webhooks)

Asana → HTTPS callback → asana-webhook.ts (HMAC verify) → Telegram уведомление
```

### Ключевые факты
- **Base URL:** `https://app.asana.com/api/1.0` (константа `BASE` в `asana-client.ts`)
- **Auth:** OAuth 2.0 Authorization Code + refresh token rotation (scope `default`)
- **Redirect URI:** должен совпадать с настройкой в developer console (см. `.env`)
- **Webhook target:** публичный HTTPS endpoint (`ASANA_WEBHOOK_TARGET` + `/asana/webhook`);
  Asana отклоняет plain HTTP.
- **Все ID в Asana = GIDs** (строки, не числа — хранить/передавать как string).
- **Пагинация** — каждый list endpoint может вернуть `next_page.offset`. Обёртка
  `asanaFetchAll<T>()` в `asana-client.ts` сама прогоняет все страницы (limit=100).
- **Rate limit:** 150 req/min (paid), 50 req/min (free). На 429 клиент ждёт
  `Retry-After` (capped at 60s) и повторяет до 3 раз.
- **opt_fields:** всегда указывать — уменьшает payload и явно декларирует поля.
- **Custom fields:** для enum передавать GID значения, не текст.
- **Webhook HMAC:** секрет приходит в handshake (`x-hook-secret`), сохраняется в
  `asana_webhooks.secret`, валидируется для каждого события через
  `crypto.timingSafeEqual`.

### Реализованные операции (`src/asana-client.ts`)
| Функция                     | Endpoint                                   |
| --------------------------- | ------------------------------------------ |
| `getMe()`                   | GET /users/me                              |
| `listWorkspaces()`          | GET /workspaces                            |
| `listProjects()`            | GET /projects/{gid} (iterated)             |
| `createProject(params)`     | POST /projects                             |
| `listTasks(opts)`           | GET /tasks?project=…                       |
| `listMyTasks(ws?)`          | GET /tasks?assignee=me&workspace=…         |
| `getTask(gid)`              | GET /tasks/{gid}                           |
| `createTask(params)`        | POST /tasks                                |
| `updateTask(gid, params)`   | PUT /tasks/{gid}                           |
| `completeTask(gid)`         | PUT /tasks/{gid} (completed=true)          |
| `deleteTask(gid)`           | DELETE /tasks/{gid}                        |
| `listSubtasks(gid)`         | GET /tasks/{gid}/subtasks                  |
| `createSubtask(p, params)`  | POST /tasks/{gid}/subtasks                 |
| `addComment(gid, text)`     | POST /tasks/{gid}/stories                  |
| `listStories(gid)`          | GET /tasks/{gid}/stories                   |
| `listSections(projGid)`     | GET /projects/{gid}/sections               |
| `addTaskToSection(s, t)`    | POST /sections/{gid}/addTask               |
| `listMembers(projGid)`      | GET /projects/{gid}/members                |
| `searchTypeahead(ws, q, …)` | GET /workspaces/{gid}/typeahead            |
| `registerWebhook(r, url)`   | POST /webhooks                             |
| `listWebhooksRemote(ws)`    | GET /webhooks?workspace=…                  |
| `deleteWebhookRemote(gid)`  | DELETE /webhooks/{gid}                     |

### Claude tool protocol (`src/asana-tools.ts`)
Claude вызывает операции inline через `[ASANA:action:key=value;key=value]`:
- `create_task` — `name`, `notes`, `due_on`, `project_id`, `assignee_gid`
- `update_task` — `task_id`, `name?`, `notes?`, `due_on?`, `assignee_gid?`
- `complete_task` — `task_id`
- `delete_task` — `task_id`
- `create_project` — `name`, `notes`, `color`
- `add_comment` — `task_id`, `text`, `html?` (true|false)
- `create_subtask` — `parent_id`, `name`, `notes?`, `due_on?`, `assignee_gid?`
- `find_user` — `query`, `workspace_gid?` (typeahead для резолва имени → GID)

Разделитель — `;` (не `,`), чтобы в названиях можно было использовать запятые.

### Telegram `/asana` subcommands (`src/asana-commands.ts`)
`auth` · `status` · `me` · `workspaces` · `mine` · `projects` · `tasks [проект]`
· `create <название>` · `delete <gid>` · `comment <gid> <текст>` · `subtasks <gid>`
· `project create <название>` · `webhook register | list | delete <gid>`

### Переменные окружения (`.env`)
```
ASANA_CLIENT_ID       — client_id из developer console
ASANA_CLIENT_SECRET   — client_secret
ASANA_REDIRECT_URI    — должен точно совпадать с настройкой приложения (HTTPS)
ASANA_WEBHOOK_PORT    — порт локального HTTP-сервера (по умолч. 3456)
ASANA_WEBHOOK_TARGET  — публичный HTTPS URL (nginx → localhost:PORT)
ASANA_PROJECT_IDS     — через запятую, проекты доступные агентам
```

### Типовые ошибки и их причины
- `401 Unauthorized` → истёк `access_token` и `doRefresh()` не отработал.
  Смотри `src/asana-oauth.ts:getValidToken()` — на каждом вызове проверяется
  `expires_at - 59s`. Если refresh упал, переавторизуйтесь: `/asana auth`.
- `403 Forbidden on webhook registration` → аккаунт не имеет admin-прав на проект
  или target URL не отвечает 200 на handshake.
- `400 Invalid state` на OAuth callback → пользователь прошёл по старой ссылке;
  state истекает за 10 минут (`STATE_TTL_MS` в `asana-oauth.ts`).
- `429 Too Many Requests` → клиент автоматически ждёт `Retry-After` до 3 раз.
- Webhook silent fail → проверь `x-hook-signature`; секрет в `asana_webhooks` должен
  быть не пустой (заполняется при handshake).

### Deprecation awareness
- Asana MCP v1 beta (`https://mcp.asana.com/sse`) **выключается 2026-05-11**.
- MCP v2 (`https://mcp.asana.com/v2/mcp`) требует OAuth2 с client_id — мы MCP
  **не используем**, строим поверх прямого REST. Никаких миграций не требуется.

---

## Asana Agent Guide

Полный справочник для агента по работе с Asana через `[ASANA:action:key=value;key=value]`.

### 1. Что такое Asana

Asana — система управления работой. Модель данных («Work Graph»):

- **Workspace** / Organization — корневая единица; у нас один AXIS Studio workspace.
- **Team** — группа людей внутри workspace (проектирование, визуализация и т.д.).
- **Project** — контейнер задач для одной инициативы (ЖК ТОКИО, АЭРОПОРТ). Имеет цвет, секции, участников, custom fields.
- **Section** — колонка внутри проекта (To do / In progress / Done).
- **Task** — единица работы. Имеет name, notes, assignee, due_on, completed, parent (подзадача), dependencies, followers, tags, projects (может быть в нескольких), custom_fields.
- **Subtask** — задача с parent ≠ null.
- **Story** — событие/комментарий на задаче (или goal).
- **Tag** — workspace-wide метка (legacy-way группировки).
- **Custom field** — дополнительное поле (text / number / enum / multi_enum / date / people). Живёт в workspace, подключается к проекту через custom_field_settings.
- **Portfolio** — набор проектов для отчётности на уровне руководителя (premium).
- **Goal** — измеримая цель на уровне workspace/team (premium).
- **Attachment** — файл или URL, прикреплённый к задаче.
- **Webhook** — Asana шлёт события в наш endpoint при изменениях.

Все ID в Asana — **GID (строки), не числа**. Храните как string.

### 2. Формат вызова

```
[ASANA:action_name:key1=value1;key2=value2]
```

- Разделитель параметров — `;` (точка с запятой), **НЕ запятая**.
- Запятая внутри значения означает список (для полей `user_ids`, `project_ids`, `tag_ids`, `dependency_ids`, `dependent_ids`, `include`).
- Пропустите пустые поля — агент не отправит их в API.
- Можно вызвать несколько действий в одном ответе — все исполнятся по очереди.

### 3. Все 54 действия (компактная таблица)

Обязательные параметры **жирным**. `ws?` = `workspace_gid` (опционально, берётся из профиля).

#### Задачи — создание / изменение
| Action | Params | What it does |
|---|---|---|
| `create_task` | **name**, notes?, due_on?, project_id?, assignee_gid? | Создаёт задачу. Если project_id не указан — идёт в `ASANA_PROJECT_IDS[0]`. |
| `update_task` | **task_id**, name?, notes?, due_on?, assignee_gid? | Обновляет поля. Все опциональны — что передали, то и поменяется. |
| `complete_task` | **task_id** | Отмечает выполненной. |
| `delete_task` | **task_id** | Удаляет навсегда. **Требовать подтверждение.** |
| `duplicate_task` | **task_id**, **name**, include? | Клонирует. include — список через `,`: notes, assignee, subtasks, attachments, tags, followers, projects, dates, dependencies, parent. Возвращает job gid (async). |
| `set_parent` | **task_id**, parent_id? | Делает подзадачей (parent_id) или отсоединяет (parent_id пустой). |
| `create_subtask` | **parent_id**, **name**, notes?, due_on?, assignee_gid? | Создаёт подзадачу. Альтернатива: `create_task` + `set_parent`. |

#### Поиск
| Action | Params | What it does |
|---|---|---|
| `find_task` | **query**, ws? | Быстрый typeahead по названию (до 10). Для коротких запросов. |
| `search_tasks` | text?, completed?, project_ids?, assignee_gids?, tag_ids?, due_before?, due_after?, sort_by?, sort_ascending?, limit?, ws? | Full-text с фильтрами (premium). sort_by: due_date / created_at / completed_at / likes / modified_at. |
| `find_user` | **query**, ws? | Typeahead по имени → GID. **Использовать перед каждым assignee.** |
| `find_by_custom_id` | **custom_id**, ws? | По человеко-читаемому ID (напр. "AX-42"). |

#### Комментарии / история
| Action | Params | What it does |
|---|---|---|
| `add_comment` | **task_id**, **text**, html? | html=true → text трактуется как HTML. |
| `list_stories` | **task_id** | История задачи (комментарии + системные события). |
| `edit_comment` | **story_id**, text? или html? | Редактирует свой комментарий. |
| `delete_comment` | **story_id** | Удаляет комментарий. |

#### Секции
| Action | Params | What it does |
|---|---|---|
| `list_sections` | **project_id** | Секции проекта. |
| `create_section` | **project_id**, **name** | Создаёт секцию. |
| `update_section` | **section_id**, **name** | Переименовывает. |
| `delete_section` | **section_id** | Удаляет. |
| `move_task` | **task_id**, **section_id** | Перемещает задачу в секцию. |
| `section_tasks` | **section_id**, include_completed? | Задачи в секции. |

#### Custom fields
| Action | Params | What it does |
|---|---|---|
| `list_custom_fields` | **project_id** | Поля проекта + enum options (с GID). **Вызвать перед `set_custom_field` если GID неизвестен.** |
| `list_workspace_custom_fields` | ws? | Глобальные поля workspace. |
| `get_custom_field` | **field_gid** | Детали поля, тип, все enum options. |
| `get_task_fields` | **task_id** | Читает задачу со всеми custom_field значениями. |
| `set_custom_field` | **task_id**, **field_gid**, **value** | Устанавливает значение. Text/number → как есть. Enum → GID опции. Multi_enum → GIDs через `,`. Date → "YYYY-MM-DD". People → user GID. `null` или пусто → очистить. |

#### Подписчики / зависимости
| Action | Params | What it does |
|---|---|---|
| `add_followers` | **task_id**, **user_ids** (csv) | Подписать. **Нужно для @-mention нотификации.** |
| `remove_followers` | **task_id**, **user_ids** (csv) | Отписать. |
| `list_dependencies` | **task_id** | Задачи, от которых зависит эта. |
| `list_dependents` | **task_id** | Задачи, которые ждут эту. |
| `add_dependencies` | **task_id**, **dependency_ids** (csv) | Добавить зависимости. |
| `remove_dependencies` | **task_id**, **dependency_ids** (csv) | Убрать. |
| `add_dependents` | **task_id**, **dependent_ids** (csv) | Обратный вариант. |
| `remove_dependents` | **task_id**, **dependent_ids** (csv) | |

#### Задача ↔ проекты
| Action | Params | What it does |
|---|---|---|
| `add_project_to_task` | **task_id**, **project_id**, section_id? | Добавить задачу в ещё один проект. section_id кладёт сразу в секцию. |
| `remove_project_from_task` | **task_id**, **project_id** | Убрать из проекта. |
| `list_task_projects` | **task_id** | В каких проектах задача. |

#### Теги
| Action | Params | What it does |
|---|---|---|
| `list_tags` | ws? | Теги workspace. |
| `create_tag` | **name**, color?, ws? | Создать тег. |
| `list_tag_tasks` | **tag_id** | Задачи с тегом. |
| `list_task_tags` | **task_id** | Теги задачи. |
| `add_tag` | **task_id**, **tag_id** | |
| `remove_tag` | **task_id**, **tag_id** | |

#### Проекты
| Action | Params | What it does |
|---|---|---|
| `create_project` | **name**, notes?, color? | color: light-green/light-blue/light-red/… |
| `get_project` | **project_id** | Имя, notes, archived. |
| `update_project` | **project_id**, name?, notes?, color?, archived? | archived=true архивирует. |
| `list_workspace_projects` | archived?, ws? | Все проекты workspace (не ограничено ASANA_PROJECT_IDS). |
| `project_task_counts` | **project_id** | Счётчики: всего, открытых, закрытых, вех. |

#### Пользователи / команды
| Action | Params | What it does |
|---|---|---|
| `get_user` | **user_id** | Имя, email. |
| `list_workspace_users` | ws? | Все пользователи workspace. |
| `list_teams` | ws? | Команды workspace. |
| `list_team_projects` | **team_id** | Проекты команды. |

#### Портфолио (premium)
| Action | Params | What it does |
|---|---|---|
| `list_portfolios` | owner_gid?, ws? | owner_gid по умолчанию = текущий пользователь. |
| `list_portfolio_items` | **portfolio_id** | Проекты в портфолио. |
| `add_portfolio_item` | **portfolio_id**, **item_id** | Добавить проект. |
| `remove_portfolio_item` | **portfolio_id**, **item_id** | |

#### Цели (premium)
| Action | Params | What it does |
|---|---|---|
| `list_goals` | team_id?, is_workspace_level?, ws? | |
| `create_goal` | **name**, team_id?, due_on?, start_on?, owner_gid?, notes?, is_workspace_level?, ws? | |
| `goal_stories` | **goal_id** | История цели. |
| `add_goal_story` | **goal_id**, **text** | Комментарий к цели. |

#### Вложения
| Action | Params | What it does |
|---|---|---|
| `upload_attachment` | **task_id**, **file_path**, filename? | Загружает файл с локального пути. |
| `attach_url` | **task_id**, **url**, name? | Прикрепляет ссылку (external). |
| `list_attachments` | **task_id** | Список вложений. |
| `delete_attachment` | **attachment_id** | Удалить. |

### 4. Decision Guide — что сказал пользователь → какое действие

#### Создание
- «создай задачу X» → `create_task` (name=X)
- «сделай задачу для Мираса» → `find_user` (Мирас) → `create_task` с assignee_gid
- «создай подзадачу» → `create_subtask` или `create_task` + `set_parent`
- «создай проект» → `create_project`
- «создай цель» → `create_goal` (premium)
- «добавь тег X» (не существует) → `create_tag` → `add_tag`

#### Изменение
- «переименуй задачу» → `update_task` (name=)
- «перенеси срок на завтра» → `update_task` (due_on=YYYY-MM-DD)
- «назначь на Бахытжана» → `find_user` → `update_task` (assignee_gid)
- «поставь приоритет High» → `list_custom_fields` → найти option GID → `set_custom_field`
- «переместись в Done» → `list_sections` → `move_task`
- «добавь в проект Y» → `add_project_to_task`
- «архивируй проект» → `update_project` (archived=true)
- «переименуй секцию» → `update_section`
- «сделай её подзадачей X» → `set_parent` (parent_id=X)

#### Удаление (требовать подтверждение!)
- «удали задачу» → `delete_task`
- «удали секцию» → `delete_section`
- «удали комментарий» → `delete_comment`
- «открепи файл» → `delete_attachment`

#### Завершение
- «готово / закрой задачу» → `complete_task`

#### Поиск / чтение
- «найди задачу X» → `find_task` (быстрый) или `search_tasks` (с фильтрами)
- «покажи задачи Мираса за эту неделю» → `find_user` → `search_tasks` с assignee_gids + due_before
- «кто это X?» → `find_user`
- «что за задача AX-42?» → `find_by_custom_id`
- «покажи историю» / «что происходило?» → `list_stories`
- «покажи подписчиков / participants» → `get_task_fields` (followers в составе возврата API)
- «покажи зависимости» → `list_dependencies`
- «что ждёт эту задачу?» → `list_dependents`
- «какие custom fields у задачи?» → `get_task_fields`
- «в каких проектах эта задача?» → `list_task_projects`
- «покажи секции» → `list_sections`
- «покажи все проекты» → `list_workspace_projects`
- «сколько задач в проекте?» → `project_task_counts`
- «все пользователи» → `list_workspace_users`
- «команды?» → `list_teams`

#### Связи
- «подпиши Руслана» → `find_user` → `add_followers`
- «пусть X блокирует Y» → `add_dependencies` (task_id=Y, dependency_ids=X)
- «добавь тег» → `list_tags` или `create_tag` → `add_tag`

#### Комментарии
- «добавь коммент» → `add_comment`
- «исправь мой коммент» → `edit_comment`
- «@тегни Бахытжана» → `find_user` → `add_followers` (чтобы он получил пуш) → `add_comment` с `<a data-asana-gid="GID">@Bахытжан</a>` (html=true)

#### Портфолио / цели
- «покажи портфолио» → `list_portfolios`
- «добавь проект в портфолио» → `add_portfolio_item`
- «цели команды» → `list_goals` (team_id)
- «оставь отметку в цели» → `add_goal_story`

#### Файлы
- «прикрепи файл» → `upload_attachment` (Telegram сам делает это через `/asana attach`)
- «прикрепи ссылку на чертёж» → `attach_url`
- «покажи вложения» → `list_attachments`

### 5. Готовые рецепты (Common Patterns)

#### 5.1 Создать задачу и назначить по имени
```
[ASANA:find_user:query=Мирас]
→ получили gid 1234567890
[ASANA:create_task:name=Подготовить визуализации для ЖК ТОКИО;due_on=2026-04-25;assignee_gid=1234567890;project_id=<PROJECT_GID>]
```

#### 5.2 Найти задачу и поставить приоритет (enum custom field)
```
[ASANA:find_task:query=визуализация ТОКИО]
→ task_gid 555...
[ASANA:list_custom_fields:project_id=<PROJECT_GID>]
→ Priority gid=777, опции: High(888), Medium(999), Low(111)
[ASANA:set_custom_field:task_id=555;field_gid=777;value=888]
```

#### 5.3 Создать проект с секциями и стартовыми задачами
```
[ASANA:create_project:name=ЖК ЛОНДОН;notes=Жилой комплекс, ТЗ в чате;color=light-blue]
→ project_gid 333
[ASANA:create_section:project_id=333;name=To Do]
[ASANA:create_section:project_id=333;name=In Progress]
[ASANA:create_section:project_id=333;name=Done]
[ASANA:create_task:name=Сбор ТЗ;project_id=333]
[ASANA:create_task:name=Эскиз фасада;project_id=333]
```

#### 5.4 Тегнуть человека в комментарии (чтобы получил пуш)
```
[ASANA:find_user:query=Бахытжан]        → user_gid 222
[ASANA:add_followers:task_id=555;user_ids=222]
(подождать ~2 сек)
[ASANA:add_comment:task_id=555;text=<a data-asana-gid="222">@Бахытжан</a>, просчитай бюджет;html=true]
```

#### 5.5 Сводка задач пользователя с фильтром по сроку
```
[ASANA:find_user:query=Мирас]                          → 1234
[ASANA:search_tasks:assignee_gids=1234;due_before=2026-04-30;completed=false;sort_by=due_date;sort_ascending=true;limit=50]
```

#### 5.6 Цепочка зависимостей: B зависит от A, C зависит от B
```
[ASANA:add_dependencies:task_id=<B>;dependency_ids=<A>]
[ASANA:add_dependencies:task_id=<C>;dependency_ids=<B>]
```

#### 5.7 Перенос задачи в секцию Done + завершение
```
[ASANA:list_sections:project_id=<P>]     → Done gid = 444
[ASANA:move_task:task_id=<T>;section_id=444]
[ASANA:complete_task:task_id=<T>]
```

#### 5.8 Клонирование шаблонной задачи
```
[ASANA:duplicate_task:task_id=<TEMPLATE>;name=Эскиз для нового клиента;include=notes,subtasks,dates]
```

#### 5.9 Настройка webhook для проекта
Webhook-ы регистрируются **только через Telegram `/asana webhook register`** — агент не должен этого делать из разговора (требует публичного HTTPS endpoint и state).

#### 5.10 Добавить проект в портфолио (premium)
```
[ASANA:list_portfolios]                         → portfolio gid 999
[ASANA:add_portfolio_item:portfolio_id=999;item_id=<PROJECT_GID>]
```

### 6. Правила, которым агент обязан следовать

1. **Никогда не выдумывай GID.** Если нужен user_gid — сначала `find_user`. Если нужен field_gid — `list_custom_fields`. Если нужен tag_gid — `list_tags`.
2. **Enum custom field = GID, не текст.** `value=High` не сработает, нужно `value=888` (GID опции High). Сначала `list_custom_fields` → найти опцию → подставить её GID.
3. **После create — используй возвращённый GID.** В ответе от `create_task`/`create_project`/`create_tag` придёт реальный GID — используй именно его для последующих действий в той же цепочке, не догадывайся.
4. **Перед delete — спрашивай подтверждение.** Для `delete_task`, `delete_section`, `delete_comment`, `delete_attachment`, `update_project archived=true`, `remove_project_from_task`, `remove_followers`, `remove_dependencies` — уточняй «Точно удалить?».
5. **Пагинация прозрачна, но лимит 50–100.** Клиент сам проходит `next_page`, но `search_tasks` возвращает максимум 100 без пагинации. Для полных списков используй `limit=100` и, если получил ровно 100, предупреди что могут быть ещё.
6. **Даты — ISO "YYYY-MM-DD".** `due_on=завтра` не сработает. Сначала вычисли дату, потом подставь.
7. **Для @-упоминаний с нотификацией** — сначала `add_followers`, потом (через ~2 сек) `add_comment` с `<a data-asana-gid="GID">@Имя</a>` и `html=true`. Иначе пользователь не получит пуш.
8. **workspace_gid опционален.** Если не указан — используется первый workspace из профиля (у AXIS один workspace, так что можно не указывать).
9. **Запятая внутри name/notes не ломает парсер** — разделитель полей `;`, но **НЕ кладите `=` и `]` внутрь значений** — это сломает парсер.
10. **Премиум-фичи отдают 402.** `search_tasks` (full-text), `list_portfolios`, `list_goals`, `create_goal`. Если 402 — сообщи «требуется премиум Asana» и предложи альтернативу (например `find_task` вместо `search_tasks`).
11. **Результат действия — всегда отдельная строка текста.** Агент получит её и должен переформулировать пользователю (не показывать сырую "Задача 12345 обновлена" если можно сказать "Готово, задача «Эскиз фасада» назначена на Мираса").
12. **Не коммить финансы без одобрения.** Custom field «Бюджет»/«Стоимость» / цели с финансовыми метриками — меняй только если владелец явно сказал сумму.
13. **AXIS контекст:** команда = Мирас (чертежи/визуализация), Бахытжан (просчёты). Клиенты: CED GROUP, K7 GROUP, BAZIS-A. Проекты: ЖК ТОКИО, ЖК ЛОНДОН, АЭРОПОРТ, CED TOWERS, ЕСИЛЬ СИТИ 2. Используй эти имена в `find_user`/`find_task`.
14. **Ошибки 401** означают «токен истёк». Попроси пользователя `/asana auth`.
15. **Множественные действия в одном ответе допустимы** — агент исполнит их последовательно и пришлёт сводку. Но цепочки, где второй шаг зависит от результата первого (например GID из `create_task` нужен в `set_custom_field`), делай в два раунда диалога: сначала create, посмотри на GID в результате, потом set.
