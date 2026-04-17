#!/usr/bin/env python3
"""Asana CLI — same architecture as trello.py / worksection-api.py.

Reads OAuth token from ClaudeClaw's SQLite DB (claudeclaw.db :: asana_tokens)
and refreshes it via Asana's token endpoint when expired. All commands return
plain-text output so that the agent can include it in the reply.

Usage:
  — Core —
  asana.py me                                        current user + workspace
  asana.py projects                                  non-archived projects
  asana.py all-projects                              all projects (incl archived)
  asana.py tasks <project_id>                        open tasks in project

  — Tasks —
  asana.py create <project_id> 'Title' [Notes]       create task
  asana.py update <task_id> 'Title' [Notes]          update task
  asana.py complete <task_id>                        complete task
  asana.py delete <task_id>                          delete task
  asana.py delete-all <project_id>                   delete ALL tasks in project
  asana.py delete-pattern <project_id> 'regex'       delete tasks matching regex
  asana.py duplicate <task_id> [new_title]           duplicate task
  asana.py set-parent <task_id> <parent_id>          set parent (subtask)
  asana.py task-projects <task_id>                   list projects a task is in
  asana.py task-add-project <task_id> <project_id>   add task to project
  asana.py task-remove-project <task_id> <project_id> remove task from project

  — Subtasks —
  asana.py subtasks <task_id>                        list subtasks
  asana.py subtask-create <task_id> 'Title'          create subtask

  — Search —
  asana.py search <project_id> 'query'               substring search (local)
  asana.py ftsearch 'query' [project_id]             full-text search (premium)
  asana.py find-user 'name'                          typeahead user lookup

  — Assign / move / fields —
  asana.py assign <task_id> <user_name>              assign by name
  asana.py move <task_id> <section_name>             move to section by name
  asana.py setfield <task_id> <field> <value>        set custom field by name

  — Stories (comments) —
  asana.py comment <task_id> 'text'                  add comment
  asana.py stories <task_id>                         list stories (history)
  asana.py story-edit <story_id> 'text'              edit comment
  asana.py story-delete <story_id>                   delete comment

  — Followers —
  asana.py follow <task_id> <user_name>              add follower by name
  asana.py unfollow <task_id> <user_name>            remove follower by name

  — Dependencies —
  asana.py deps <task_id>                            list dependencies
  asana.py dep-add <task_id> <dep_task_id>           add dependency
  asana.py dep-remove <task_id> <dep_task_id>        remove dependency

  — Tags —
  asana.py tags                                      list workspace tags
  asana.py tag-create 'name'                         create tag
  asana.py tag-add <task_id> <tag_name>              add tag to task
  asana.py tag-remove <task_id> <tag_name>           remove tag from task
  asana.py tag-tasks <tag_name>                      list tasks with tag

  — Sections —
  asana.py sections <project_id>                     list sections
  asana.py section-create <project_id> 'name'        create section
  asana.py section-delete <section_id>               delete section

  — Attachments —
  asana.py attachments <task_id>                     list attachments
  asana.py attach-url <task_id> <url> [name]         attach external URL
  asana.py attach-delete <attachment_id>             delete attachment

  — Users & teams —
  asana.py users                                     workspace users
  asana.py user <name>                               user details by name
  asana.py teams                                     workspace teams

  — Projects extras —
  asana.py project-update <project_id> 'name'        rename project
  asana.py project-counts <project_id>               task counts
  asana.py project-members <project_id>              members of project

  — Portfolios (premium) —
  asana.py portfolios                                list my portfolios
  asana.py portfolio-items <portfolio_id>            items in portfolio
  asana.py portfolio-add <portfolio_id> <project_id> add project
  asana.py portfolio-remove <portfolio_id> <project_id> remove project

  — Goals (premium) —
  asana.py goals                                     list workspace goals
  asana.py goal-create 'title' [workspace_gid]       create goal
  asana.py goal-stories <goal_id>                    goal status updates

  — Webhooks —
  asana.py webhooks                                  list active webhooks
  asana.py webhook-delete <webhook_id>               delete webhook
"""
from __future__ import annotations

import json
import os
import re
import sqlite3
import sys
import time
from pathlib import Path
from typing import Any

import requests

# ─── paths ────────────────────────────────────────────────────────────────
_PROD_ROOT = Path('/home/claw/claudeclaw')
_DEV_ROOT  = Path('/root/claudeclaw')
ROOT = _PROD_ROOT if _PROD_ROOT.exists() else _DEV_ROOT
DB_PATH  = ROOT / 'store' / 'claudeclaw.db'
ENV_PATH = ROOT / '.env'

API_BASE  = 'https://app.asana.com/api/1.0'
TOKEN_URL = 'https://app.asana.com/-/oauth_token'
EXPIRY_BUFFER_MS = 59_000

# ─── .env parser (same format as src/env.ts) ──────────────────────────────
def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    if not ENV_PATH.exists():
        return env
    for line in ENV_PATH.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        k, v = line.split('=', 1)
        v = v.strip().strip('"').strip("'")
        env[k.strip()] = v
    return env

ENV = load_env()
CLIENT_ID     = ENV.get('ASANA_CLIENT_ID', '')
CLIENT_SECRET = ENV.get('ASANA_CLIENT_SECRET', '')

