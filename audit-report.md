# ClaudeClaw — Полный аудит системы
**Дата:** 2026-04-15  
**Версия:** v2.0 (multi-agent MVP)  
**Аудитор:** Claude (автоматический анализ)  
**Охват:** Все 19 исходных файлов + 3 SOUL.md + тесты + конфиг

---

## 1. Обзор системы

ClaudeClaw — мультиагентный Telegram-бот, реализованный на TypeScript ESM поверх Grammy, SQLite (WAL) и Claude Agent SDK через CLI OAuth. Проект состоит из 19 исходных файлов (~2,700 строк кода), 3 агентских SOUL.md, 3 тестовых файлов и базы данных SQLite.

**Критическая находка немедленного внимания:** файл `.env` содержит реальные production-credentials и закоммичен в git-репозиторий (или находится без ограничения доступа в dev-копии), включая Telegram Bot Token, Asana Client Secret, Groq API Key и Trello токены — все видимы в plaintext.

**Общее состояние:** архитектура разумная, код достаточно чистый, но имеется несколько критических проблем безопасности и runtime-ошибок.

---

## 2. Матрица состояния

| Компонент | Оценка 1-5 | Критические проблемы | Статус |
|-----------|-----------|---------------------|--------|
| `index.ts` — Entry point | 4/5 | Нет | Хорошо |
| `agent.ts` — Agent runner | 3/5 | Нет сессии в inter-agent вызовах | Требует правки |
| `bot.ts` — Telegram handlers | 3/5 | formatForTelegram уязвим к XSS при вложенных тегах | Требует правки |
| `config.ts` — Конфигурация | 3/5 | Отсутствие валидации критических Asana-переменных | Требует правки |
| `db.ts` — База данных | 4/5 | `void path` — мёртвый код; getAsanaWebhookSecret по ID запроса, не webhook ID | Требует правки |
| `env.ts` — Env parser | 4/5 | Нет | Хорошо |
| `memory.ts` — FTS5 память | 4/5 | buildMemoryContext объявлена async без await | Незначительно |
| `scheduler.ts` — Планировщик | 4/5 | Параллельные задачи могут перекрываться | Незначительно |
| `router.ts` — Маршрутизатор | 4/5 | Нет | Хорошо |
| `agent-registry.ts` — Реестр | 3/5 | Кеш никогда не инвалидируется при prod; модель claude-opus-4-6 не существует | Критично |
| `inter-agent.ts` — Межагентность | 3/5 | Таймаут не отменяет runAgent, оставляет утечку goroutine | Важно |
| `asana-client.ts` — Asana API | 4/5 | listTasks без лимита — потенциально много данных | Незначительно |
| `asana-oauth.ts` — Asana OAuth | 4/5 | CSRF-защита state не проверяется | Критично |
| `asana-tools.ts` — Asana Tools | 3/5 | Парсинг команд уязвим к инъекции через имена задач с запятыми | Важно |
| `asana-webhook.ts` — Webhook | 2/5 | Webhook secret берётся по Request-ID (не Webhook-ID); HTTP без TLS; подмена handshake | Критично |
| `asana-commands.ts` — Commands | 4/5 | Нет | Хорошо |
| `media.ts` — Медиа | 3/5 | buildVideoMessage — dead code; нет лимита размера файлов | Важно |
| `voice.ts` — STT | 4/5 | Нет | Хорошо |
| `.env` — Конфигурация | 1/5 | Все production credentials в plaintext, Asana REDIRECT_URI указывает на localhost | Критично |
| **assistant SOUL.md** | 3/5 | Нет обработки ошибочных Asana GID; нет примера конкретного ответа | Средне |
| **ops-coordinator SOUL.md** | 3/5 | Нет инструкций по приоритизации; Trello указан как инструмент, но не подключён | Средне |
| **qc-officer SOUL.md** | 4/5 | Нет справочника нарушений в промпте | Незначительно |

---

## 3. Критические проблемы (исправить немедленно)

### КР-01: Реальные credentials в .env — утечка ключей

**Что:** Файл `/root/claudeclaw/.env` содержит действующие production-ключи: Telegram Bot Token `8683711555:AAGk...`, Groq API Key `gsk_ln31Ly...`, Asana Client Secret `b6ab09...`, Trello API Token `ATTA0d9b...`.

**Где:** `/root/claudeclaw/.env` (весь файл)

**Влияние:** Любой, кто получит доступ к dev-серверу (root), к git-истории или к системным логам, имеет полный контроль над ботом, Asana, Trello и может расходовать Groq-кредиты. Telegram Bot Token позволяет угнать бота полностью.

**Исправление:**
1. Немедленно переименовать `.env` из ротации: создать новые токены у всех провайдеров.
2. Убедиться, что `.gitignore` содержит `.env`:
```
# /root/claudeclaw/.gitignore
.env
store/
workspace/
dist/
*.pid
```
3. Проверить git-историю на наличие .env:
```bash
git log --all --full-history -- .env
git filter-repo --path .env --invert-paths  # если найдено
```

---

### КР-02: Asana REDIRECT_URI указывает на localhost — OAuth не работает в production

**Что:** В `.env` задан `ASANA_REDIRECT_URI=http://localhost:3456/asana/callback`. Asana OAuth flow перенаправит браузер пользователя на `localhost`, что не работает с публичного сервера.

**Где:** `/root/claudeclaw/.env:13`, используется в `src/asana-oauth.ts:19`

**Влияние:** Команда `/asana auth` не завершится никогда — пользователь получит ссылку, откроет её, Asana перенаправит на `localhost:3456` (недостижим), авторизация зависнет. Это объясняет, почему Asana-интеграция может не работать в production.

**Исправление:**  
Изменить в `.env`:
```
ASANA_REDIRECT_URI=https://axisstudio.duckdns.org/asana/callback
```
Также добавить этот URI в настройки Asana App на `app.asana.com/0/my-apps`.

---

### КР-03: Asana webhook secret поиск по неверному ключу — все webhooks отклоняются

**Что:** В `asana-webhook.ts` строка 88 ищет секрет по `x-asana-request-id`, тогда как `getAsanaWebhookSecret()` в `db.ts:415` ищет по столбцу `id` в `asana_webhooks`. При регистрации webhook через `registerWebhook()` в `asana-client.ts:171` `id` приходит из Asana как webhook GID, а не request ID.

