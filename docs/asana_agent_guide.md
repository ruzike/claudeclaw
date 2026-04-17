# Asana Agent Guide

Полный справочник для агента по работе с Asana через `[ASANA:action:key=value;key=value]`.

## 1. Что такое Asana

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

## 2. Формат вызова

```
[ASANA:action_name:key1=value1;key2=value2]
```

- Разделитель параметров — `;` (точка с запятой), **НЕ запятая**.
- Запятая внутри значения означает список (для полей `user_ids`, `project_ids`, `tag_ids`, `dependency_ids`, `dependent_ids`, `include`).
- Пропустите пустые поля — агент не отправит их в API.
- Можно вызвать несколько действий в одном ответе — все исполнятся по очереди.

## 3. Все 54 действия (компактная таблица)

Обязательные параметры **жирным**. `ws?` = `workspace_gid` (опционально, берётся из профиля).

### Задачи — создание / изменение
| Action | Params | What it does |
|---|---|---|
| `create_task` | **name**, notes?, due_on?, project_id?, assignee_gid? | Создаёт задачу. Если project_id не указан — идёт в `ASANA_PROJECT_IDS[0]`. |
| `update_task` | **task_id**, name?, notes?, due_on?, assignee_gid? | Обновляет поля. Все опциональны — что передали, то и поменяется. |
| `complete_task` | **task_id** | Отмечает выполненной. |
| `delete_task` | **task_id** | Удаляет навсегда. **Требовать подтверждение.** |
| `duplicate_task` | **task_id**, **name**, include? | Клонирует. include — список через `,`: notes, assignee, subtasks, attachments, tags, followers, projects, dates, dependencies, parent. Возвращает job gid (async). |
| `set_parent` | **task_id**, parent_id? | Делает подзадачей (parent_id) или отсоединяет (parent_id пустой). |
| `create_subtask` | **parent_id**, **name**, notes?, due_on?, assignee_gid? | Создаёт подзадачу. Альтернатива: `create_task` + `set_parent`. |

### Поиск
| Action | Params | What it does |
|---|---|---|
| `find_task` | **query**, ws? | Быстрый typeahead по названию (до 10). Для коротких запросов. |
| `search_tasks` | text?, completed?, project_ids?, assignee_gids?, tag_ids?, due_before?, due_after?, sort_by?, sort_ascending?, limit?, ws? | Full-text с фильтрами (premium). sort_by: due_date / created_at / completed_at / likes / modified_at. |
| `find_user` | **query**, ws? | Typeahead по имени → GID. **Использовать перед каждым assignee.** |
| `find_by_custom_id` | **custom_id**, ws? | По человеко-читаемому ID (напр. "AX-42"). |

### Комментарии / история
| Action | Params | What it does |
|---|---|---|
| `add_comment` | **task_id**, **text**, html? | html=true → text трактуется как HTML. |
| `list_stories` | **task_id** | История задачи (комментарии + системные события). |
| `edit_comment` | **story_id**, text? или html? | Редактирует свой комментарий. |
| `delete_comment` | **story_id** | Удаляет комментарий. |

### Секции
| Action | Params | What it does |
|---|---|---|
| `list_sections` | **project_id** | Секции проекта. |
| `create_section` | **project_id**, **name** | Создаёт секцию. |
| `update_section` | **section_id**, **name** | Переименовывает. |
| `delete_section` | **section_id** | Удаляет. |
| `move_task` | **task_id**, **section_id** | Перемещает задачу в секцию. |
| `section_tasks` | **section_id**, include_completed? | Задачи в секции. |

### Custom fields
| Action | Params | What it does |
|---|---|---|
| `list_custom_fields` | **project_id** | Поля проекта + enum options (с GID). **Вызвать перед `set_custom_field` если GID неизвестен.** |
| `list_workspace_custom_fields` | ws? | Глобальные поля workspace. |
| `get_custom_field` | **field_gid** | Детали поля, тип, все enum options. |
| `get_task_fields` | **task_id** | Читает задачу со всеми custom_field значениями. |
| `set_custom_field` | **task_id**, **field_gid**, **value** | Устанавливает значение. Text/number → как есть. Enum → GID опции. Multi_enum → GIDs через `,`. Date → "YYYY-MM-DD". People → user GID. `null` или пусто → очистить. |