# ─── token management (mirrors src/asana-oauth.ts) ────────────────────────
def _db() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), timeout=10)
    conn.execute('PRAGMA journal_mode = WAL')
    conn.row_factory = sqlite3.Row
    return conn

def _get_token_row() -> sqlite3.Row | None:
    with _db() as c:
        row = c.execute('SELECT * FROM asana_tokens ORDER BY id DESC LIMIT 1').fetchone()
    return row

def _save_new_token(access: str, refresh: str, expires_at: int, user_gid: str) -> None:
    with _db() as c:
        c.execute('DELETE FROM asana_tokens')
        c.execute(
            'INSERT INTO asana_tokens (access_token, refresh_token, expires_at, user_gid) '
            'VALUES (?, ?, ?, ?)',
            (access, refresh, expires_at, user_gid),
        )
        c.commit()

def _update_access_token(access: str, expires_at: int) -> None:
    with _db() as c:
        c.execute(
            'UPDATE asana_tokens SET access_token = ?, expires_at = ? '
            'WHERE id = (SELECT MAX(id) FROM asana_tokens)',
            (access, expires_at),
        )
        c.commit()

def _refresh(refresh_token: str) -> str:
    if not CLIENT_ID or not CLIENT_SECRET:
        die("ASANA_CLIENT_ID/SECRET not set in .env — cannot refresh token")
    r = requests.post(
        TOKEN_URL,
        data={
            'grant_type':    'refresh_token',
            'client_id':     CLIENT_ID,
            'client_secret': CLIENT_SECRET,
            'refresh_token': refresh_token,
        },
        timeout=30,
    )
    if not r.ok:
        die(f"Asana token refresh failed: {r.status_code} {r.text}")
    d = r.json()
    if 'access_token' not in d or 'expires_in' not in d:
        die(f"Asana refresh response malformed: {d}")
    expires_at = int(time.time() * 1000) + d['expires_in'] * 1000
    new_refresh = d.get('refresh_token')
    if new_refresh and new_refresh != refresh_token:
        existing = _get_token_row()
        _save_new_token(d['access_token'], new_refresh, expires_at, existing['user_gid'] if existing else '')
    else:
        _update_access_token(d['access_token'], expires_at)
    return d['access_token']

def get_access_token() -> str:
    row = _get_token_row()
    if row is None:
        die("No Asana OAuth token found — run /asana auth in Telegram first")
    now_ms = int(time.time() * 1000)
    if now_ms < row['expires_at'] - EXPIRY_BUFFER_MS:
        return row['access_token']
    return _refresh(row['refresh_token'])

# ─── HTTP wrapper with pagination + 429 retry ─────────────────────────────
def _headers() -> dict[str, str]:
    return {'Authorization': f'Bearer {get_access_token()}', 'Accept': 'application/json'}

def asana_request(method: str, path: str, *, params: dict | None = None, body: dict | None = None,
                  max_retries: int = 3) -> dict:
    url = API_BASE + path
    for attempt in range(max_retries):
        r = requests.request(
            method, url,
            params=params,
            json=({'data': body} if body is not None else None),
            headers=_headers(),
            timeout=30,
        )
        if r.status_code == 429:
            wait = min(int(r.headers.get('Retry-After', '5')), 60)
            print(f"⏳ 429 rate limit — ждём {wait}с (попытка {attempt+1}/{max_retries})", file=sys.stderr)
            time.sleep(wait)
            continue
        if r.status_code == 401:
            die("401 Unauthorized — run /asana auth to re-login")
        if r.status_code == 402:
            die("402 — требуется премиум Asana для этого действия")
        if not r.ok:
            try:
                msg = r.json().get('errors', [{}])[0].get('message', r.text)
            except Exception:
                msg = r.text
            die(f"Asana API error {r.status_code}: {msg}")
        return r.json()
    die(f"Max retries exceeded for {method} {path}")

def fetch_all(path: str, *, params: dict | None = None) -> list[dict]:
    """Follow next_page.offset until done (limit=100 per page)."""
    params = dict(params or {})
    params.setdefault('limit', 100)
    out: list[dict] = []
    while True:
        res = asana_request('GET', path, params=params)
        out.extend(res.get('data', []) or [])
        nxt = (res.get('next_page') or {}).get('offset')
        if not nxt:
            return out
        params['offset'] = nxt

# ─── helpers ──────────────────────────────────────────────────────────────
def die(msg: str) -> None:
    print(f"❌ {msg}")
    sys.exit(1)

def me() -> dict:
    return asana_request('GET', '/users/me', params={'opt_fields': 'gid,name,workspaces.gid,workspaces.name'})['data']

_workspace_cache: str | None = None
def workspace_gid() -> str:
    global _workspace_cache
    if _workspace_cache:
        return _workspace_cache
    u = me()
    ws = (u.get('workspaces') or [{}])[0].get('gid')
    if not ws:
        die("У пользователя нет workspace")
    _workspace_cache = ws
    return ws

# ─── commands ─────────────────────────────────────────────────────────────
def cmd_me() -> None:
    u = me()
    ws_list = ', '.join(f"{w['name']}({w['gid']})" for w in (u.get('workspaces') or []))
    print(f"👤 {u['name']} (gid: {u['gid']})")
    print(f"🏢 Workspaces: {ws_list}")

