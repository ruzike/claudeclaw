# Trello Skill — AXIS Studio (4 доски)

## Переменные окружения (.env)
```
TRELLO_API_KEY=<TRELLO_API_KEY>
TRELLO_API_TOKEN=<TRELLO_TOKEN>
TRELLO_BOARD_PRODUCTION=m8bsDwvp
TRELLO_BOARD_CONCEPT=7ByHOqVf
TRELLO_BOARD_IDEAS=nHsBG9hD
TRELLO_BOARD_STRATEGY=zQ8M8LSp
```

Короткие переменные для curl (подставляй в команды):
```
KEY=<TRELLO_API_KEY>
TOKEN=<TRELLO_TOKEN>
```

---

## Доски и их структура

### 🏗 PRODUCTION — C3 — Рабочий проект (`m8bsDwvp`)
**Используют:** Ops Координатор (основная), Ассистент (обзор)

| Список | ID |
|---|---|
| Бэклог | `698c54df14755b7f521ead68` |
| Подготовка | `698c54df8ac3331b2c9b54a0` |
| В работе | `698c54deffd03c8952176e66` |
| На проверку | `698c54de3d34d683f16b95be` |
| Правки | `698c54dd9df0e84dd99523d8` |
| Готово | `698c54dd51559a5d15c8a21c` |

---

### 🎨 CONCEPT — C1 C2 — Концепция и Визуализация (`7ByHOqVf`)
**Используют:** Ops Координатор (основная), Ассистент (обзор)

| Список | ID |
|---|---|
| Backlog | `69940a1d4d2df709ec43fd27` |
| In Progress | `697ea1c3b95f7266bd54fa55` |
| QC Review | `69940a1daf6e50403c50ee57` |
| Approve | `69940a1ebb1f1c2645fbb86c` |
| Done | `697ea1c3b95f7266bd54fa56` |

---

### 💡 IDEAS — Идеи: Агенты (`nHsBG9hD`)
**Используют:** Ассистент (основная), Стратег (будущий)

| Список | ID |
|---|---|
| 📥 Inbox | `69a29eb6758dac974506784f` |
| 🔍 Анализ | `69a29eb76cb0bb1f6836f00a` |
| ⚙️ В работе | `69a29eb7aedfef5b9b4ac837` |
| ✅ На проверку | `69a29eb89c56de362e1873b0` |
| 🎉 Выполнено | `69a29eb84160c65689978ba1` |
| Нужно сделать | `69a29eb6de24be8cef4aa758` |
| В процессе | `69a29eb6de24be8cef4aa759` |
| Готово | `69a29eb6de24be8cef4aa75a` |

---

### 📊 STRATEGY — Стратегия (`zQ8M8LSp`)
**Используют:** Стратег (будущий), Ассистент (обзор)

| Список | ID |
|---|---|
| 💡 Идеи | `6981a0e471da9bcbff0b16c6` |
| 🎯 Цели квартала | `6981a0e45e8b615523ec154a` |
| 📅 Этот месяц | `6981a0e5768bfd1eda36cb30` |
| 🔄 Внедряю | `6981a0e5b8794a8e7ae0ea8d` |
| ✅ Внедрено | `6981a0e6c6a221cbf9b9faf1` |
| 📊 Метрики | `6981a0e63c540ca96ca3ba16` |

---

## Операции (curl)

### Получить все карточки доски
Замени `{BOARD_ID}` на нужный ID доски:
```bash
curl -s "https://api.trello.com/1/boards/{BOARD_ID}/cards?key=<TRELLO_API_KEY>&token=<TRELLO_TOKEN>&fields=name,idList,due,dueComplete,labels,url"
```

### Получить карточки конкретного списка
```bash
curl -s "https://api.trello.com/1/lists/{LIST_ID}/cards?key=<TRELLO_API_KEY>&token=<TRELLO_TOKEN>&fields=name,due,dueComplete,labels,url"
```

### Получить детали одной карточки
```bash
curl -s "https://api.trello.com/1/cards/{CARD_ID}?key=<TRELLO_API_KEY>&token=<TRELLO_TOKEN>"
```

