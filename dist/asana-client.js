import fs from 'node:fs';
import path from 'node:path';
import { getValidToken } from './asana-oauth.js';
import { ASANA_PROJECT_IDS } from './config.js';
import { logger } from './logger.js';
const BASE = 'https://app.asana.com/api/1.0';
const MAX_RETRY = 3;
async function asanaFetchEnvelope(apiPath, options = {}) {
    const token = await getValidToken();
    if (!token)
        throw new Error('Asana не авторизован. Используйте /asana auth');
    const url = apiPath.startsWith('http') ? apiPath : `${BASE}${apiPath}`;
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
        // 5xx backoff: exponential with jitter, respects Retry-After if provided.
        if (res.status >= 500 && res.status < 600 && attempt < MAX_RETRY) {
            const retryAfter = Number(res.headers.get('Retry-After') ?? '0');
            const backoff = retryAfter > 0
                ? Math.min(retryAfter, 60) * 1000
                : Math.min(1000 * 2 ** (attempt - 1), 8000) + Math.random() * 500;
            logger.warn({ attempt, status: res.status, backoff }, 'asana 5xx — retrying');
            await new Promise((r) => setTimeout(r, backoff));
            continue;
        }
        if (!res.ok) {
            const body = await res.text();
            // 410 Gone → webhook retired by Asana; surface a tagged error so caller can deactivate.
            if (res.status === 410) {
                const err = new Error(`Asana 410 Gone: ${body}`);
                err.code = 'ASANA_GONE';
                throw err;
            }
            throw new Error(`Asana API error ${res.status}: ${body}`);
        }
        // Asana returns JSON envelope for all successful responses (including DELETE).
        return (await res.json());
    }
    throw new Error('Asana request failed after retries');
}
async function asanaFetch(path, options = {}) {
    const env = await asanaFetchEnvelope(path, options);
    return env.data;
}
// Iterates through all pages of a list endpoint and returns the concatenated
// `data` array. Use only for endpoints that return an array in `data`.
async function asanaFetchAll(path) {
    const results = [];
    let nextPath = path;
    // Ensure pagination limit — Asana allows up to 100 per page.
    if (nextPath && !/[?&]limit=/.test(nextPath)) {
        nextPath += (nextPath.includes('?') ? '&' : '?') + 'limit=100';
    }
    while (nextPath) {
        const envelope = await asanaFetchEnvelope(nextPath);
        if (Array.isArray(envelope.data))
            results.push(...envelope.data);
        nextPath = envelope.next_page?.uri ?? null;
    }
    return results;
}
// ─── projects ─────────────────────────────────────────────────────────
export async function createProject(params) {
    const workspace = await asanaFetch('/users/me?opt_fields=workspaces.gid')
        .then((u) => u.workspaces?.[0]?.gid);
    if (!workspace)
        throw new Error('Не удалось определить workspace');
    const body = { name: params.name, workspace };
    if (params.notes)
        body.notes = params.notes;
    if (params.color)
        body.color = params.color;
    return asanaFetch('/projects', {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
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
        const tasks = await asanaFetchAll(`/tasks?${params.toString()}`);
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
export async function deleteTask(taskId) {
    await asanaFetch(`/tasks/${taskId}`, { method: 'DELETE' });
}
// ─── subtasks ─────────────────────────────────────────────────────────
export async function listSubtasks(parentTaskGid) {
    return asanaFetchAll(`/tasks/${parentTaskGid}/subtasks?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url`);
}
export async function createSubtask(parentTaskGid, params) {
    const body = { name: params.name };
    if (params.notes)
        body.notes = params.notes;
    if (params.due_on)
        body.due_on = params.due_on;
    if (params.assignee_gid)
        body.assignee = params.assignee_gid;
    return asanaFetch(`/tasks/${parentTaskGid}/subtasks`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
// ─── stories (comments) ───────────────────────────────────────────────
export async function addComment(taskGid, text, opts = {}) {
    const body = opts.html
        ? { html_text: text }
        : { text };
    return asanaFetch(`/tasks/${taskGid}/stories`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function listStories(taskGid) {
    return asanaFetchAll(`/tasks/${taskGid}/stories?opt_fields=gid,text,html_text,created_at,created_by.name,type`);
}
// ─── sections ─────────────────────────────────────────────────────────
export async function listSections(projectGid) {
    return asanaFetchAll(`/projects/${projectGid}/sections?opt_fields=gid,name`);
}
export async function addTaskToSection(sectionGid, taskGid) {
    await asanaFetch(`/sections/${sectionGid}/addTask`, {
        method: 'POST',
        body: JSON.stringify({ data: { task: taskGid } }),
    });
}
// ─── users & workspaces ───────────────────────────────────────────────
export async function getMe() {
    return asanaFetch('/users/me?opt_fields=gid,name,email,workspaces.gid,workspaces.name,workspaces.is_organization');
}
export async function listWorkspaces() {
    return asanaFetchAll('/workspaces?opt_fields=gid,name,is_organization');
}
/** Tasks assigned to the current user in the given workspace. */
export async function listMyTasks(workspaceGid, includeCompleted = false) {
    const workspace = workspaceGid ?? (await getMe()).workspaces?.[0]?.gid;
    if (!workspace)
        throw new Error('listMyTasks: no workspace available');
    const params = new URLSearchParams({
        assignee: 'me',
        workspace,
        opt_fields: 'gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url,projects.name',
    });
    if (!includeCompleted)
        params.set('completed_since', 'now');
    return asanaFetchAll(`/tasks?${params.toString()}`);
}
/** Workspace typeahead — search users, projects, tasks, tags by name. */
export async function searchTypeahead(workspaceGid, query, resourceType = 'user', count = 20) {
    const params = new URLSearchParams({
        resource_type: resourceType,
        query,
        count: String(count),
        opt_fields: 'gid,name,resource_type',
    });
    return asanaFetch(`/workspaces/${workspaceGid}/typeahead?${params.toString()}`);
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
export async function listWebhooksRemote(workspaceGid) {
    return asanaFetchAll(`/webhooks?workspace=${workspaceGid}&opt_fields=gid,resource.gid,resource.name,resource.resource_type,target,active`);
}
export async function deleteWebhookRemote(webhookGid) {
    await asanaFetch(`/webhooks/${webhookGid}`, { method: 'DELETE' });
}
// ─── custom fields ────────────────────────────────────────────────────
/**
 * Set a custom field value on a task.
 *
 * Value format per field type:
 *   - text/number         → string or number (sent as-is)
 *   - enum                → GID of the enum option
 *   - multi_enum          → array of GIDs
 *   - date                → ISO date string "YYYY-MM-DD"
 *   - people              → user GID
 *
 * Caller is responsible for supplying the correct format — see
 * GET /tasks/{gid}?opt_fields=custom_fields to inspect field types.
 */
export async function setCustomField(taskGid, fieldGid, value) {
    return asanaFetch(`/tasks/${taskGid}`, {
        method: 'PUT',
        body: JSON.stringify({
            data: { custom_fields: { [fieldGid]: value } },
        }),
    });
}
// ─── attachments ──────────────────────────────────────────────────────
export async function uploadAttachment(parentTaskGid, filePath, filename) {
    const token = await getValidToken();
    if (!token)
        throw new Error('Asana не авторизован. Используйте /asana auth');
    const buffer = await fs.promises.readFile(filePath);
    const baseName = filename ?? path.basename(filePath);
    const form = new FormData();
    form.append('parent', parentTaskGid);
    form.append('file', new Blob([buffer]), baseName);
    for (let attempt = 1; attempt <= MAX_RETRY; attempt++) {
        const res = await fetch(`${BASE}/attachments`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: form,
        });
        if (res.status === 429) {
            const wait = Math.min(Number(res.headers.get('Retry-After') ?? '5'), 60);
            logger.warn({ attempt, wait }, 'asana attachment rate limit — retrying');
            await new Promise((r) => setTimeout(r, wait * 1000));
            continue;
        }
        if (res.status >= 500 && res.status < 600 && attempt < MAX_RETRY) {
            const backoff = Math.min(1000 * 2 ** (attempt - 1), 8000);
            logger.warn({ attempt, status: res.status }, 'asana attachment 5xx — retrying');
            await new Promise((r) => setTimeout(r, backoff));
            continue;
        }
        if (!res.ok) {
            const body = await res.text();
            throw new Error(`Asana attachment error ${res.status}: ${body}`);
        }
        const env = (await res.json());
        return env.data;
    }
    throw new Error('Asana attachment upload failed after retries');
}
export async function listAttachments(taskGid) {
    return asanaFetchAll(`/tasks/${taskGid}/attachments?opt_fields=gid,name,resource_type,download_url,permanent_url,host,size`);
}
export async function getAttachment(attachmentGid) {
    return asanaFetch(`/attachments/${attachmentGid}?opt_fields=gid,name,resource_type,download_url,permanent_url,host,size,parent.gid,parent.name,parent.resource_type`);
}
export async function deleteAttachment(attachmentGid) {
    await asanaFetch(`/attachments/${attachmentGid}`, { method: 'DELETE' });
}
/**
 * Attach a URL to a task. Unlike uploadAttachment(), this does not upload
 * bytes — Asana will show the link as an "external" attachment.
 */
export async function attachUrl(parentTaskGid, url, name) {
    const token = await getValidToken();
    if (!token)
        throw new Error('Asana не авторизован. Используйте /asana auth');
    const form = new FormData();
    form.append('parent', parentTaskGid);
    form.append('resource_subtype', 'external');
    form.append('url', url);
    if (name)
        form.append('name', name);
    const res = await fetch(`${BASE}/attachments`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
    });
    if (!res.ok) {
        const body = await res.text();
        throw new Error(`Asana attachment error ${res.status}: ${body}`);
    }
    const env = (await res.json());
    return env.data;
}
// ─── custom fields: discovery & definitions ───────────────────────────
/** List custom fields configured on a project (with enum options). */
export async function listProjectCustomFields(projectGid) {
    return asanaFetchAll(`/projects/${projectGid}/custom_field_settings?opt_fields=gid,custom_field.gid,custom_field.name,custom_field.type,custom_field.description,custom_field.enum_options.gid,custom_field.enum_options.name,custom_field.enum_options.enabled,custom_field.enum_options.color,custom_field.precision,custom_field.format`);
}
/** List all custom fields in a workspace (workspace-wide / global). */
export async function listWorkspaceCustomFields(workspaceGid) {
    return asanaFetchAll(`/workspaces/${workspaceGid}/custom_fields?opt_fields=gid,name,type,description,enum_options.gid,enum_options.name,enum_options.enabled,is_global_to_workspace`);
}
export async function getCustomField(fieldGid) {
    return asanaFetch(`/custom_fields/${fieldGid}?opt_fields=gid,name,type,description,enum_options.gid,enum_options.name,enum_options.enabled,precision,format,is_global_to_workspace`);
}
export async function createCustomField(params) {
    const body = {
        workspace: params.workspace_gid,
        name: params.name,
        resource_subtype: params.resource_subtype,
    };
    if (params.description)
        body.description = params.description;
    if (params.precision !== undefined)
        body.precision = params.precision;
    if (params.format)
        body.format = params.format;
    if (params.enum_options)
        body.enum_options = params.enum_options;
    if (params.currency_code)
        body.currency_code = params.currency_code;
    return asanaFetch('/custom_fields', {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function updateCustomField(fieldGid, params) {
    return asanaFetch(`/custom_fields/${fieldGid}`, {
        method: 'PUT',
        body: JSON.stringify({ data: params }),
    });
}
export async function deleteCustomField(fieldGid) {
    await asanaFetch(`/custom_fields/${fieldGid}`, { method: 'DELETE' });
}
export async function addEnumOption(fieldGid, name, opts = {}) {
    const body = { name };
    if (opts.color)
        body.color = opts.color;
    if (opts.enabled !== undefined)
        body.enabled = opts.enabled;
    if (opts.insert_before)
        body.insert_before = opts.insert_before;
    if (opts.insert_after)
        body.insert_after = opts.insert_after;
    return asanaFetch(`/custom_fields/${fieldGid}/enum_options`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function updateEnumOption(enumOptionGid, params) {
    return asanaFetch(`/enum_options/${enumOptionGid}`, {
        method: 'PUT',
        body: JSON.stringify({ data: params }),
    });
}
/** Read a task with custom_fields expanded. */
export async function getTaskWithCustomFields(taskGid) {
    return asanaFetch(`/tasks/${taskGid}?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url,custom_fields.gid,custom_fields.name,custom_fields.type,custom_fields.text_value,custom_fields.number_value,custom_fields.display_value,custom_fields.enum_value.gid,custom_fields.enum_value.name,custom_fields.multi_enum_values.gid,custom_fields.multi_enum_values.name,custom_fields.date_value.date,custom_fields.people_value.gid,custom_fields.people_value.name`);
}
// Attach/detach a custom field setting to a project.
export async function addProjectCustomFieldSetting(projectGid, customFieldGid, opts = {}) {
    const body = { custom_field: customFieldGid };
    if (opts.is_important !== undefined)
        body.is_important = opts.is_important;
    if (opts.insert_before)
        body.insert_before = opts.insert_before;
    if (opts.insert_after)
        body.insert_after = opts.insert_after;
    return asanaFetch(`/projects/${projectGid}/addCustomFieldSetting`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function removeProjectCustomFieldSetting(projectGid, customFieldGid) {
    await asanaFetch(`/projects/${projectGid}/removeCustomFieldSetting`, {
        method: 'POST',
        body: JSON.stringify({ data: { custom_field: customFieldGid } }),
    });
}
/**
 * Full-text task search within a workspace. Requires Asana premium.
 * Enforces its own 60 req/min/org cap — caller should throttle if spamming.
 */
export async function searchTasks(workspaceGid, opts) {
    const params = new URLSearchParams();
    const pushList = (k, v) => {
        if (v && v.length)
            params.set(k, v.join(','));
    };
    if (opts.text)
        params.set('text', opts.text);
    if (opts.completed !== undefined)
        params.set('completed', String(opts.completed));
    pushList('assignee.any', opts.assignee_any);
    pushList('assignee.not', opts.assignee_not);
    pushList('projects.any', opts.projects_any);
    pushList('projects.all', opts.projects_all);
    pushList('projects.not', opts.projects_not);
    pushList('sections.any', opts.sections_any);
    pushList('tags.any', opts.tags_any);
    pushList('tags.all', opts.tags_all);
    pushList('tags.not', opts.tags_not);
    pushList('followers.any', opts.followers_any);
    if (opts.due_on)
        params.set('due_on', opts.due_on);
    if (opts.due_on_before)
        params.set('due_on.before', opts.due_on_before);
    if (opts.due_on_after)
        params.set('due_on.after', opts.due_on_after);
    if (opts.modified_on)
        params.set('modified_on', opts.modified_on);
    if (opts.modified_on_before)
        params.set('modified_on.before', opts.modified_on_before);
    if (opts.modified_on_after)
        params.set('modified_on.after', opts.modified_on_after);
    if (opts.created_on_before)
        params.set('created_on.before', opts.created_on_before);
    if (opts.created_on_after)
        params.set('created_on.after', opts.created_on_after);
    if (opts.is_blocked !== undefined)
        params.set('is_blocked', String(opts.is_blocked));
    if (opts.is_blocking !== undefined)
        params.set('is_blocking', String(opts.is_blocking));
    if (opts.sort_by)
        params.set('sort_by', opts.sort_by);
    if (opts.sort_ascending !== undefined)
        params.set('sort_ascending', String(opts.sort_ascending));
    params.set('limit', String(Math.min(opts.limit ?? 50, 100)));
    params.set('opt_fields', 'gid,name,resource_type,completed,assignee.name,assignee.gid,due_on,permalink_url');
    // Note: /workspaces/{gid}/tasks/search does NOT support pagination (offset)
    return asanaFetch(`/workspaces/${workspaceGid}/tasks/search?${params.toString()}`);
}
/** Lookup a task by its human-readable custom ID (e.g. "AX-42"). */
export async function getTaskByCustomId(workspaceGid, customId) {
    return asanaFetch(`/workspaces/${workspaceGid}/tasks/custom_id/${encodeURIComponent(customId)}?opt_fields=gid,name,notes,due_on,assignee.name,assignee.gid,completed,permalink_url`);
}
// ─── task relationships: followers / parent / dependencies / duplicate ─
export async function addFollowers(taskGid, userGids) {
    return asanaFetch(`/tasks/${taskGid}/addFollowers`, {
        method: 'POST',
        body: JSON.stringify({ data: { followers: userGids } }),
    });
}
export async function removeFollowers(taskGid, userGids) {
    return asanaFetch(`/tasks/${taskGid}/removeFollowers`, {
        method: 'POST',
        body: JSON.stringify({ data: { followers: userGids } }),
    });
}
export async function setParent(taskGid, parentGid, opts = {}) {
    const body = { parent: parentGid };
    if (opts.insert_before)
        body.insert_before = opts.insert_before;
    if (opts.insert_after)
        body.insert_after = opts.insert_after;
    return asanaFetch(`/tasks/${taskGid}/setParent`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function listDependencies(taskGid) {
    return asanaFetchAll(`/tasks/${taskGid}/dependencies?opt_fields=gid,name,completed,due_on,assignee.name,assignee.gid`);
}
export async function listDependents(taskGid) {
    return asanaFetchAll(`/tasks/${taskGid}/dependents?opt_fields=gid,name,completed,due_on,assignee.name,assignee.gid`);
}
export async function addDependencies(taskGid, dependencyGids) {
    await asanaFetch(`/tasks/${taskGid}/addDependencies`, {
        method: 'POST',
        body: JSON.stringify({ data: { dependencies: dependencyGids } }),
    });
}
export async function removeDependencies(taskGid, dependencyGids) {
    await asanaFetch(`/tasks/${taskGid}/removeDependencies`, {
        method: 'POST',
        body: JSON.stringify({ data: { dependencies: dependencyGids } }),
    });
}
export async function addDependents(taskGid, dependentGids) {
    await asanaFetch(`/tasks/${taskGid}/addDependents`, {
        method: 'POST',
        body: JSON.stringify({ data: { dependents: dependentGids } }),
    });
}
export async function removeDependents(taskGid, dependentGids) {
    await asanaFetch(`/tasks/${taskGid}/removeDependents`, {
        method: 'POST',
        body: JSON.stringify({ data: { dependents: dependentGids } }),
    });
}
/** Schedules a task duplication job; returns a job object (not a task). */
export async function duplicateTask(taskGid, params) {
    const body = { name: params.name };
    if (params.include)
        body.include = params.include.join(',');
    return asanaFetch(`/tasks/${taskGid}/duplicate`, { method: 'POST', body: JSON.stringify({ data: body }) });
}
/** Add/remove a task to/from a project. */
export async function addProjectToTask(taskGid, projectGid, opts = {}) {
    const body = { project: projectGid };
    if (opts.section)
        body.section = opts.section;
    if (opts.insert_before)
        body.insert_before = opts.insert_before;
    if (opts.insert_after)
        body.insert_after = opts.insert_after;
    await asanaFetch(`/tasks/${taskGid}/addProject`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function removeProjectFromTask(taskGid, projectGid) {
    await asanaFetch(`/tasks/${taskGid}/removeProject`, {
        method: 'POST',
        body: JSON.stringify({ data: { project: projectGid } }),
    });
}
export async function listTaskProjects(taskGid) {
    return asanaFetchAll(`/tasks/${taskGid}/projects?opt_fields=gid,name,color`);
}
// ─── tags ─────────────────────────────────────────────────────────────
export async function listTags(workspaceGid) {
    return asanaFetchAll(`/workspaces/${workspaceGid}/tags?opt_fields=gid,name,color,notes`);
}
export async function getTag(tagGid) {
    return asanaFetch(`/tags/${tagGid}?opt_fields=gid,name,color,notes`);
}
export async function createTag(workspaceGid, params) {
    const body = { name: params.name };
    if (params.color)
        body.color = params.color;
    if (params.notes)
        body.notes = params.notes;
    return asanaFetch(`/workspaces/${workspaceGid}/tags`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function updateTag(tagGid, params) {
    return asanaFetch(`/tags/${tagGid}`, {
        method: 'PUT',
        body: JSON.stringify({ data: params }),
    });
}
export async function deleteTag(tagGid) {
    await asanaFetch(`/tags/${tagGid}`, { method: 'DELETE' });
}
export async function listTasksForTag(tagGid) {
    return asanaFetchAll(`/tags/${tagGid}/tasks?opt_fields=gid,name,completed,due_on,assignee.name,assignee.gid,permalink_url`);
}
export async function listTaskTags(taskGid) {
    return asanaFetchAll(`/tasks/${taskGid}/tags?opt_fields=gid,name,color`);
}
export async function addTagToTask(taskGid, tagGid) {
    await asanaFetch(`/tasks/${taskGid}/addTag`, {
        method: 'POST',
        body: JSON.stringify({ data: { tag: tagGid } }),
    });
}
export async function removeTagFromTask(taskGid, tagGid) {
    await asanaFetch(`/tasks/${taskGid}/removeTag`, {
        method: 'POST',
        body: JSON.stringify({ data: { tag: tagGid } }),
    });
}
// ─── projects (CRUD + discovery + sections) ───────────────────────────
export async function getProject(projectGid) {
    return asanaFetch(`/projects/${projectGid}?opt_fields=gid,name,notes,archived,color,created_at,modified_at,owner.name,owner.gid`);
}
export async function updateProject(projectGid, params) {
    return asanaFetch(`/projects/${projectGid}`, {
        method: 'PUT',
        body: JSON.stringify({ data: params }),
    });
}
export async function deleteProject(projectGid) {
    await asanaFetch(`/projects/${projectGid}`, { method: 'DELETE' });
}
export async function duplicateProject(projectGid, params) {
    const body = { name: params.name };
    if (params.team)
        body.team = params.team;
    if (params.include)
        body.include = params.include.join(',');
    if (params.schedule_dates)
        body.schedule_dates = params.schedule_dates;
    return asanaFetch(`/projects/${projectGid}/duplicate`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function listWorkspaceProjects(workspaceGid, opts = {}) {
    const params = new URLSearchParams({
        opt_fields: 'gid,name,color,archived,notes',
    });
    if (opts.archived !== undefined)
        params.set('archived', String(opts.archived));
    return asanaFetchAll(`/workspaces/${workspaceGid}/projects?${params.toString()}`);
}
export async function listTeamProjects(teamGid) {
    return asanaFetchAll(`/teams/${teamGid}/projects?opt_fields=gid,name,color,archived`);
}
export async function getProjectTaskCounts(projectGid) {
    return asanaFetch(`/projects/${projectGid}/task_counts?opt_fields=num_tasks,num_incomplete_tasks,num_completed_tasks,num_milestones,num_incomplete_milestones,num_completed_milestones`);
}
export async function createSection(projectGid, params) {
    const body = { name: params.name };
    if (params.insert_before)
        body.insert_before = params.insert_before;
    if (params.insert_after)
        body.insert_after = params.insert_after;
    return asanaFetch(`/projects/${projectGid}/sections`, {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function updateSection(sectionGid, params) {
    return asanaFetch(`/sections/${sectionGid}`, {
        method: 'PUT',
        body: JSON.stringify({ data: params }),
    });
}
export async function deleteSection(sectionGid) {
    await asanaFetch(`/sections/${sectionGid}`, { method: 'DELETE' });
}
export async function listTasksInSection(sectionGid, opts = {}) {
    const params = new URLSearchParams({
        opt_fields: 'gid,name,notes,completed,due_on,assignee.name,assignee.gid,permalink_url',
    });
    if (!opts.include_completed)
        params.set('completed_since', 'now');
    return asanaFetchAll(`/sections/${sectionGid}/tasks?${params.toString()}`);
}
// ─── users ────────────────────────────────────────────────────────────
export async function getUser(userGid) {
    return asanaFetch(`/users/${userGid}?opt_fields=gid,name,email,photo.image_60x60`);
}
export async function listWorkspaceUsers(workspaceGid) {
    return asanaFetchAll(`/workspaces/${workspaceGid}/users?opt_fields=gid,name,email`);
}
export async function listTeamUsers(teamGid) {
    return asanaFetchAll(`/teams/${teamGid}/users?opt_fields=gid,name,email`);
}
export async function getUserFavorites(userGid, resourceType = 'project', workspaceGid) {
    const params = new URLSearchParams({
        resource_type: resourceType,
        opt_fields: 'gid,name,resource_type',
    });
    if (workspaceGid)
        params.set('workspace', workspaceGid);
    return asanaFetchAll(`/users/${userGid}/favorites?${params.toString()}`);
}
// ─── teams ────────────────────────────────────────────────────────────
export async function listWorkspaceTeams(workspaceGid) {
    return asanaFetchAll(`/workspaces/${workspaceGid}/teams?opt_fields=gid,name,description`);
}
export async function getTeam(teamGid) {
    return asanaFetch(`/teams/${teamGid}?opt_fields=gid,name,description`);
}
export async function listUserTeams(userGid, workspaceGid) {
    return asanaFetchAll(`/users/${userGid}/teams?workspace=${workspaceGid}&opt_fields=gid,name,description`);
}
export async function listTeamMemberships(teamGid) {
    return asanaFetchAll(`/teams/${teamGid}/team_memberships?opt_fields=gid,user.name,user.gid,team.name,team.gid,is_guest,is_admin`);
}
export async function listTeamProjectTemplates(teamGid) {
    return asanaFetchAll(`/teams/${teamGid}/project_templates?opt_fields=gid,name,description`);
}
// ─── portfolios ───────────────────────────────────────────────────────
export async function listPortfolios(workspaceGid, ownerGid) {
    return asanaFetchAll(`/portfolios?workspace=${workspaceGid}&owner=${ownerGid}&opt_fields=gid,name,color,owner.name,owner.gid`);
}
export async function getPortfolio(portfolioGid) {
    return asanaFetch(`/portfolios/${portfolioGid}?opt_fields=gid,name,color,owner.name,owner.gid,created_at`);
}
export async function createPortfolio(workspaceGid, params) {
    const body = { name: params.name, workspace: workspaceGid };
    if (params.color)
        body.color = params.color;
    return asanaFetch('/portfolios', {
        method: 'POST',
        body: JSON.stringify({ data: body }),
    });
}
export async function updatePortfolio(portfolioGid, params) {
    return asanaFetch(`/portfolios/${portfolioGid}`, {
        method: 'PUT',
        body: JSON.stringify({ data: params }),
    });
}
export async function deletePortfolio(portfolioGid) {
    await asanaFetch(`/portfolios/${portfolioGid}`, { method: 'DELETE' });
}
export async function listPortfolioItems(portfolioGid) {
    return asanaFetchAll(`/portfolios/${portfolioGid}/items?opt_fields=gid,name,resource_type,color`);
}
export async function addPortfolioItem(portfolioGid, itemGid) {
    await asanaFetch(`/portfolios/${portfolioGid}/addItem`, {
        method: 'POST',
        body: JSON.stringify({ data: { item: itemGid } }),
    });
}
export async function removePortfolioItem(portfolioGid, itemGid) {
    await asanaFetch(`/portfolios/${portfolioGid}/removeItem`, {
        method: 'POST',
        body: JSON.stringify({ data: { item: itemGid } }),
    });
}
// ─── goals ────────────────────────────────────────────────────────────
export async function listGoals(workspaceGid, opts = {}) {
    const params = new URLSearchParams({
        workspace: workspaceGid,
        opt_fields: 'gid,name,status,due_on,owner.name,owner.gid',
    });
    if (opts.team)
        params.set('team', opts.team);
    if (opts.is_workspace_level !== undefined)
        params.set('is_workspace_level', String(opts.is_workspace_level));
    return asanaFetchAll(`/goals?${params.toString()}`);
}
export async function getGoal(goalGid) {
    return asanaFetch(`/goals/${goalGid}?opt_fields=gid,name,status,due_on,owner.name,owner.gid`);
}
export async function createGoal(params) {
    return asanaFetch('/goals', {
        method: 'POST',
        body: JSON.stringify({ data: params }),
    });
}
export async function updateGoal(goalGid, params) {
    return asanaFetch(`/goals/${goalGid}`, {
        method: 'PUT',
        body: JSON.stringify({ data: params }),
    });
}
export async function deleteGoal(goalGid) {
    await asanaFetch(`/goals/${goalGid}`, { method: 'DELETE' });
}
export async function listGoalParents(goalGid) {
    return asanaFetchAll(`/goals/${goalGid}/parentGoals?opt_fields=gid,name,status,due_on`);
}
export async function addGoalStory(goalGid, text) {
    return asanaFetch(`/goals/${goalGid}/stories`, {
        method: 'POST',
        body: JSON.stringify({ data: { text } }),
    });
}
export async function listGoalStories(goalGid) {
    return asanaFetchAll(`/goals/${goalGid}/stories?opt_fields=gid,text,html_text,created_at,created_by.name,type`);
}
// ─── stories: get / edit / delete ─────────────────────────────────────
export async function getStory(storyGid) {
    return asanaFetch(`/stories/${storyGid}?opt_fields=gid,text,html_text,created_at,created_by.name,type`);
}
export async function updateStory(storyGid, params) {
    return asanaFetch(`/stories/${storyGid}`, {
        method: 'PUT',
        body: JSON.stringify({ data: params }),
    });
}
export async function deleteStory(storyGid) {
    await asanaFetch(`/stories/${storyGid}`, { method: 'DELETE' });
}
// ─── batch requests ───────────────────────────────────────────────────
/**
 * Execute up to 10 actions in a single POST /batch call.
 * Each action has: { method, relative_path, data?, options? }.
 * Returns a parallel array of per-action responses with status + body.
 * Per docs: paths must NOT include the /api/1.0 prefix.
 */
export async function batchRequest(actions) {
    if (actions.length === 0)
        return [];
    if (actions.length > 10)
        throw new Error('batchRequest: max 10 actions per call');
    // Strip /api/1.0 prefix if caller accidentally included it
    const normalized = actions.map((a) => ({
        ...a,
        relative_path: a.relative_path.replace(/^\/api\/1\.0/, ''),
    }));
    return asanaFetch('/batch', {
        method: 'POST',
        body: JSON.stringify({ data: { actions: normalized } }),
    });
}
export async function registerWebhookWithFilters(resourceGid, targetUrl, filters) {
    return asanaFetch('/webhooks', {
        method: 'POST',
        body: JSON.stringify({
            data: { resource: resourceGid, target: targetUrl, filters },
        }),
    });
}
export async function getWebhook(webhookGid) {
    return asanaFetch(`/webhooks/${webhookGid}?opt_fields=gid,resource.gid,resource.name,resource.resource_type,target,active,last_success_at,last_failure_at,last_failure_content`);
}