def cmd_projects() -> None:
    projects = fetch_all(
        f"/workspaces/{workspace_gid()}/projects",
        params={'opt_fields': 'gid,name,archived', 'archived': 'false'},
    )
    if not projects:
        print("Проектов нет"); return
    print(f"📁 Проектов: {len(projects)}")
    for p in projects:
        print(f"  • {p['name']} ({p['gid']})")

def cmd_tasks(project_id: str) -> None:
    tasks = fetch_all('/tasks', params={
        'project': project_id,
        'opt_fields': 'gid,name,completed,assignee.name,due_on',
    })
    open_tasks = [t for t in tasks if not t.get('completed')]
    if not open_tasks:
        print(f"Открытых задач в проекте {project_id}: 0"); return
    print(f"📋 Открытых задач: {len(open_tasks)}")
    for t in open_tasks:
        a = t.get('assignee') or {}
        parts = [f"[{t['gid']}] {t['name']}"]
        if a.get('name'): parts.append(f"👤 {a['name']}")
        if t.get('due_on'): parts.append(f"📅 {t['due_on']}")
        print('  • ' + ' — '.join(parts))

def cmd_create(project_id: str, title: str, notes: str = '') -> None:
    body = {'name': title, 'projects': [project_id]}
    if notes:
        body['notes'] = notes
    res = asana_request('POST', '/tasks', body=body)
    t = res['data']
    print(f"✅ Задача создана: {t['name']} (gid: {t['gid']})")

def cmd_update(task_id: str, title: str | None = None, notes: str | None = None) -> None:
    body: dict[str, Any] = {}
    if title:  body['name']  = title
    if notes is not None: body['notes'] = notes
    if not body:
        die("update: укажите title и/или notes")
    res = asana_request('PUT', f'/tasks/{task_id}', body=body)
    print(f"✅ Задача обновлена: {res['data']['name']}")

def cmd_complete(task_id: str) -> None:
    asana_request('PUT', f'/tasks/{task_id}', body={'completed': True})
    print(f"✅ Задача {task_id} закрыта")

def cmd_delete(task_id: str) -> None:
    asana_request('DELETE', f'/tasks/{task_id}')
    print(f"🗑️ Задача {task_id} удалена")

def cmd_delete_all(project_id: str) -> None:
    tasks = fetch_all('/tasks', params={'project': project_id, 'opt_fields': 'gid,name'})
    if not tasks:
        print(f"В проекте {project_id} задач нет"); return
    print(f"Удаляю {len(tasks)} задач из проекта {project_id}…")
    ok = 0; fail = 0
    for t in tasks:
        try:
            asana_request('DELETE', f"/tasks/{t['gid']}")
            ok += 1
        except SystemExit:
            # die() already printed; continue
            fail += 1
    print(f"✅ Удалено: {ok}/{len(tasks)}" + (f" (ошибок: {fail})" if fail else ""))

def cmd_delete_pattern(project_id: str, pattern: str) -> None:
    tasks = fetch_all('/tasks', params={'project': project_id, 'opt_fields': 'gid,name'})
    try:
        rx = re.compile(pattern)
    except re.error as e:
        die(f"Невалидный regex: {e}")
    matched = [t for t in tasks if rx.search(t['name'] or '')]
    if not matched:
        print(f"По шаблону '{pattern}' в проекте {project_id} совпадений нет"); return
    print(f"Удаляю {len(matched)} задач по шаблону '{pattern}'…")
    ok = 0
    for t in matched:
        asana_request('DELETE', f"/tasks/{t['gid']}")
        ok += 1
        print(f"  🗑️ {t['name']}")
    print(f"✅ Удалено: {ok}/{len(matched)}")

def cmd_comment(task_id: str, text: str) -> None:
    asana_request('POST', f'/tasks/{task_id}/stories', body={'text': text})
    print(f"✅ Комментарий добавлен к задаче {task_id}")

def cmd_search(project_id: str, query: str) -> None:
    tasks = fetch_all('/tasks', params={'project': project_id, 'opt_fields': 'gid,name,completed'})
    q = query.lower()
    hits = [t for t in tasks if q in (t['name'] or '').lower()]
    if not hits:
        print(f"По запросу '{query}' в проекте {project_id} ничего не найдено"); return
    print(f"🔍 Найдено: {len(hits)}")
    for t in hits:
        done = '✔' if t.get('completed') else '○'
        print(f"  {done} [{t['gid']}] {t['name']}")

def _resolve_user(name: str) -> tuple[str, str]:
    """Return (gid, full_name) for the best typeahead match or die."""
    ws = workspace_gid()
    res = asana_request('GET', f'/workspaces/{ws}/typeahead', params={
        'resource_type': 'user', 'query': name, 'count': 10,
        'opt_fields': 'gid,name',
    })
    matches = res.get('data', []) or []
    if not matches:
        die(f"Пользователь '{name}' не найден")
    return matches[0]['gid'], matches[0]['name']

def cmd_assign(task_id: str, user_name: str) -> None:
    gid, resolved = _resolve_user(user_name)
    asana_request('PUT', f'/tasks/{task_id}', body={'assignee': gid})
    print(f"✅ Задача {task_id} назначена на {resolved} (gid: {gid})")

def _task_project(task_id: str) -> str:
    t = asana_request('GET', f'/tasks/{task_id}', params={'opt_fields': 'projects.gid'})['data']
    projects = t.get('projects') or []
    if not projects:
        die(f"У задачи {task_id} нет проекта — секцию не определить")
    return projects[0]['gid']