### Подписчики / зависимости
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

### Задача ↔ проекты
| Action | Params | What it does |
|---|---|---|
| `add_project_to_task` | **task_id**, **project_id**, section_id? | Добавить задачу в ещё один проект. section_id кладёт сразу в секцию. |
| `remove_project_from_task` | **task_id**, **project_id** | Убрать из проекта. |
| `list_task_projects` | **task_id** | В каких проектах задача. |

### Теги
| Action | Params | What it does |
|---|---|---|
| `list_tags` | ws? | Теги workspace. |
| `create_tag` | **name**, color?, ws? | Создать тег. |
| `list_tag_tasks` | **tag_id** | Задачи с тегом. |
| `list_task_tags` | **task_id** | Теги задачи. |
| `add_tag` | **task_id**, **tag_id** | |
| `remove_tag` | **task_id**, **tag_id** | |

### Проекты
| Action | Params | What it does |
|---|---|---|
| `create_project` | **name**, notes?, color? | color: light-green/light-blue/light-red/… |
| `get_project` | **project_id** | Имя, notes, archived. |
| `update_project` | **project_id**, name?, notes?, color?, archived? | archived=true архивирует. |
| `list_workspace_projects` | archived?, ws? | Все проекты workspace (не ограничено ASANA_PROJECT_IDS). |
| `project_task_counts` | **project_id** | Счётчики: всего, открытых, закрытых, вех. |

### Пользователи / команды
| Action | Params | What it does |
|---|---|---|
| `get_user` | **user_id** | Имя, email. |
| `list_workspace_users` | ws? | Все пользователи workspace. |
| `list_teams` | ws? | Команды workspace. |
| `list_team_projects` | **team_id** | Проекты команды. |

### Портфолио (premium)
| Action | Params | What it does |
|---|---|---|
| `list_portfolios` | owner_gid?, ws? | owner_gid по умолчанию = текущий пользователь. |
| `list_portfolio_items` | **portfolio_id** | Проекты в портфолио. |
| `add_portfolio_item` | **portfolio_id**, **item_id** | Добавить проект. |
| `remove_portfolio_item` | **portfolio_id**, **item_id** | |

### Цели (premium)
| Action | Params | What it does |
|---|---|---|
| `list_goals` | team_id?, is_workspace_level?, ws? | |
| `create_goal` | **name**, team_id?, due_on?, start_on?, owner_gid?, notes?, is_workspace_level?, ws? | |
| `goal_stories` | **goal_id** | История цели. |
| `add_goal_story` | **goal_id**, **text** | Комментарий к цели. |

### Вложения
| Action | Params | What it does |
|---|---|---|
| `upload_attachment` | **task_id**, **file_path**, filename? | Загружает файл с локального пути. |
| `attach_url` | **task_id**, **url**, name? | Прикрепляет ссылку (external). |
| `list_attachments` | **task_id** | Список вложений. |
| `delete_attachment` | **attachment_id** | Удалить. |

## 4. Decision Guide — что сказал пользователь → какое действие

### Создание
- «создай задачу X» → `create_task` (name=X)
- «сделай задачу для Мираса» → `find_user` (Мирас) → `create_task` с assignee_gid
- «создай подзадачу» → `create_subtask` или `create_task` + `set_parent`
- «создай проект» → `create_project`
- «создай цель» → `create_goal` (premium)
- «добавь тег X» (не существует) → `create_tag` → `add_tag`

### Изменение
- «переименуй задачу» → `update_task` (name=)
- «перенеси срок на завтра» → `update_task` (due_on=YYYY-MM-DD)
- «назначь на Бахытжана» → `find_user` → `update_task` (assignee_gid)
- «поставь приоритет High» → `list_custom_fields` → найти option GID → `set_custom_field`
- «переместись в Done» → `list_sections` → `move_task`
- «добавь в проект Y» → `add_project_to_task`
- «архивируй проект» → `update_project` (archived=true)
- «переименуй секцию» → `update_section`
- «сделай её подзадачей X» → `set_parent` (parent_id=X)

### Удаление (требовать подтверждение!)
- «удали задачу» → `delete_task`
- «удали секцию» → `delete_section`
- «удали комментарий» → `delete_comment`
- «открепи файл» → `delete_attachment`

