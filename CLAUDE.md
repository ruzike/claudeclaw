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