def _resolve_section(project_id: str, name: str) -> tuple[str, str]:
    sections = fetch_all(f'/projects/{project_id}/sections', params={'opt_fields': 'gid,name'})
    for s in sections:
        if s['name'].strip().lower() == name.strip().lower():
            return s['gid'], s['name']
    # partial match fallback
    for s in sections:
        if name.strip().lower() in s['name'].strip().lower():
            return s['gid'], s['name']
    die(f"Секция '{name}' не найдена. Доступные: {', '.join(s['name'] for s in sections) or '—'}")

def cmd_move(task_id: str, section_name: str) -> None:
    project_id = _task_project(task_id)
    sid, sname = _resolve_section(project_id, section_name)
    asana_request('POST', f'/sections/{sid}/addTask', body={'task': task_id})
    print(f"✅ Задача {task_id} перемещена в секцию {sname}")

def _resolve_field(project_id: str, field_name: str, value: str) -> tuple[str, Any]:
    """Return (field_gid, processed_value) — looks up enum option by label if needed."""
    res = asana_request('GET', f'/projects/{project_id}', params={
        'opt_fields': 'custom_field_settings.custom_field.gid,'
                      'custom_field_settings.custom_field.name,'
                      'custom_field_settings.custom_field.resource_subtype,'
                      'custom_field_settings.custom_field.enum_options.gid,'
                      'custom_field_settings.custom_field.enum_options.name',
    })
    settings = res['data'].get('custom_field_settings') or []
    fields = [s['custom_field'] for s in settings]
    target = None
    for f in fields:
        if f['name'].strip().lower() == field_name.strip().lower():
            target = f; break
    if target is None:
        die(f"Поле '{field_name}' не найдено. Доступные: {', '.join(f['name'] for f in fields) or '—'}")
    subtype = target.get('resource_subtype') or ''
    if subtype == 'enum':
        for opt in target.get('enum_options') or []:
            if opt['name'].strip().lower() == value.strip().lower():
                return target['gid'], opt['gid']
        die(f"Значение '{value}' не найдено. Варианты: {', '.join(o['name'] for o in target.get('enum_options') or [])}")
    if subtype == 'number':
        try:
            return target['gid'], float(value)
        except ValueError:
            die(f"'{value}' не число для поля {field_name}")
    return target['gid'], value

def cmd_setfield(task_id: str, field_name: str, value: str) -> None:
    project_id = _task_project(task_id)
    fgid, processed = _resolve_field(project_id, field_name, value)
    asana_request('PUT', f'/tasks/{task_id}', body={'custom_fields': {fgid: processed}})
    print(f"✅ Поле '{field_name}' для задачи {task_id} = {value}")

# ─── extended commands ────────────────────────────────────────────────────

# projects extras ---
def cmd_all_projects() -> None:
    projects = fetch_all(
        f"/workspaces/{workspace_gid()}/projects",
        params={'opt_fields': 'gid,name,archived'},
    )
    if not projects:
        print("Проектов нет"); return
    print(f"📁 Проектов: {len(projects)} (включая архивные)")
    for p in projects:
        flag = ' 📦' if p.get('archived') else ''
        print(f"  • {p['name']} ({p['gid']}){flag}")

def cmd_project_update(project_id: str, name: str) -> None:
    asana_request('PUT', f'/projects/{project_id}', body={'name': name})
    print(f"✅ Проект {project_id} переименован → {name}")

def cmd_project_counts(project_id: str) -> None:
    res = asana_request('GET', f'/projects/{project_id}/task_counts', params={
        'opt_fields': 'num_tasks,num_incomplete_tasks,num_completed_tasks,num_milestones',
    })['data']
    print(f"📊 Проект {project_id}:")
    print(f"  • Всего задач: {res.get('num_tasks', '—')}")
    print(f"  • Открытых: {res.get('num_incomplete_tasks', '—')}")
    print(f"  • Закрытых: {res.get('num_completed_tasks', '—')}")
    print(f"  • Вех: {res.get('num_milestones', '—')}")

def cmd_project_members(project_id: str) -> None:
    res = asana_request('GET', f'/projects/{project_id}', params={
        'opt_fields': 'members.gid,members.name',
    })['data']
    members = res.get('members') or []
    if not members:
        print(f"В проекте {project_id} участников нет"); return
    print(f"👥 Участников: {len(members)}")
    for m in members:
        print(f"  • {m['name']} ({m['gid']})")

# subtasks ---
def cmd_subtasks(task_id: str) -> None:
    tasks = fetch_all(f'/tasks/{task_id}/subtasks', params={
        'opt_fields': 'gid,name,completed,assignee.name,due_on',
    })
    if not tasks:
        print(f"Подзадач у задачи {task_id} нет"); return
    print(f"📋 Подзадач: {len(tasks)}")
    for t in tasks:
        done = '✔' if t.get('completed') else '○'
        parts = [f"{done} [{t['gid']}] {t['name']}"]
        a = t.get('assignee') or {}
        if a.get('name'): parts.append(f"👤 {a['name']}")
        if t.get('due_on'): parts.append(f"📅 {t['due_on']}")
        print('  • ' + ' — '.join(parts))