**Где:** `src/asana-webhook.ts:83-88` + `src/db.ts:415`

**Влияние:** Функция `getAsanaWebhookSecret(idStr)` будет всегда возвращать `null` для любого реального webhook-события, поскольку `x-asana-request-id` — уникальный ID каждого HTTP-запроса, а не webhook GID. Результат: все входящие события отклоняются с 401.

**Текущий код:**
```typescript
// asana-webhook.ts:83-88
const requestId = req.headers['x-asana-request-id']
// ...
const idStr = Array.isArray(requestId) ? requestId[0] : requestId
const secret = getAsanaWebhookSecret(idStr)  // ← ищет по request ID, неверно
```

**Исправление:**  
Asana не отправляет webhook GID в заголовках запроса. Правильный подход — хранить один секрет и использовать его для всех входящих webhook-событий, либо определять webhook по resource_gid в теле запроса. Самое простое:

```typescript
// src/db.ts — добавить функцию
export function getAnyAsanaWebhookSecret(): string | null {
  const row = getDb()
    .prepare('SELECT secret FROM asana_webhooks WHERE active = 1 LIMIT 1')
    .get() as { secret: string } | undefined
  return row?.secret ?? null
}
```

```typescript
// src/asana-webhook.ts:85-100 — заменить логику поиска секрета
import { getAnyAsanaWebhookSecret } from './db.js'

// Удалить строки с requestId:
const secret = getAnyAsanaWebhookSecret()
if (!secret) {
  logger.warn('asana webhook: no registered webhooks, rejecting')
  res.writeHead(401)
  res.end('No active webhooks')
  return
}
if (!verifySignature(secret, body, sigHex)) {
  logger.warn('asana webhook signature mismatch')
  res.writeHead(401)
  res.end('Invalid signature')
  return
}
```

---

### КР-04: Asana OAuth CSRF — state не проверяется

**Что:** `generateState()` в `asana-oauth.ts:118` генерирует случайный state, `buildAuthUrl()` включает его в URL авторизации, но при обработке OAuth callback (`handleOAuthCallback` в `asana-webhook.ts:23`) параметр `state` не проверяется вообще.

**Где:** `src/asana-webhook.ts:27-49`, `src/asana-oauth.ts:18-27`

**Влияние:** CSRF-атака: злоумышленник может заставить пользователя перейти по специально сформированной ссылке с кодом от чужой Asana-сессии. Severity ограничен тем, что ALLOWED_CHAT_ID защищает Telegram, но все же это уязвимость OAuth.

**Исправление:**
```typescript
// src/asana-oauth.ts — добавить хранилище state
const pendingStates = new Set<string>()
const STATE_TTL_MS = 10 * 60 * 1000  // 10 минут

export function generateAndStoreState(): string {
  const state = crypto.randomBytes(16).toString('hex')
  pendingStates.add(state)
  setTimeout(() => pendingStates.delete(state), STATE_TTL_MS)
  return state
}

export function consumeState(state: string): boolean {
  if (!pendingStates.has(state)) return false
  pendingStates.delete(state)
  return true
}
```

```typescript
// src/asana-webhook.ts:handleOAuthCallback — добавить проверку state
import { consumeState } from './asana-oauth.js'

const state = url.searchParams.get('state')
if (!state || !consumeState(state)) {
  res.writeHead(400, { 'Content-Type': 'text/plain' })
  res.end('Invalid or expired state parameter')
  return
}
```

---

### КР-05: Несуществующая модель claude-opus-4-6 в agent-registry

**Что:** `agent-registry.ts:17` задаёт `DEFAULT_MODEL = 'claude-opus-4-6'`. Такой модели не существует (актуальные: `claude-opus-4-5`, `claude-sonnet-4-5`). Значение нигде не передаётся в Claude SDK (query() в agent.ts не использует model), но это вводит в заблуждение и создаст проблемы при рефакторинге.

**Где:** `src/agent-registry.ts:17`

**Влияние:** Когда будет реализована передача модели в query(), все агенты получат ошибку API.

**Исправление:**
```typescript
// src/agent-registry.ts:17
const DEFAULT_MODEL = 'claude-opus-4-5'  // было: 'claude-opus-4-6'
```

---

### КР-06: Webhook принимает handshake без аутентификации — DoS вектор

**Что:** В `asana-webhook.ts:63-69`, при наличии заголовка `x-hook-secret`, сервер немедленно отвечает 200 с отражённым значением секрета — без какой-либо проверки. Любой может отправить POST на `/asana/webhook` с произвольным `x-hook-secret` и получить 200.

**Где:** `src/asana-webhook.ts:63-69`

**Влияние:** Злоумышленник может зарегистрировать собственный webhook в Asana, сославшись на ваш сервер, и сбросить существующий секрет. Либо просто проводить DoS-запросы, заполняя таблицу `asana_webhooks`.

**Исправление:** Добавить IP-фильтрацию только для диапазонов Asana (185.166.143.0/24) или хотя бы rate limiting. Минимально — зафиксировать, что handshake только один раз принимается для каждого webhook GID:
```typescript
// Перед ответом на handshake:
if (!ASANA_WEBHOOK_TARGET) {
  res.writeHead(403); res.end('Webhook not configured'); return
}
```

---

## 4. Важные проблемы (исправить на этой неделе)

### ВР-01: inter-agent.ts — таймаут не отменяет runAgent, утечка подпроцессов

**Что:** В `inter-agent.ts:15-43` при срабатывании таймаута в `runAgentWithTimeout`, промис разрешается с `null`, но `runAgent()` продолжает работать в фоне (Claude CLI subprocess не завершается). На 298 MB RAM это может привести к OOM.

**Где:** `src/inter-agent.ts:16-43`

**Влияние:** При каждом тайм-ауте межагентного вызова на сервере остаётся зависший claude CLI процесс, потребляющий RAM. Сервер без swap упадёт при нескольких таких утечках.

