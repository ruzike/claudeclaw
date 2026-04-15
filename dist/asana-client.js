import { getValidToken } from './asana-oauth.js';
import { ASANA_PROJECT_IDS } from './config.js';
import { logger } from './logger.js';
const BASE = 'https://app.asana.com/api/1.0';
const MAX_RETRY = 3;
// ─── base fetch ───────────────────────────────────────────────────────
async function asanaFetch(path, options = {}) {
    const token = await getValidToken();
    if (!token)
        throw new Error('Asana не авторизован. Используйте /asana auth');
    const url = path.startsWith('http') ? path : `${BASE}${path}`;
    for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
        const res = await fetch(url, {
            ...options,
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
                Accept: 'application/json',
                ...(options.headers ?? {}),
            },
        });
        if (res.status === 429) {
            const wait = Math.min(Number(res.headers.get('Retry-After') ?? '5'), 60);
            logger.warn({ attempt, wait }, 'asana rate limit — retrying');
            await new Promise((r) => setTimeout(r, wait * 1000));
            continue;
        }
        if (!res.ok) {
            const body = await res.text();
            throw new Error(`Asana API error ${res.status}: ${body}`);
        }
        const json = (await res.json());
        return json.data;
    }
    throw new Error('Asana request failed after retries');
}
// ─── projects ─────────────────────────────────────────────────────────
export async function listProjects() {
    const results = [];
    for (const gid of ASANA_PROJECT_IDS) {
        try {
            const p = await asanaFetch(`/projects/${gid}?opt_fields=gid,name`);
            results.push(p);
        }
        catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes('не авторизован'))
                throw err;
            logger.warn({ gid, err }, 'failed to fetch project');
        }
    }
    return results;
}
// ─── tasks ────────────────────────────────────────────────────────────
export async function listTasks(opts = {}) {
    const pids = opts.project_id ? [opts.project_id] : ASANA_PROJECT_IDS;
    const all = [];
    for (const pid of pids) {
        const params = new URLSearchParams({
            project: pid,
            opt_fields: 'gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url',
        });
        if (!opts.include_completed)
            params.set('completed_since', 'now');
        if (opts.assignee)
            params.set('assignee', opts.assignee);
        const tasks = await asanaFetch(`/tasks?${params.toString()}`);
        all.push(...tasks);
    }
    return all;
}
export async function getTask(taskId) {
    return asanaFetch(`/tasks/${taskId}?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url`);
}
export async function createTask(params) {
    const projectId = params.project_id ?? ASANA_PROJECT_IDS[0];
    if (!projectId) {
        throw new Error('createTask: no project_id supplied and ASANA_PROJECT_IDS is not configured');
    }
    const body = { name: params.name };
    if (params.notes)
        body.notes = params.notes;
    if (params.due_on)
        body.due_on = params.due_on;
    if (params.assignee_gid)
        body.assignee = params.assignee_gid;
    body.projects = [projectId];
    return asanaFetch('/tasks', {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function updateTask(taskId, params) {
    const body = {};
    if (params.name !== undefined)
        body.name = params.name;
    if (params.notes !== undefined)
        body.notes = params.notes;
    if (params.due_on !== undefined)
        body.due_on = params.due_on;
    if (params.assignee_gid !== undefined)
        body.assignee = params.assignee_gid;
    return asanaFetch(`/tasks/${taskId}`, {
        method: 'PUT',
        body: JSON.stringify({ data: body }),
    });
}
export async function completeTask(taskId) {
    return asanaFetch(`/tasks/${taskId}`, {
        method: 'PUT',
        body: JSON.stringify({ data: { completed: true } }),
    });
}
// ─── members ──────────────────────────────────────────────────────────
export async function listMembers(projectId) {
    return asanaFetch(`/projects/${projectId}/members?opt_fields=gid,name`);
}
// ─── webhooks ─────────────────────────────────────────────────────────
export async function registerWebhook(resourceGid, targetUrl) {
    return asanaFetch('/webhooks', {
        method: 'POST',
        body: JSON.stringify({
            data: {
                resource: resourceGid,
                target: targetUrl,
                filters: [
                    { resource_type: 'task', action: 'added' },
                    { resource_type: 'task', action: 'changed' },
                    { resource_type: 'task', action: 'removed' },
                ],
            },
        }),
    });
}