### Создать карточку
```bash
curl -s -X POST "https://api.trello.com/1/cards" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "{НАЗВАНИЕ}",
    "idList": "{LIST_ID}",
    "due": "{ISO_DATE_UTC}",
    "key": "<TRELLO_API_KEY>",
    "token": "<TRELLO_TOKEN>"
  }'
```
Поле `due` опционально. Дата в UTC: Костанай UTC+5 → вычти 5 ч (18:00 Костанай = 13:00 UTC → `2026-04-20T13:00:00.000Z`)

### Переместить карточку в другой список
```bash
curl -s -X PUT "https://api.trello.com/1/cards/{CARD_ID}" \
  -H "Content-Type: application/json" \
  -d '{
    "idList": "{LIST_ID}",
    "key": "<TRELLO_API_KEY>",
    "token": "<TRELLO_TOKEN>"
  }'
```

### Добавить комментарий
```bash
curl -s -X POST "https://api.trello.com/1/cards/{CARD_ID}/actions/comments" \
  -H "Content-Type: application/json" \
  -d '{
    "text": "{ТЕКСТ_КОММЕНТАРИЯ}",
    "key": "<TRELLO_API_KEY>",
    "token": "<TRELLO_TOKEN>"
  }'
```

### Установить / обновить дедлайн
```bash
curl -s -X PUT "https://api.trello.com/1/cards/{CARD_ID}" \
  -H "Content-Type: application/json" \
  -d '{
    "due": "{ISO_DATE_UTC}",
    "key": "<TRELLO_API_KEY>",
    "token": "<TRELLO_TOKEN>"
  }'
```

### Отметить дедлайн выполненным
```bash
curl -s -X PUT "https://api.trello.com/1/cards/{CARD_ID}" \
  -H "Content-Type: application/json" \
  -d '{
    "dueComplete": true,
    "key": "<TRELLO_API_KEY>",
    "token": "<TRELLO_TOKEN>"
  }'
```

### Найти карточку по имени (поиск по доске)
Получи все карточки доски, потом отфильтруй по `name` в ответе.

---

## Карта ответственности агентов

| Агент | Доски | Операции |
|---|---|---|
| **Ops Координатор** | PRODUCTION, CONCEPT | Полный доступ: создать, переместить, комментировать, дедлайн |
| **Ассистент** | Все 4 | Обзор + создать задачу в любой доске по запросу пользователя |
| **Стратег** *(будущий)* | STRATEGY, IDEAS | Стратегические задачи и идеи |
| **ОКК Контролёр** | PRODUCTION, CONCEPT | Читать статус, комментировать на QC Review |

---

## Типовые сценарии

**Утренний статус (ops-coordinator):**
```bash
# 1. Карточки "В работе" на PRODUCTION
curl -s "https://api.trello.com/1/lists/698c54deffd03c8952176e66/cards?key=<TRELLO_API_KEY>&token=<TRELLO_TOKEN>&fields=name,due,dueComplete"
# 2. Карточки "In Progress" на CONCEPT
curl -s "https://api.trello.com/1/lists/697ea1c3b95f7266bd54fa55/cards?key=<TRELLO_API_KEY>&token=<TRELLO_TOKEN>&fields=name,due,dueComplete"
```

**Создать задачу в бэклог PRODUCTION:**
```bash
curl -s -X POST "https://api.trello.com/1/cards" \
  -H "Content-Type: application/json" \
  -d '{"name":"НАЗВАНИЕ","idList":"698c54df14755b7f521ead68","key":"<TRELLO_API_KEY>","token":"<TRELLO_TOKEN>"}'
```

**Добавить идею агента в IDEAS:**
```bash
curl -s -X POST "https://api.trello.com/1/cards" \
  -H "Content-Type: application/json" \
  -d '{"name":"ИДЕЯ","idList":"69a29eb6758dac974506784f","key":"<TRELLO_API_KEY>","token":"<TRELLO_TOKEN>"}'
```