def cmd_subtask_create(parent_id: str, title: str) -> None:
    res = asana_request('POST', f'/tasks/{parent_id}/subtasks', body={'name': title})
    t = res['data']
    print(f"✅ Подзадача создана: {t['name']} (gid: {t['gid']})")

# stories ---
def cmd_stories(task_id: str) -> None:
    stories = fetch_all(f'/tasks/{task_id}/stories', params={
        'opt_fields': 'gid,type,text,created_at,created_by.name,resource_subtype',
    })
    if not stories:
        print(f"История задачи {task_id} пуста"); return
    print(f"📜 Событий: {len(stories)}")
    for s in stories:
        who = (s.get('created_by') or {}).get('name', '—')
        when = (s.get('created_at') or '')[:10]
        stype = s.get('type') or s.get('resource_subtype') or '—'
        text = (s.get('text') or '').replace('\n', ' ')[:160]
        print(f"  • [{s['gid']}] {when} {who} ({stype}): {text}")

def cmd_story_edit(story_id: str, text: str) -> None:
    asana_request('PUT', f'/stories/{story_id}', body={'text': text})
    print(f"✅ Комментарий {story_id} обновлён")

def cmd_story_delete(story_id: str) -> None:
    asana_request('DELETE', f'/stories/{story_id}')
    print(f"🗑️ Комментарий {story_id} удалён")

# followers ---
def cmd_follow(task_id: str, user_name: str) -> None:
    gid, resolved = _resolve_user(user_name)
    asana_request('POST', f'/tasks/{task_id}/addFollowers', body={'followers': [gid]})
    print(f"✅ {resolved} подписан на задачу {task_id}")

def cmd_unfollow(task_id: str, user_name: str) -> None:
    gid, resolved = _resolve_user(user_name)
    asana_request('POST', f'/tasks/{task_id}/removeFollowers', body={'followers': [gid]})
    print(f"✅ {resolved} отписан от задачи {task_id}")

# dependencies ---
def cmd_deps(task_id: str) -> None:
    deps = fetch_all(f'/tasks/{task_id}/dependencies', params={'opt_fields': 'gid,name,completed'})
    if not deps:
        print(f"У задачи {task_id} нет зависимостей"); return
    print(f"🔗 Зависимостей: {len(deps)}")
    for d in deps:
        done = '✔' if d.get('completed') else '○'
        print(f"  {done} [{d['gid']}] {d['name']}")

def cmd_dep_add(task_id: str, dep_id: str) -> None:
    asana_request('POST', f'/tasks/{task_id}/addDependencies', body={'dependencies': [dep_id]})
    print(f"✅ Зависимость {dep_id} добавлена к задаче {task_id}")

def cmd_dep_remove(task_id: str, dep_id: str) -> None:
    asana_request('POST', f'/tasks/{task_id}/removeDependencies', body={'dependencies': [dep_id]})
    print(f"✅ Зависимость {dep_id} убрана из задачи {task_id}")

# tags ---
def _resolve_tag(name: str) -> tuple[str, str]:
    tags = fetch_all(f'/workspaces/{workspace_gid()}/tags', params={'opt_fields': 'gid,name'})
    for t in tags:
        if t['name'].strip().lower() == name.strip().lower():
            return t['gid'], t['name']
    die(f"Тег '{name}' не найден. Доступные: {', '.join(t['name'] for t in tags) or '—'}")

def cmd_tags() -> None:
    tags = fetch_all(f'/workspaces/{workspace_gid()}/tags', params={'opt_fields': 'gid,name,color'})
    if not tags:
        print("Тегов нет"); return
    print(f"🏷️  Тегов: {len(tags)}")
    for t in tags:
        c = f" [{t['color']}]" if t.get('color') else ''
        print(f"  • {t['name']} ({t['gid']}){c}")

def cmd_tag_create(name: str) -> None:
    res = asana_request('POST', '/tags', body={'name': name, 'workspace': workspace_gid()})
    t = res['data']
    print(f"✅ Тег создан: {t['name']} ({t['gid']})")

def cmd_tag_add(task_id: str, tag_name: str) -> None:
    tgid, resolved = _resolve_tag(tag_name)
    asana_request('POST', f'/tasks/{task_id}/addTag', body={'tag': tgid})
    print(f"✅ Тег {resolved} добавлен к задаче {task_id}")

def cmd_tag_remove(task_id: str, tag_name: str) -> None:
    tgid, resolved = _resolve_tag(tag_name)
    asana_request('POST', f'/tasks/{task_id}/removeTag', body={'tag': tgid})
    print(f"✅ Тег {resolved} убран из задачи {task_id}")

def cmd_tag_tasks(tag_name: str) -> None:
    tgid, resolved = _resolve_tag(tag_name)
    tasks = fetch_all(f'/tags/{tgid}/tasks', params={'opt_fields': 'gid,name,completed'})
    if not tasks:
        print(f"По тегу {resolved} задач нет"); return
    print(f"📋 С тегом {resolved}: {len(tasks)}")
    for t in tasks:
        done = '✔' if t.get('completed') else '○'
        print(f"  {done} [{t['gid']}] {t['name']}")

# sections ---
def cmd_sections(project_id: str) -> None:
    sections = fetch_all(f'/projects/{project_id}/sections', params={'opt_fields': 'gid,name'})
    if not sections:
        print(f"В проекте {project_id} секций нет"); return
    print(f"📑 Секций: {len(sections)}")
    for s in sections:
        print(f"  • {s['name']} ({s['gid']})")