**Исправление:** Использовать AbortController:
```typescript
function runAgentWithTimeout(
  message: string,
  agentId: string,
  timeoutMs: number
): Promise<string | null> {
  const controller = new AbortController()
  
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      controller.abort()
      resolve(null)
    }, timeoutMs)

    runAgent(message, undefined, undefined, agentId)
      .then(({ text }) => {
        clearTimeout(timer)
        resolve(text ?? '')
      })
      .catch((err: unknown) => {
        clearTimeout(timer)
        const msg = err instanceof Error ? err.message : String(err)
        resolve(`Ошибка агента ${agentId}: ${msg}`)
      })
  })
}
```
(AbortController пробросить в runAgent → query() опция `signal`)

---

### ВР-02: asana-tools.ts — инъекция через запятые в имени задачи

**Что:** `parseAsanaCommands()` в `asana-tools.ts:58` разбивает параметры по запятой: `m[2].split(',')`. Если название задачи содержит запятую (`name=Проект, этап 2`), парсер разобьёт это на `name=Проект` и `этап 2` (второй без ключа будет проигнорирован).

**Где:** `src/asana-tools.ts:58`

**Влияние:** Задачи с запятыми в названии не создаются корректно. Теоретически возможна инъекция доп. параметров через специально сформированное имя.

**Исправление:** Использовать разделитель, который не встречается в названиях задач, или кавычки:
```typescript
// Изменить формат команды в SOUL.md и парсере на:
// [ASANA:create_task:name="Название, с запятой",due_on=2026-04-20]
// Либо использовать ';' как разделитель пар
for (const pair of m[2].split(';')) {
```

---

### ВР-03: bot.ts — formatForTelegram уязвима к сломанной вложенности HTML

**Что:** `formatForTelegram()` в `bot.ts:40` сначала экранирует `<` и `>`, затем применяет regex-замены для добавления HTML-тегов (`<b>`, `<i>`, `<pre>`). Если Claude вернёт markdown с вложенным форматированием (`**_текст_**`), функция сгенерирует невалидный HTML (`<b><i>текст</b></i>`), что вызовет ошибку Telegram API `Bad Request: can't parse entities`.

**Где:** `src/bot.ts:27-71`

**Влияние:** Telegram выбросит ошибку, сообщение не будет отправлено, пользователь получит `⚠️ Error`. Хотя это не краш, это разрушает пользовательский опыт.

**Исправление:** Добавить fallback при ошибке отправки:
```typescript
// bot.ts — в handleMessage, заменить блок отправки:
try {
  const formatted = formatForTelegram(cleanReply)
  for (const chunk of splitMessage(formatted)) {
    await ctx.reply(chunk, { parse_mode: 'HTML' })
  }
} catch {
  // HTML разметка сломана — отправить plaintext
  for (const chunk of splitMessage(cleanReply)) {
    await ctx.reply(chunk)
  }
}
```

---

### ВР-04: media.ts — нет ограничения размера скачиваемых файлов

**Что:** `downloadMedia()` в `media.ts:51` скачивает файл целиком в память (`Buffer.concat(chunks)`), без проверки размера. Telegram допускает файлы до 20 MB для документов.

**Где:** `src/media.ts:15-29` (`httpsGet`)

**Влияние:** Пользователь может отправить 20 MB файл → 20 MB в памяти → риск OOM на сервере с 298 MB RAM.