### Завершение
- «готово / закрой задачу» → `complete_task`

### Поиск / чтение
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

### Связи
- «подпиши Руслана» → `find_user` → `add_followers`
- «пусть X блокирует Y» → `add_dependencies` (task_id=Y, dependency_ids=X)
- «добавь тег» → `list_tags` или `create_tag` → `add_tag`

### Комментарии
- «добавь коммент» → `add_comment`
- «исправь мой коммент» → `edit_comment`
- «@тегни Бахытжана» → `find_user` → `add_followers` (чтобы он получил пуш) → `add_comment` с `<a data-asana-gid="GID">@Bахытжан</a>` (html=true)

### Портфолио / цели
- «покажи портфолио» → `list_portfolios`
- «добавь проект в портфолио» → `add_portfolio_item`
- «цели команды» → `list_goals` (team_id)
- «оставь отметку в цели» → `add_goal_story`

### Файлы
- «прикрепи файл» → `upload_attachment` (Telegram сам делает это через `/asana attach`)
- «прикрепи ссылку на чертёж» → `attach_url`
- «покажи вложения» → `list_attachments`

## 5. Готовые рецепты (Common Patterns)

### 5.1 Создать задачу и назначить по имени
```
[ASANA:find_user:query=Мирас]
→ получили gid 1234567890
[ASANA:create_task:name=Подготовить визуализации для ЖК ТОКИО;due_on=2026-04-25;assignee_gid=1234567890;project_id=<PROJECT_GID>]
```

### 5.2 Найти задачу и поставить приоритет (enum custom field)
```
[ASANA:find_task:query=визуализация ТОКИО]
→ task_gid 555...
[ASANA:list_custom_fields:project_id=<PROJECT_GID>]
→ Priority gid=777, опции: High(888), Medium(999), Low(111)
[ASANA:set_custom_field:task_id=555;field_gid=777;value=888]
```

### 5.3 Создать проект с секциями и стартовыми задачами
```
[ASANA:create_project:name=ЖК ЛОНДОН;notes=Жилой комплекс, ТЗ в чате;color=light-blue]
→ project_gid 333
[ASANA:create_section:project_id=333;name=To Do]
[ASANA:create_section:project_id=333;name=In Progress]
[ASANA:create_section:project_id=333;name=Done]
[ASANA:create_task:name=Сбор ТЗ;project_id=333]
[ASANA:create_task:name=Эскиз фасада;project_id=333]
```

### 5.4 Тегнуть человека в комментарии (чтобы получил пуш)
```
[ASANA:find_user:query=Бахытжан]        → user_gid 222
[ASANA:add_followers:task_id=555;user_ids=222]
(подождать ~2 сек)
[ASANA:add_comment:task_id=555;text=<a data-asana-gid="222">@Бахытжан</a>, просчитай бюджет;html=true]
```

### 5.5 Сводка задач пользователя с фильтром по сроку
```
[ASANA:find_user:query=Мирас]                          → 1234
[ASANA:search_tasks:assignee_gids=1234;due_before=2026-04-30;completed=false;sort_by=due_date;sort_ascending=true;limit=50]
```

### 5.6 Цепочка зависимостей: B зависит от A, C зависит от B
```
[ASANA:add_dependencies:task_id=<B>;dependency_ids=<A>]
[ASANA:add_dependencies:task_id=<C>;dependency_ids=<B>]
```

### 5.7 Перенос задачи в секцию Done + завершение
```
[ASANA:list_sections:project_id=<P>]     → Done gid = 444
[ASANA:move_task:task_id=<T>;section_id=444]
[ASANA:complete_task:task_id=<T>]
```

### 5.8 Клонирование шаблонной задачи
```
[ASANA:duplicate_task:task_id=<TEMPLATE>;name=Эскиз для нового клиента;include=notes,subtasks,dates]
```

### 5.9 Настройка webhook для проекта
Webhook-ы регистрируются **только через Telegram `/asana webhook register`** — агент не должен этого делать из разговора (требует публичного HTTPS endpoint и state).

### 5.10 Добавить проект в портфолио (premium)
```
[ASANA:list_portfolios]                         → portfolio gid 999
[ASANA:add_portfolio_item:portfolio_id=999;item_id=<PROJECT_GID>]
```

## 6. Правила, которым агент обязан следовать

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