def cmd_section_create(project_id: str, name: str) -> None:
    res = asana_request('POST', f'/projects/{project_id}/sections', body={'name': name})
    s = res['data']
    print(f"✅ Секция создана: {s['name']} ({s['gid']})")

def cmd_section_delete(section_id: str) -> None:
    asana_request('DELETE', f'/sections/{section_id}')
    print(f"🗑️ Секция {section_id} удалена")

# attachments ---
def cmd_attachments(task_id: str) -> None:
    atts = fetch_all(f'/tasks/{task_id}/attachments', params={
        'opt_fields': 'gid,name,resource_subtype,host,download_url,view_url',
    })
    if not atts:
        print(f"У задачи {task_id} вложений нет"); return
    print(f"📎 Вложений: {len(atts)}")
    for a in atts:
        url = a.get('view_url') or a.get('download_url') or ''
        sub = a.get('resource_subtype') or a.get('host') or '—'
        print(f"  • [{a['gid']}] {a['name']} ({sub}) {url}")

def cmd_attach_url(task_id: str, url: str, name: str = '') -> None:
    body = {'parent': task_id, 'resource_subtype': 'external', 'url': url}
    if name:
        body['name'] = name
    res = asana_request('POST', '/attachments', body=body)
    a = res['data']
    print(f"✅ Ссылка прикреплена к задаче {task_id}: {a.get('name') or url} ({a['gid']})")

def cmd_attach_delete(att_id: str) -> None:
    asana_request('DELETE', f'/attachments/{att_id}')
    print(f"🗑️ Вложение {att_id} удалено")

# users & teams ---
def cmd_users() -> None:
    users = fetch_all(f'/workspaces/{workspace_gid()}/users', params={
        'opt_fields': 'gid,name,email',
    })
    if not users:
        print("Пользователей нет"); return
    print(f"👥 Пользователей: {len(users)}")
    for u in users:
        email = f" <{u['email']}>" if u.get('email') else ''
        print(f"  • {u['name']} ({u['gid']}){email}")

def cmd_user(name: str) -> None:
    gid, resolved = _resolve_user(name)
    res = asana_request('GET', f'/users/{gid}', params={'opt_fields': 'gid,name,email,photo.image_60x60'})['data']
    print(f"👤 {res['name']} (gid: {res['gid']})")
    if res.get('email'):
        print(f"   ✉️ {res['email']}")

def cmd_teams() -> None:
    ws = workspace_gid()
    try:
        teams = fetch_all(f'/organizations/{ws}/teams', params={'opt_fields': 'gid,name'})
    except SystemExit:
        # fallback — if workspace is not an organization, try user's teams
        teams = fetch_all('/users/me/teams', params={'organization': ws, 'opt_fields': 'gid,name'})
    if not teams:
        print("Команд нет (возможно, workspace не является organization)"); return
    print(f"🛡️  Команд: {len(teams)}")
    for t in teams:
        print(f"  • {t['name']} ({t['gid']})")

# task ↔ projects ---
def cmd_task_projects(task_id: str) -> None:
    t = asana_request('GET', f'/tasks/{task_id}', params={'opt_fields': 'projects.gid,projects.name'})['data']
    projects = t.get('projects') or []
    if not projects:
        print(f"Задача {task_id} не принадлежит ни одному проекту"); return
    print(f"📁 Задача в проектах: {len(projects)}")
    for p in projects:
        print(f"  • {p['name']} ({p['gid']})")

def cmd_task_add_project(task_id: str, project_id: str) -> None:
    asana_request('POST', f'/tasks/{task_id}/addProject', body={'project': project_id})
    print(f"✅ Задача {task_id} добавлена в проект {project_id}")

def cmd_task_remove_project(task_id: str, project_id: str) -> None:
    asana_request('POST', f'/tasks/{task_id}/removeProject', body={'project': project_id})
    print(f"✅ Задача {task_id} убрана из проекта {project_id}")

def cmd_duplicate(task_id: str, new_title: str = '') -> None:
    body: dict[str, Any] = {'include': ['notes', 'assignee', 'subtasks', 'dates', 'dependencies']}
    if new_title:
        body['name'] = new_title
    res = asana_request('POST', f'/tasks/{task_id}/duplicate', body=body)
    job = res['data']
    name = job.get('new_task', {}).get('name') or job.get('name') or '—'
    gid = job.get('new_task', {}).get('gid') or job.get('gid') or '—'
    print(f"✅ Задача {task_id} дублируется (job: {job.get('gid','')}). Новая задача: {name} ({gid})")

def cmd_set_parent(task_id: str, parent_id: str) -> None:
    body = {'parent': parent_id if parent_id else None}
    asana_request('POST', f'/tasks/{task_id}/setParent', body=body)
    print(f"✅ Родитель задачи {task_id} = {parent_id or 'null (detached)'}")

# portfolios (premium) ---
def cmd_portfolios() -> None:
    ws = workspace_gid()
    u = me()
    portfolios = fetch_all('/portfolios', params={
        'workspace': ws, 'owner': u['gid'], 'opt_fields': 'gid,name,color',
    })
    if not portfolios:
        print("Портфолио нет"); return
    print(f"📂 Портфолио: {len(portfolios)}")
    for p in portfolios:
        print(f"  • {p['name']} ({p['gid']})")