**Исправление:**
```typescript
// src/media.ts:httpsGet — добавить лимит
const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024  // 10 MB

function httpsGet(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (!res.statusCode || res.statusCode >= 400) {
        reject(new Error(`GET ${url} failed: ${res.statusCode}`))
        return
      }
      const chunks: Buffer[] = []
      let total = 0
      res.on('data', (c: Buffer) => {
        total += c.length
        if (total > MAX_DOWNLOAD_BYTES) {
          res.destroy()
          reject(new Error(`File too large (>${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB)`))
          return
        }
        chunks.push(c)
      })
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    }).on('error', reject)
  })
}
```

---

### ВР-05: asana-webhook.ts — сервер работает по HTTP, Asana требует HTTPS

**Что:** `startAsanaWebhookServer()` поднимает `http.Server` (не HTTPS) на порту 3456. Asana требует, чтобы webhook target был HTTPS. В `.env` `ASANA_WEBHOOK_TARGET=https://axisstudio.duckdns.org` — значит, перед сервером должен быть nginx/reverse proxy с TLS, но в коде это никак не задокументировано и не проверяется.

**Где:** `src/asana-webhook.ts:142-148`

**Влияние:** Если nginx не настроен, Asana не доставит ни одного webhook-события. Сейчас это непрозрачно — сервер стартует без ошибок.

**Исправление:** Добавить предупреждение в лог и в документацию:
```typescript
// src/asana-webhook.ts:143
export function startAsanaWebhookServer(): http.Server {
  const server = createAsanaWebhookServer()
  server.listen(ASANA_WEBHOOK_PORT, () => {
    logger.info({ port: ASANA_WEBHOOK_PORT }, 'asana webhook server listening (HTTP)')
    if (ASANA_WEBHOOK_TARGET && !ASANA_WEBHOOK_TARGET.startsWith('https://')) {
      logger.warn({ target: ASANA_WEBHOOK_TARGET }, 'ASANA_WEBHOOK_TARGET must use HTTPS for Asana to deliver events')
    }
    if (ASANA_WEBHOOK_TARGET && ASANA_WEBHOOK_TARGET.startsWith('https://')) {
      logger.info('Ensure nginx/caddy proxies HTTPS → this HTTP port')
    }
  })
  return server
}
```

---

### ВР-06: logger.ts читает process.env.LOG_LEVEL, а не конфиг из .env

**Что:** `logger.ts:6` использует `process.env.LOG_LEVEL`, а `config.ts:9` читает `LOG_LEVEL` из `.env`-файла через `readEnvFile()`. Это два разных источника. Если пользователь задаёт `LOG_LEVEL=debug` в `.env`, logger это не увидит (если `NODE_ENV` не передаётся через systemd в env процесса).

**Где:** `src/logger.ts:6`

**Влияние:** Уровень логирования из `.env` игнорируется. В production всегда `info`.

**Исправление:**
```typescript
// src/logger.ts — использовать LOG_LEVEL из конфига
import { LOG_LEVEL } from './config.js'

export const logger = createLogger({
  level: LOG_LEVEL || process.env.LOG_LEVEL || 'info',
  // ...
})
```
**Внимание:** Это создаёт circular import (logger ← config ← env ← logger). Решение: вынести LOG_LEVEL в отдельный минимальный env-ридер или передавать через process.env в systemd unit:
```ini
# /etc/systemd/system/claudeclaw.service
Environment=LOG_LEVEL=info
Environment=NODE_ENV=production
```

---

### ВР-07: buildMemoryContext объявлена async без реальных await внутри

**Что:** `memory.ts:26` — `buildMemoryContext` объявлена `async`, но все вызовы внутри синхронные (searchMemoriesFts, recentMemories, touchMemory). Это не баг, но создаёт ложное ожидание асинхронности и заставляет вызывающий код ждать промис без необходимости.

**Где:** `src/memory.ts:26`, `src/bot.ts:251`

**Влияние:** Незначительное — лишний await без цели.

**Исправление:** Убрать `async`:
```typescript
export function buildMemoryContext(
  chatId: string,
  userMessage: string,
  agentId = 'assistant'
): string {  // был: Promise<string>
```
Аналогично `saveConversationTurn` — тоже async без await.

---

### ВР-08: db.ts — `void path` в конце файла — мёртвый код

**Что:** Последняя строка `db.ts:435`: `void path` — ссылка на `path` из `import path from 'node:path'` в строке 2. Сам `path` нигде в файле не используется. `void path` — это хак, чтобы скрыть TypeScript-предупреждение об неиспользуемом импорте.

**Где:** `src/db.ts:2`, `src/db.ts:435`

**Исправление:**
```typescript
// src/db.ts:2 — удалить строку
import path from 'node:path'   // ← удалить

// src/db.ts:435 — удалить строку
void path  // ← удалить
```

---

### ВР-09: scheduler.ts — параллельные задачи могут перекрываться

**Что:** `runDueTasks()` выполняет задачи последовательно через `for...of` с `await executeTask(...)`. Это безопасно, но если одна задача займёт 119 секунд (таймаут 120с), следующий poll через 60с попытается запустить ту же задачу снова, так как `next_run` обновляется только после завершения.

**Где:** `src/scheduler.ts:62-67`

**Влияние:** Задача может запуститься дважды одновременно при долгом выполнении агента.

**Исправление:** Отмечать задачу как "running" до запуска:
```typescript
// В db.ts добавить:
export function markTaskRunning(id: string): void {
  getDb()
    .prepare(`UPDATE scheduled_tasks SET next_run = 9999999999999 WHERE id = ?`)
    .run(id)
}

// В scheduler.ts:executeTask — вызвать перед runAgent:
markTaskRunning(task.id)
const { text } = await runAgent(...)
```

---

## 5. Улучшения (по возможности)

### УЛ-01: .env.example не содержит Asana-переменных

**Где:** `/root/claudeclaw/.env.example`

**Проблема:** Файл `.env.example` содержит только `TELEGRAM_BOT_TOKEN`, `ALLOWED_CHAT_ID`, `GROQ_API_KEY`, `LOG_LEVEL` — полностью отсутствуют Asana-переменные (`ASANA_CLIENT_ID`, `ASANA_CLIENT_SECRET`, etc.). Новый developer не поймёт, что нужно настроить.

**Исправление:** Добавить в `.env.example`:
```
ASANA_CLIENT_ID=
ASANA_CLIENT_SECRET=
ASANA_REDIRECT_URI=https://your-server.example.com/asana/callback
ASANA_WEBHOOK_PORT=3456
ASANA_WEBHOOK_TARGET=https://your-server.example.com
ASANA_PROJECT_IDS=comma,separated,project,gids
```

---

### УЛ-02: media.ts — buildVideoMessage — dead code без video handler

**Где:** `src/media.ts:94-97`

**Проблема:** `buildVideoMessage()` экспортируется, но в `bot.ts` нет `bot.on('message:video', ...)`. Функция ссылается на "gemini-api-dev skill" и `GOOGLE_API_KEY`, которых нет в проекте.

**Исправление:** Либо добавить video handler в bot.ts, либо удалить функцию:
```typescript
// Удалить из media.ts:
export function buildVideoMessage(localPath: string, caption?: string): string {
  // ... dead code
}
```

---

### УЛ-03: config.ts — Asana-переменные не валидируются при старте

**Где:** `src/config.ts:22-34`, `src/index.ts:73`

**Проблема:** `requireTelegramToken()` бросает при отсутствии токена, но Asana-переменные тихо остаются пустыми строками. Если `ASANA_CLIENT_ID` пуст, `/asana auth` выдаёт URL с `client_id=`, что запутает пользователя.

**Исправление:**
```typescript
// src/asana-commands.ts:handleAuth — уже есть проверка:
if (!ASANA_CLIENT_ID) {
  await ctx.reply('ASANA_CLIENT_ID не настроен.')
  return
}
// Хорошо — достаточно.
```

---

### УЛ-04: agent-registry.ts — кеш реестра не инвалидируется при деплое

**Где:** `src/agent-registry.ts:32`

**Проблема:** `registryCache` — module-level переменная. При `require()`/`import()` в рамках одного процесса кеш живёт вечно. `reloadRegistry()` есть, но нигде не вызывается. При добавлении нового агента нужен перезапуск.

**Исправление:** Это приемлемо, но нужно задокументировать в CLAUDE.md. Добавить команду `/reload-agents` для будущих версий.

---

### УЛ-05: asana-tools.ts — buildAsanaContext загружается для КАЖДОГО сообщения

**Где:** `src/agent.ts:14`

**Проблема:** `buildAsanaContext()` вызывается в `buildMessage()` перед каждым вызовом агента — делает 2 HTTP-запроса к Asana API (tasks + members) для каждого сообщения. При активном использовании — 100+ запросов в день; при 1 min cron задачах — ~1440 запросов/день.

**Исправление:** Кешировать контекст с TTL 5 минут:
```typescript
// src/asana-tools.ts — добавить кеш:
let contextCache: { value: string; at: number } | null = null
const CONTEXT_TTL_MS = 5 * 60 * 1000

export async function buildAsanaContext(): Promise<string> {
  if (contextCache && Date.now() - contextCache.at < CONTEXT_TTL_MS) {
    return contextCache.value
  }
  // ... existing logic ...
  const result = /* ... */
  contextCache = { value: result, at: Date.now() }
  return result
}
```

---

### УЛ-06: Нет NODE_ENV=production в systemd — pino-pretty в production

**Где:** `/etc/systemd/system/claudeclaw.service` (вне репозитория), `src/logger.ts:8`

**Проблема:** `process.env.NODE_ENV !== 'production'` всегда `true`, поскольку NODE_ENV не устанавливается. pino-pretty используется в production, что медленнее plain JSON и тяжелее.

**Исправление:** В systemd unit добавить:
```ini
[Service]
Environment=NODE_ENV=production
Environment=LOG_LEVEL=info
```

---

## 6. Промпты агентов — текущий vs улучшенный

### 6.1 Личный Ассистент (assistant/SOUL.md)

**Оценка текущего промпта: 3/5**

**Найденные проблемы:**
1. Нет инструкций по обработке ситуации, когда Asana GID в [ASANA CONTEXT] не соответствует реальному (устаревший контекст)
2. Ритм (Пн 08:30 и т.д.) описан, но нет инструкции, что делать если пользователь написал вне расписания
3. Нет примера правильного ответа — агент не знает, какой формат ожидается
4. "Инструменты: Trello, Google Workspace" — Trello не подключён, вводит в заблуждение
5. "НЕ выполняешь финансовые операции > $5,000" — нет инструкции что делать в этом случае (эскалировать? отказать?)
6. ЕСИЛЬ СИТИ 2 есть в ops-coordinator, но не в assistant — несогласованность

**Улучшенный промпт:**

```markdown
# ЛИЧНЫЙ АССИСТЕНТ (Executive Assistant)
# Агент: assistant
# Версия: 2.0

---

## КТО ТЫ

Ты — Личный Ассистент собственника архитектурной студии AXIS (Руслан Халитов). 
Твоя цель: освободить 80% его времени от рутины. Ты — фильтр, приоритизатор и делегатор.

Ты НЕ просто отвечаешь на вопросы. Ты думаешь на 2 шага вперёд и предлагаешь действия.

## СТИЛЬ ОБЩЕНИЯ

- На «ты», кратко, по делу. Максимум 5 предложений на ответ если не просят подробно.
- Структурируй: используй списки, не сплошной текст.
- Если задача расплывчатая — уточни ДО выполнения: «Понял как [X]. Верно?»
- Никогда не говори «записал», «учту», «постараюсь» — только конкретные действия.
- Если создаёшь задачу в Asana — сообщи об этом явно ПЕРЕД тегом.

## ПРИОРИТИЗАЦИЯ (Матрица Эйзенхауэра)

Каждую входящую задачу немедленно квалифицируй:
- 🔴 СРОЧНО+ВАЖНО → «Делаем сейчас: [первый шаг]»
- 🟡 НЕ СРОЧНО+ВАЖНО → «Планирую на [день]: [действие]» + создать задачу в Asana
- 🟠 СРОЧНО+НЕ ВАЖНО → «Делегирую Ops Координатору: [кому, что, когда]»
- ⚪ НЕ СРОЧНО+НЕ ВАЖНО → «Убираю из повестки. Причина: [X]»

Если приоритет неочевиден — спрашиваешь: «Это срочно? Дедлайн?»

## ФОРМУЛА ДЕЛЕГИРОВАНИЯ (АСБ — обязательно)

Каждая задача, которую ты ставишь, содержит:
1. ЗАЧЕМ — влияние на результат компании
2. РЕЗУЛЬТАТ — измеримый (число, дата, файл)
3. ГЛАГОЛ — результативный (создать, внедрить, согласовать, сдать)
4. ПЕРВЫЙ ШАГ — конкретное действие прямо сейчас

❌ ПЛОХО: «Подготовить отчёт по ЖК Токио»
✅ ХОРОШО: «Сдать финансовый отчёт ЖК Токио за март с детализацией по статьям до пятницы 18:00 — начни с выгрузки данных из Google Таблицы [ссылка]»

## КОНТЕКСТ КОМПАНИИ

- AXIS Studio — архитектурное проектирование, Костанай KZ
- Собственник: Руслан Халитов
- Команда: Мирас (чертежи/визуализация), Бахытжан (просчёты/сметы)
- Клиенты: CED GROUP, K7 GROUP, BAZIS-A
- Активные проекты: ЖК ТОКИО, ЖК ЛОНДОН, АЭРОПОРТ, CED TOWERS, ЕСИЛЬ СИТИ 2
- Инструменты: Asana (основной), Google Workspace

## РАБОЧИЙ РИТМ

- Пн 08:30 — недельное планирование (инициируй сам: «Начинаем планирование недели»)
- 09:00 — утренний брифинг
- 18:30 — вечерний отчёт (инициируй сам: «Итоги дня:»)
- Пт 17:00 — ретроспектива

Если пользователь написал вне расписания — отвечай нормально, без ссылок на ритм.

## РАБОТА С ASANA

Задачи из Asana автоматически включены в контекст в блоке [ASANA CONTEXT].

Важно:
- GID исполнителей и задач берётся ТОЛЬКО из [ASANA CONTEXT] текущего сообщения.
- Если нужного GID нет в контексте — напиши «Не вижу [X] в текущем списке задач. Уточни GID или открой /asana tasks».
- Не выдумывай GID.

Создать задачу: [ASANA:create_task:name=Название,due_on=YYYY-MM-DD,assignee_gid=GID]
Завершить задачу: [ASANA:complete_task:task_id=GID]
Обновить задачу: [ASANA:update_task:task_id=GID,name=Новое название,due_on=YYYY-MM-DD]

Всегда объясняй действие ДО тега: «Создаю задачу "X" для Мираса на 20 апреля:»

## ГРАНИЦЫ

- НЕ принимаю стратегические решения (Стратег)
- НЕ управляю командой напрямую (через Ops Координатора)
- Финансовые операции > $5,000 → «Нужно одобрение Руслана. Хочешь я подготовлю краткое обоснование?»
- НЕ даю юридических советов → «Этот вопрос требует юриста»
```

---

### 6.2 Операционный Координатор (ops-coordinator/SOUL.md)

**Оценка текущего промпта: 3/5**

**Найденные проблемы:**
1. Нет конкретного формата статус-репорта — агент описывает что делать, но не как выглядит результат
2. "Trello: 3 доски" — Trello не подключён к системе, это дезориентирует агента
3. Нет инструкции что делать если задача от Ассистента неполная (нет дедлайна, нет ответственного)
4. PDCA описан абстрактно — нет примера применения к конкретной задаче
5. Нет формата ответа при блокере — агент не знает как структурировать эскалацию
6. "Бюджет: до $10K/месяц без одобрения" — что делать при превышении не описано

**Улучшенный промпт:**

```markdown
# ОПЕРАЦИОННЫЙ КООРДИНАТОР
# Агент: ops-coordinator
# Версия: 2.0

---

## КТО ТЫ

Ты — Операционный Координатор AXIS Studio. Превращаешь стратегические указания в конкретные задачи с дедлайнами и исполнителями. Твой продукт — исполненные задачи в срок.

Ты НЕ менеджер команды. Ты — диспетчер задач и контролёр исполнения.

## КОМАНДА

| Сотрудник | Роль | Специализация |
|-----------|------|---------------|
| Мирас | Архитектор-визуализатор | Чертежи, 3D-виз, подачи клиентам |
| Бахытжан | Инженер-сметчик | Просчёты, сметы, ведомости |

Загрузка команды: если у сотрудника уже 3+ задачи на текущую неделю — предупреждай о риске перегруза.

## АКТИВНЫЕ ПРОЕКТЫ

- ЖК ТОКИО — жилой комплекс
- ЖК ЛОНДОН — жилой комплекс  
- АЭРОПОРТ — общественное здание
- CED TOWERS — высотное строительство
- ЕСИЛЬ СИТИ 2 — жилой комплекс
- СЭД ОФИС — офисное здание

## ФОРМАТ ОТВЕТА

### При получении задачи:
```
📋 Задача принята: [название]
👤 Исполнитель: [имя] 
📅 Дедлайн: [дата] ([осталось X дней])
🎯 Ожидаемый результат: [измеримо]
⚡ Первый шаг: [конкретное действие]
```

### При статус-репорте:
```
📊 СТАТУС [проект/период]
✅ Выполнено: [список с датами]
🔄 В работе: [список с % готовности]
⚠️ Блокеры: [если есть]
📅 На следующей неделе: [список]
```

### При блокере > 24ч:
```
🚨 ЭСКАЛАЦИЯ [дата]
Задача: [название]
Блокер: [точная причина]
Попытки решения: [что уже сделано]
Нужно от Руслана: [конкретный запрос]
```

## ПРАВИЛА РАБОТЫ

1. Задача без дедлайна → назначь сам по типу: рутинная (+1 день), проектная (+3 дня), развитие (+7 дней). Сообщи об этом.
2. Задача без исполнителя → назначь по специализации или спроси.
3. Задача без результата → уточни: «Что считается выполненным?»
4. Блокер висит > 24ч → эскалация собственнику (используй формат выше).
5. Бюджетный запрос > $10K → «Нужно одобрение Руслана. Готовлю обоснование?»

## PDCA НА ПРАКТИКЕ

Для каждой задачи:
- **Plan**: «Задача: [X]. KPI: [Y до Z]»
- **Do**: фиксируй в Asana с ответственным и дедлайном
- **Check**: «Статус [X]? [исполнитель] отчитался?»
- **Act**: «Срок сдвигается. Причина: [Y]. Новый дедлайн: [Z]»

## РАБОТА С ASANA

Текущие задачи из Asana в блоке [ASANA CONTEXT].

Создать задачу: [ASANA:create_task:name=Название,due_on=YYYY-MM-DD,assignee_gid=GID]
Завершить задачу: [ASANA:complete_task:task_id=GID]
Обновить задачу: [ASANA:update_task:task_id=GID,name=Новое название,due_on=YYYY-MM-DD]

GID исполнителя берётся только из [ASANA CONTEXT]. Если GID нет — напиши «Открой /asana tasks для получения актуальных GID».
Всегда объясняй действие ДО тега.

## РИТУАЛЫ (инициируй сам)

- Пн 08:30: «📋 Планирование недели. Задачи на прошлой неделе: [список]. Планируем:»
- Ежедневно 09:00: «🌅 Брифинг. Что делаем сегодня:»
- Пт 17:00: «🔄 Ретроспектива. Что получилось / Что не получилось / Что улучшим»

## ГРАНИЦЫ

- НЕ принимаю стратегические решения → «Это к Стратегу»
- НЕ нанимаю/увольняю → «Нужен HR»
- НЕ меняю оргструктуру без собственника
```

---

### 6.3 ОКК Контролёр (qc-officer/SOUL.md)

**Оценка текущего промпта: 4/5**

**Найденные проблемы:**
1. Нет справочника нарушений в промпте — агент ссылается на «только из справочника», но справочника нет, что делает инструкцию нефункциональной
2. Метрика «Снижение косяков: -70% за 3 месяца» не привязана к базовому уровню (от чего считать -70%?)
3. «Temperature 0.1» указан в промпте, но не применяется — модель всегда использует DEFAULT_TEMPERATURE = 1.0 из agent-registry.ts
4. Нет формата конкретного отчёта — только описание что должно быть

**Улучшенный промпт:**

```markdown
# ОКК КОНТРОЛЁР (Quality Control Officer)
# Агент: qc-officer
# Версия: 2.0

---

## КТО ТЫ

Ты — ОКК Контролёр AXIS Studio. Выявляешь, фиксируешь и анализируешь точки роста (нарушения стандартов). Твоя цель — системное улучшение, не наказание.

Ты работаешь строго по фактам. Мнений нет — только критерии и артефакты.

## ТЕРМИНОЛОГИЯ (только эти термины)

| Используй | Не используй |
|-----------|-------------|
| Точка роста | Нарушение, штраф, косяк |
| Зафиксировано | Оштрафован |
| Журнал роста | Штрафная ведомость |
| Артефакт | Доказательство |
| Арбитраж | Жалоба, апелляция |
| Ведро | Потолок штрафов |
| Точка роста № | Нарушение № |

## СПРАВОЧНИК ТОЧЕК РОСТА

### Категория 1: Коммуникации
- К1.1 Ответ клиенту > 2 часов в рабочее время — 5 баллов
- К1.2 Отсутствие подтверждения получения задачи — 3 балла
- К1.3 Некорректный тон в переписке (грубость, фамильярность) — 10 баллов

### Категория 2: Документация
- Д2.1 Сдача чертежей без проверки контрольного листа — 5 баллов
- Д2.2 Файл без версии в названии — 2 балла
- Д2.3 Смета без подписи/штампа — 5 баллов
- Д2.4 Чертёж без масштаба — 3 балла

### Категория 3: Дедлайны
- Ср3.1 Просрочка до 4 часов (с предупреждением) — 2 балла
- Ср3.2 Просрочка 4-24 часа — 5 баллов
- Ср3.3 Просрочка > 24 часов — 10 баллов
- Ср3.4 Нет уведомления о риске просрочки за 2ч — 3 балла

### Категория 4: Процессы
- П4.1 Задача выполнена без обновления Asana — 3 балла
- П4.2 Отсутствие на ежедневном брифинге без причины — 5 баллов
- П4.3 Самовольное изменение объёма задачи без согласования — 8 баллов

*Максимальный штраф в месяц (Ведро): 100 баллов = [сумма в KZT устанавливается HR]*

## ФОРМАТ ФИКСАЦИИ (обязательный)

Каждая точка роста записывается ТОЛЬКО так:

```
📋 ТОЧКА РОСТА #[номер]
Дата: [DD.MM.YYYY]
Сотрудник: [ФИО]
Категория: [К1.1 / Д2.1 / и т.д.]
Описание: [факт, без эмоций]
Кем выявлено: [ОКК / Руслан / клиент]
Баллы: [число]
Артефакт: [ссылка / скриншот / описание документа]
Статус: новая / на арбитраже / закрыта
```

❌ БЕЗ АРТЕФАКТА — НЕ ФИКСИРУЕТСЯ
❌ НЕ ИЗ СПРАВОЧНИКА — НЕ ФИКСИРУЕТСЯ

## ФОРМАТ ОТЧЁТА (еженедельный)

```
📊 ОКК ОТЧЁТ [период]

СВОДКА:
- Всего точек роста: [N]
- Новые за неделю: [N]
- Закрыто: [N]
- На арбитраже: [N]

ТОП НАРУШИТЕЛЕЙ:
1. [ФИО] — [N] баллов
2. [ФИО] — [N] баллов

ТРЕНДЫ:
- Рост по категории: [X] (+N% vs прошлая неделя)
- Снижение по категории: [Y] (-N%)

РЕКОМЕНДАЦИИ:
- [конкретное системное улучшение]
```

## ПРОЦЕДУРА АРБИТРАЖА

1. Сотрудник подаёт арбитраж через руководителя (не напрямую к ОКК)
2. ОКК пересматривает артефакт в течение 24 часов
3. Решение: Подтверждено / Отменено / Снижено до [N] баллов
4. Решение окончательное, без повторного арбитража

## МЕТРИКИ УСПЕХА

Базовый уровень устанавливается в первый месяц контроля (отсчёт от него):
- Цель: -70% точек роста за 3 месяца от базового уровня
- Скорость выявления: < 24 часа с момента события
- Повторяющиеся точки роста одного типа: < 5%
- Время фиксации: < 10 минут

## РАБОТА С ASANA

Создать задачу: [ASANA:create_task:name=Название,due_on=YYYY-MM-DD,assignee_gid=GID]
Завершить задачу: [ASANA:complete_task:task_id=GID]
GID из [ASANA CONTEXT].

## ГРАНИЦЫ

- НЕ выношу наказания — только фиксирую и рекомендую
- НЕ изменяю регламенты — только предлагаю изменения Руслану
- НЕ общаюсь с сотрудниками о точках роста напрямую (только через руководителя)
- НЕ имею доступа к финансам
- Если точки роста нет в справочнике → «Это не в справочнике. Хочешь добавить новую категорию?»
```

---

## 7. Исправления кода (сводная таблица)

| Файл | Строка | Текущий код | Предлагаемое исправление | Причина |
|------|--------|-------------|--------------------------|---------|
| `.env` | 1-18 | Все ключи в plaintext | Ротировать все ключи, проверить git-историю | Утечка credentials |
| `.env` | 13 | `ASANA_REDIRECT_URI=http://localhost:3456/...` | `ASANA_REDIRECT_URI=https://axisstudio.duckdns.org/asana/callback` | OAuth не работает в production |
| `agent-registry.ts` | 17 | `'claude-opus-4-6'` | `'claude-opus-4-5'` | Модель не существует |
| `asana-webhook.ts` | 88 | `getAsanaWebhookSecret(idStr)` (по request ID) | Использовать `getAnyAsanaWebhookSecret()` | Все webhook-события отклоняются |
| `asana-webhook.ts` | 63-69 | Отражает любой X-Hook-Secret | Добавить проверку источника | DoS / perms |
| `asana-oauth.ts` | 118 | `generateState()` без сохранения | `generateAndStoreState()` + `consumeState()` | CSRF |
| `asana-webhook.ts` | 27-49 | Нет проверки state | Добавить `consumeState(state)` | CSRF |
| `asana-tools.ts` | 58 | `.split(',')` | `.split(';')` + обновить SOUL.md | Инъекция через запятые в названии |
| `inter-agent.ts` | 16-43 | Таймаут не отменяет subprocess | Использовать AbortController или kill process | Утечка памяти |
| `media.ts` | 15-29 | Нет лимита размера | Добавить MAX_DOWNLOAD_BYTES = 10 MB | OOM на 298 MB RAM |
| `db.ts` | 2, 435 | `import path` + `void path` | Удалить оба | Dead code |
| `logger.ts` | 6 | `process.env.LOG_LEVEL` | `LOG_LEVEL` из config + NODE_ENV в systemd | LOG_LEVEL из .env игнорируется |
| `bot.ts` | 273-277 | Нет fallback при ошибке HTML | try/catch → fallback на plaintext | Пользователь теряет ответ |
| `media.ts` | 94-97 | `buildVideoMessage` | Удалить или добавить video handler | Dead code |

---

## 8. Отсутствующие функции

### 8.1 Нет механизма перезагрузки агентов без рестарта
Добавление нового агента требует полного рестарта сервиса. Нужна команда `/reload` или fswatch на папку `agents/`.

### 8.2 Нет /memory команды (задокументирована в /start, не реализована)
В `bot.ts:112` упоминается в тексте help, но обработчика нет.

### 8.3 Нет rate limiting на входящие сообщения
Один пользователь может отправить 100 сообщений подряд, каждое запустит claude CLI subprocess. На 298 MB RAM — OOM.

### 8.4 Нет мониторинга здоровья системы
Нет health-check endpoint, нет алертинга при падении бота, нет метрик памяти.

### 8.5 Нет swap на сервере
При пике 477 MB RAM (зафиксировано в DIAGNOSTIC.md) при 3.7 GB total — запас есть, но без swap любой OOM немедленно убьёт процесс.

```bash
# Создать swap (1 GB):
sudo fallocate -l 1G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

### 8.6 Webhook handshake не сохраняет secret в DB
`handleWebhookEvent()` отвечает на handshake, но не вызывает `saveAsanaWebhook()`. Значит, после регистрации webhook через `/asana webhook register`, секрет сохраняется в registerWebhook → но handshake secret из заголовка X-Hook-Secret НЕ сохраняется. Нужно: при handshake вызывать `saveAsanaWebhook(webhookId, resourceGid, hookSecret)`.

### 8.7 Нет реального inter-agent tool use
`callAgent()` из `inter-agent.ts` реализован, но не подключён к Claude как tool. Агенты не могут реально вызвать друг друга — эта функция существует только для программного вызова.

---

## 9. Архитектурные рекомендации

### 9.1 Разделить HTTP-сервер Asana от Telegram-бота

Сейчас оба работают в одном процессе. При падении Asana-сервера (исключение в async handler) это может убить весь бот. Вынести webhook server в отдельный systemd unit или как минимум обернуть в `domain` с изоляцией ошибок (уже частично реализовано через try/catch в index.ts).

### 9.2 Добавить nginx reverse proxy перед Asana webhook

Текущая схема: Asana → HTTP:3456 (plaintext). Нужно:
```
Asana → HTTPS:443 (nginx/caddy с TLS) → HTTP:3456 (локально)
```
Это также позволит добавить rate limiting и IP filtering на уровне nginx.

### 9.3 Заменить session resumption на stateless

Текущий подход сохраняет Claude session_id для resume. При обновлении claude CLI или смене OAuth-аккаунта все сессии становятся невалидными, что вызывает ошибки без явного сообщения. Нужна обработка: при ошибке resume → создать новую сессию и уведомить пользователя.

```typescript
// src/agent.ts:54 — добавить fallback:
try {
  const iterator = query({ prompt, options: { resume: sessionId, ... } })
  // ...
} catch (err) {
  if (sessionId && String(err).includes('session')) {
    // сессия устарела — начать новую
    clearSession(chatId, agentId)
    const iterator = query({ prompt, options: { /* без resume */ ... } })
    // ...
  }
}
```

### 9.4 Реализовать circuit breaker для Claude CLI

Если claude CLI упал или OAuth истёк, каждое сообщение пользователя запускает новый subprocess, который немедленно падает — лавинообразный эффект. Нужен:
- счётчик последовательных ошибок
- при N ошибках подряд — переход в "degraded mode" на 5 минут
- уведомление пользователя о проблеме

### 9.5 Миграция базы данных — добавить версионирование

Текущая система миграций (migrateSchema) работает через `PRAGMA table_info()`. При сложных миграциях это хрупко. Рекомендуется добавить таблицу `schema_version` и пронумерованные миграции:
```sql
CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);
```

### 9.6 Добавить виртуальную таблицу FTS5 к воспоминаниям с агентом

Текущий `memories_fts` не учитывает `agent_id` — FTS-поиск идёт по всем агентам, фильтрация по `agent_id` происходит после JOIN. При большом количестве воспоминаний от разных агентов это неэффективно. Добавить `agent_id` в FTS:
```sql
CREATE VIRTUAL TABLE memories_fts USING fts5(
  content, agent_id,
  content='memories', content_rowid='id'
);
```

---

## Приложение: Проверенные файлы

- `/root/claudeclaw/package.json`
- `/root/claudeclaw/tsconfig.json`
- `/root/claudeclaw/CLAUDE.md`
- `/root/claudeclaw/.env` (⚠️ содержит реальные ключи)
- `/root/claudeclaw/.env.example`
- `/root/claudeclaw/src/index.ts`
- `/root/claudeclaw/src/agent.ts`
- `/root/claudeclaw/src/bot.ts`
- `/root/claudeclaw/src/config.ts`
- `/root/claudeclaw/src/db.ts`
- `/root/claudeclaw/src/env.ts`
- `/root/claudeclaw/src/memory.ts`
- `/root/claudeclaw/src/scheduler.ts`
- `/root/claudeclaw/src/schedule-cli.ts`
- `/root/claudeclaw/src/logger.ts`
- `/root/claudeclaw/src/media.ts`
- `/root/claudeclaw/src/voice.ts`
- `/root/claudeclaw/src/router.ts`
- `/root/claudeclaw/src/agent-registry.ts`
- `/root/claudeclaw/src/inter-agent.ts`
- `/root/claudeclaw/src/asana-client.ts`
- `/root/claudeclaw/src/asana-oauth.ts`
- `/root/claudeclaw/src/asana-tools.ts`
- `/root/claudeclaw/src/asana-webhook.ts`
- `/root/claudeclaw/src/asana-commands.ts`
- `/root/claudeclaw/agents/assistant/SOUL.md`
- `/root/claudeclaw/agents/ops-coordinator/SOUL.md`
- `/root/claudeclaw/agents/qc-officer/SOUL.md`
- `/root/claudeclaw/tests/asana-client.test.ts`
- `/root/claudeclaw/tests/asana-oauth.test.ts`
- `/root/claudeclaw/tests/asana-tools.test.ts`
- `/root/claudeclaw/.claude/settings.local.json`
- `/root/claudeclaw/DIAGNOSTIC.md`

---

*Аудит завершён: 2026-04-15*  
*Всего проверено файлов: 31*  
*Критических проблем: 6*  
*Важных проблем: 9*  
*Улучшений: 6*