def cmd_portfolio_items(portfolio_id: str) -> None:
    items = fetch_all(f'/portfolios/{portfolio_id}/items', params={'opt_fields': 'gid,name,resource_type'})
    if not items:
        print(f"Портфолио {portfolio_id} пустое"); return
    print(f"📁 Items: {len(items)}")
    for i in items:
        print(f"  • {i['name']} ({i['gid']}) [{i.get('resource_type','')}]")

def cmd_portfolio_add(portfolio_id: str, item_id: str) -> None:
    asana_request('POST', f'/portfolios/{portfolio_id}/addItem', body={'item': item_id})
    print(f"✅ Проект {item_id} добавлен в портфолио {portfolio_id}")

def cmd_portfolio_remove(portfolio_id: str, item_id: str) -> None:
    asana_request('POST', f'/portfolios/{portfolio_id}/removeItem', body={'item': item_id})
    print(f"✅ Проект {item_id} убран из портфолио {portfolio_id}")

# goals (premium) ---
def cmd_goals() -> None:
    goals = fetch_all('/goals', params={
        'workspace': workspace_gid(), 'opt_fields': 'gid,name,status,due_on',
    })
    if not goals:
        print("Целей нет"); return
    print(f"🎯 Целей: {len(goals)}")
    for g in goals:
        due = f" · 📅 {g['due_on']}" if g.get('due_on') else ''
        st = f" [{g['status']}]" if g.get('status') else ''
        print(f"  • {g['name']} ({g['gid']}){st}{due}")

def cmd_goal_create(title: str, workspace_arg: str = '') -> None:
    ws = workspace_arg or workspace_gid()
    res = asana_request('POST', '/goals', body={'name': title, 'workspace': ws})
    g = res['data']
    print(f"✅ Цель создана: {g['name']} ({g['gid']})")

def cmd_goal_stories(goal_id: str) -> None:
    updates = fetch_all(f'/status_updates', params={
        'parent': goal_id, 'opt_fields': 'gid,title,status_type,text,created_at,created_by.name',
    })
    if not updates:
        print(f"У цели {goal_id} нет обновлений статуса"); return
    print(f"📜 Обновлений: {len(updates)}")
    for u in updates:
        who = (u.get('created_by') or {}).get('name', '—')
        when = (u.get('created_at') or '')[:10]
        st = u.get('status_type') or '—'
        title = u.get('title') or ''
        print(f"  • [{u['gid']}] {when} {who} ({st}): {title}")

# webhooks ---
def cmd_webhooks() -> None:
    hooks = fetch_all('/webhooks', params={
        'workspace': workspace_gid(),
        'opt_fields': 'gid,resource.gid,resource.name,target,active',
    })
    if not hooks:
        print("Вебхуков нет"); return
    print(f"🪝 Вебхуков: {len(hooks)}")
    for h in hooks:
        res = h.get('resource') or {}
        state = '✅' if h.get('active') else '⏸️'
        print(f"  {state} [{h['gid']}] → {h.get('target','')} (resource: {res.get('name','?')}/{res.get('gid','?')})")

def cmd_webhook_delete(hook_id: str) -> None:
    asana_request('DELETE', f'/webhooks/{hook_id}')
    print(f"🗑️ Вебхук {hook_id} удалён")

# search extras ---
def cmd_ftsearch(query: str, project_id: str = '') -> None:
    ws = workspace_gid()
    params: dict[str, Any] = {
        'text': query,
        'limit': 50,
        'opt_fields': 'gid,name,completed,assignee.name,due_on,projects.name',
    }
    if project_id:
        params['projects.any'] = project_id
    res = asana_request('GET', f'/workspaces/{ws}/tasks/search', params=params)
    hits = res.get('data') or []
    if not hits:
        print(f"По запросу '{query}' ничего не найдено"); return
    print(f"🔍 Найдено: {len(hits)}")
    for t in hits:
        done = '✔' if t.get('completed') else '○'
        a = (t.get('assignee') or {}).get('name')
        parts = [f"{done} [{t['gid']}] {t['name']}"]
        if a: parts.append(f"👤 {a}")
        if t.get('due_on'): parts.append(f"📅 {t['due_on']}")
        print('  • ' + ' — '.join(parts))

def cmd_find_user(name: str) -> None:
    gid, resolved = _resolve_user(name)
    print(f"👤 {resolved} (gid: {gid})")

# ─── dispatch ─────────────────────────────────────────────────────────────
USAGE = __doc__

def main(argv: list[str]) -> None:
    if len(argv) < 2:
        print(USAGE); sys.exit(1)
    cmd = argv[1]
    args = argv[2:]
    try:
        # — core —
        if cmd == 'me':
            cmd_me()
        elif cmd == 'projects':
            cmd_projects()
        elif cmd == 'all-projects':
            cmd_all_projects()
        elif cmd == 'tasks' and args:
            cmd_tasks(args[0])

        # — tasks —
        elif cmd == 'create' and len(args) >= 2:
            cmd_create(args[0], args[1], args[2] if len(args) > 2 else '')
        elif cmd == 'update' and len(args) >= 2:
            cmd_update(args[0], args[1] if len(args) > 1 else None, args[2] if len(args) > 2 else None)
        elif cmd == 'complete' and args:
            cmd_complete(args[0])
        elif cmd == 'delete' and args:
            cmd_delete(args[0])
        elif cmd == 'delete-all' and args:
            cmd_delete_all(args[0])
        elif cmd == 'delete-pattern' and len(args) >= 2:
            cmd_delete_pattern(args[0], args[1])
        elif cmd == 'duplicate' and args:
            cmd_duplicate(args[0], args[1] if len(args) > 1 else '')
        elif cmd == 'set-parent' and len(args) >= 2:
            cmd_set_parent(args[0], args[1])
        elif cmd == 'task-projects' and args:
            cmd_task_projects(args[0])
        elif cmd == 'task-add-project' and len(args) >= 2:
            cmd_task_add_project(args[0], args[1])
        elif cmd == 'task-remove-project' and len(args) >= 2:
            cmd_task_remove_project(args[0], args[1])

        # — subtasks —
        elif cmd == 'subtasks' and args:
            cmd_subtasks(args[0])
        elif cmd == 'subtask-create' and len(args) >= 2:
            cmd_subtask_create(args[0], args[1])

        # — search —
        elif cmd == 'search' and len(args) >= 2:
            cmd_search(args[0], args[1])
        elif cmd == 'ftsearch' and args:
            cmd_ftsearch(args[0], args[1] if len(args) > 1 else '')
        elif cmd == 'find-user' and args:
            cmd_find_user(args[0])

        # — assign / move / fields —
        elif cmd == 'assign' and len(args) >= 2:
            cmd_assign(args[0], args[1])
        elif cmd == 'move' and len(args) >= 2:
            cmd_move(args[0], args[1])
        elif cmd == 'setfield' and len(args) >= 3:
            cmd_setfield(args[0], args[1], args[2])

        # — stories —
        elif cmd == 'comment' and len(args) >= 2:
            cmd_comment(args[0], args[1])
        elif cmd == 'stories' and args:
            cmd_stories(args[0])
        elif cmd == 'story-edit' and len(args) >= 2:
            cmd_story_edit(args[0], args[1])
        elif cmd == 'story-delete' and args:
            cmd_story_delete(args[0])

        # — followers —
        elif cmd == 'follow' and len(args) >= 2:
            cmd_follow(args[0], args[1])
        elif cmd == 'unfollow' and len(args) >= 2:
            cmd_unfollow(args[0], args[1])

        # — dependencies —
        elif cmd == 'deps' and args:
            cmd_deps(args[0])
        elif cmd == 'dep-add' and len(args) >= 2:
            cmd_dep_add(args[0], args[1])
        elif cmd == 'dep-remove' and len(args) >= 2:
            cmd_dep_remove(args[0], args[1])

        # — tags —
        elif cmd == 'tags':
            cmd_tags()
        elif cmd == 'tag-create' and args:
            cmd_tag_create(args[0])
        elif cmd == 'tag-add' and len(args) >= 2:
            cmd_tag_add(args[0], args[1])
        elif cmd == 'tag-remove' and len(args) >= 2:
            cmd_tag_remove(args[0], args[1])
        elif cmd == 'tag-tasks' and args:
            cmd_tag_tasks(args[0])

        # — sections —
        elif cmd == 'sections' and args:
            cmd_sections(args[0])
        elif cmd == 'section-create' and len(args) >= 2:
            cmd_section_create(args[0], args[1])
        elif cmd == 'section-delete' and args:
            cmd_section_delete(args[0])

        # — attachments —
        elif cmd == 'attachments' and args:
            cmd_attachments(args[0])
        elif cmd == 'attach-url' and len(args) >= 2:
            cmd_attach_url(args[0], args[1], args[2] if len(args) > 2 else '')
        elif cmd == 'attach-delete' and args:
            cmd_attach_delete(args[0])

        # — users & teams —
        elif cmd == 'users':
            cmd_users()
        elif cmd == 'user' and args:
            cmd_user(args[0])
        elif cmd == 'teams':
            cmd_teams()

        # — project extras —
        elif cmd == 'project-update' and len(args) >= 2:
            cmd_project_update(args[0], args[1])
        elif cmd == 'project-counts' and args:
            cmd_project_counts(args[0])
        elif cmd == 'project-members' and args:
            cmd_project_members(args[0])

        # — portfolios —
        elif cmd == 'portfolios':
            cmd_portfolios()
        elif cmd == 'portfolio-items' and args:
            cmd_portfolio_items(args[0])
        elif cmd == 'portfolio-add' and len(args) >= 2:
            cmd_portfolio_add(args[0], args[1])
        elif cmd == 'portfolio-remove' and len(args) >= 2:
            cmd_portfolio_remove(args[0], args[1])

        # — goals —
        elif cmd == 'goals':
            cmd_goals()
        elif cmd == 'goal-create' and args:
            cmd_goal_create(args[0], args[1] if len(args) > 1 else '')
        elif cmd == 'goal-stories' and args:
            cmd_goal_stories(args[0])

        # — webhooks —
        elif cmd == 'webhooks':
            cmd_webhooks()
        elif cmd == 'webhook-delete' and args:
            cmd_webhook_delete(args[0])

        elif cmd in ('-h', '--help', 'help'):
            print(USAGE)
        else:
            print(USAGE); die(f"Неизвестная команда или мало аргументов: {cmd}")
    except requests.RequestException as e:
        die(f"Сетевая ошибка: {e}")

if __name__ == '__main__':
    main(sys.argv)
