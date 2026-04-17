import { getValidToken } from './asana-oauth.js';
import { ASANA_PROJECT_IDS } from './config.js';
import { listTasks, listMembers, createTask, updateTask, completeTask, createProject, deleteTask, addComment, createSubtask, searchTypeahead, getMe, setCustomField, uploadAttachment, listStories, listSections, addTaskToSection, 
// newly wired operations
listProjectCustomFields, listWorkspaceCustomFields, getCustomField, getTaskWithCustomFields, searchTasks, getTaskByCustomId, addFollowers, removeFollowers, setParent, listDependencies, listDependents, addDependencies, removeDependencies, addDependents, removeDependents, duplicateTask, addProjectToTask, removeProjectFromTask, listTaskProjects, listTags, createTag, listTasksForTag, listTaskTags, addTagToTask, removeTagFromTask, getProject, updateProject, listWorkspaceProjects, getProjectTaskCounts, createSection, updateSection, deleteSection, listTasksInSection, getUser, listWorkspaceUsers, listWorkspaceTeams, listTeamProjects, listPortfolios, listPortfolioItems, addPortfolioItem, removePortfolioItem, listGoals, createGoal, addGoalStory, listGoalStories, updateStory, deleteStory, listAttachments, deleteAttachment, attachUrl, } from './asana-client.js';
import { logger } from './logger.js';
// ─── context injection ────────────────────────────────────────────────
const PROJECT_CACHE_TTL_MS = 5 * 60 * 1000;
let projectCache = null;
async function getProjectsLine() {
    const now = Date.now();
    if (projectCache && projectCache.expiresAt > now)
        return projectCache.line;
    try {
        const me = await getMe();
        const ws = me.workspaces?.[0]?.gid;
        if (!ws)
            return '';
        const projects = await listWorkspaceProjects(ws, { archived: false });
        const line = projects.length === 0
            ? ''
            : 'ПРОЕКТЫ (используй эти GID напрямую, НЕ вызывай list_workspace_projects):\n' +
                projects.map((p) => `${p.name}(${p.gid})`).join(', ');
        projectCache = { line, expiresAt: now + PROJECT_CACHE_TTL_MS };
        return line;
    }
    catch (err) {
        logger.debug({ err }, 'getProjectsLine failed');
        return projectCache?.line ?? '';
    }
}
export async function buildAsanaContext() {
    try {
        if (!(await getValidToken()))
            return '';
        const [tasks, members, projectsLine] = await Promise.all([
            listTasks(),
            ASANA_PROJECT_IDS[0] ? listMembers(ASANA_PROJECT_IDS[0]).catch(() => []) : Promise.resolve([]),
            getProjectsLine(),
        ]);
        const taskLines = tasks.slice(0, 15).map((t) => {
            const due = t.due_on ? `, срок: ${t.due_on}` : '';
            const assignee = t.assignee
                ? `, исполнитель: ${t.assignee.name} (gid: ${t.assignee.gid})`
                : '';
            return `- [${t.gid}] ${t.name}${assignee}${due}`;
        });
        const memberLines = members.map((m) => `- ${m.name} (gid: ${m.gid})`);
        const parts = [];
        if (projectsLine)
            parts.push(projectsLine);
        if (memberLines.length > 0) {
            parts.push(`Участники проекта:\n${memberLines.join('\n')}`);
        }
        if (taskLines.length > 0) {
            parts.push(`Открытые задачи (${tasks.length} шт.):\n${taskLines.join('\n')}`);
        }
        if (parts.length === 0)
            return '';
        return `\n\n[ASANA CONTEXT:\n${parts.join('\n\n')}\n]\n`;
    }
    catch (err) {
        logger.debug({ err }, 'buildAsanaContext skipped');
        return '';
    }
}
export function parseAsanaCommands(text) {
    const re = /\[ASANA:([a-z_]+):([^\]]*)\]/g;
    const out = [];
    let m;
    while ((m = re.exec(text)) !== null) {
        const params = {};
        // Use ';' as separator so task names with commas parse correctly
        for (const pair of m[2].split(';')) {
            const eq = pair.indexOf('=');
            if (eq === -1)
                continue;
            const k = pair.slice(0, eq).trim();
            const v = pair.slice(eq + 1).trim();
            if (k)
                params[k] = v;
        }
        out.push({ action: m[1], params });
    }
    return out;
}
// ─── action executor ──────────────────────────────────────────────────
export async function executeAsanaCommand(cmd) {
    const { action, params } = cmd;
    try {
        switch (action) {
            case 'create_task': {
                if (!params.name)
                    return 'create_task: укажите name';
                const task = await createTask({
                    name: params.name,
                    notes: params.notes,
                    due_on: params.due_on,
                    project_id: params.project_id,
                    assignee_gid: params.assignee_gid,
                });
                return `Задача создана: "${task.name}" ${task.permalink_url ?? ''}`;
            }
            case 'complete_task': {
                if (!params.task_id)
                    return 'complete_task: укажите task_id';
                await completeTask(params.task_id);
                return `Задача ${params.task_id} выполнена`;
            }
            case 'update_task': {
                if (!params.task_id)
                    return 'update_task: укажите task_id';
                await updateTask(params.task_id, {
                    name: params.name,
                    notes: params.notes,
                    due_on: params.due_on,
                    assignee_gid: params.assignee_gid,
                });
                return `Задача ${params.task_id} обновлена`;
            }
            case 'create_project': {
                if (!params.name)
                    return 'create_project: укажите name';
                const project = await createProject({
                    name: params.name,
                    notes: params.notes,
                    color: params.color,
                });
                return `Проект создан: "${project.name}" (gid: ${project.gid})`;
            }
            case 'delete_task': {
                if (!params.task_id)
                    return 'delete_task: укажите task_id';
                await deleteTask(params.task_id);
                return `Задача ${params.task_id} удалена`;
            }
            case 'add_comment': {
                if (!params.task_id)
                    return 'add_comment: укажите task_id';
                if (!params.text)
                    return 'add_comment: укажите text';
                const story = await addComment(params.task_id, params.text, {
                    html: params.html === 'true',
                });
                return `Комментарий добавлен (gid: ${story.gid})`;
            }
            case 'create_subtask': {
                if (!params.parent_id)
                    return 'create_subtask: укажите parent_id';
                if (!params.name)
                    return 'create_subtask: укажите name';
                const sub = await createSubtask(params.parent_id, {
                    name: params.name,
                    notes: params.notes,
                    due_on: params.due_on,
                    assignee_gid: params.assignee_gid,
                });
                return `Подзадача создана: "${sub.name}" ${sub.permalink_url ?? ''}`;
            }
            case 'find_user': {
                if (!params.query)
                    return 'find_user: укажите query';
                const me = await getMe();
                const workspace = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!workspace)
                    return 'find_user: workspace не определён';
                const results = await searchTypeahead(workspace, params.query, 'user', 10);
                if (results.length === 0)
                    return `Пользователь "${params.query}" не найден`;
                return results.map((u) => `- ${u.name} (gid: ${u.gid})`).join('\n');
            }
            case 'find_task': {
                if (!params.query)
                    return 'find_task: укажите query';
                const me = await getMe();
                const workspace = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!workspace)
                    return 'find_task: workspace не определён';
                const results = await searchTypeahead(workspace, params.query, 'task', 10);
                if (results.length === 0)
                    return `Задача "${params.query}" не найдена`;
                return results.map((t) => `- ${t.name} (gid: ${t.gid})`).join('\n');
            }
            case 'set_custom_field': {
                if (!params.task_id)
                    return 'set_custom_field: укажите task_id';
                if (!params.field_gid)
                    return 'set_custom_field: укажите field_gid';
                if (params.value === undefined)
                    return 'set_custom_field: укажите value';
                const raw = params.value;
                let value;
                if (raw === 'null' || raw === '') {
                    value = null;
                }
                else if (raw.includes(',')) {
                    value = raw.split(',').map((s) => s.trim()).filter(Boolean);
                }
                else if (/^-?\d+(\.\d+)?$/.test(raw)) {
                    value = Number(raw);
                }
                else {
                    value = raw;
                }
                await setCustomField(params.task_id, params.field_gid, value);
                return `Custom field ${params.field_gid} на задаче ${params.task_id} обновлён`;
            }
            case 'upload_attachment': {
                if (!params.task_id)
                    return 'upload_attachment: укажите task_id';
                if (!params.file_path)
                    return 'upload_attachment: укажите file_path';
                const att = await uploadAttachment(params.task_id, params.file_path, params.filename);
                return `Файл загружен: ${att.name} (gid: ${att.gid})`;
            }
            case 'list_stories': {
                if (!params.task_id)
                    return 'list_stories: укажите task_id';
                const stories = await listStories(params.task_id);
                if (stories.length === 0)
                    return 'История пуста';
                return stories.slice(0, 20).map((s) => {
                    const who = s.created_by?.name ?? 'system';
                    const when = s.created_at.slice(0, 10);
                    const text = (s.text ?? '').slice(0, 120);
                    return `- [${when}] ${who}: ${text}`;
                }).join('\n');
            }
            case 'move_task': {
                if (!params.task_id)
                    return 'move_task: укажите task_id';
                if (!params.section_id)
                    return 'move_task: укажите section_id';
                await addTaskToSection(params.section_id, params.task_id);
                return `Задача ${params.task_id} перемещена в секцию ${params.section_id}`;
            }
            case 'list_sections': {
                if (!params.project_id)
                    return 'list_sections: укажите project_id';
                const sections = await listSections(params.project_id);
                if (sections.length === 0)
                    return 'Секций нет';
                return sections.map((s) => `- ${s.name} (gid: ${s.gid})`).join('\n');
            }
            // ─── custom fields discovery ────────────────────────────────────
            case 'list_custom_fields': {
                if (!params.project_id)
                    return 'list_custom_fields: укажите project_id';
                const settings = await listProjectCustomFields(params.project_id);
                if (settings.length === 0)
                    return 'Кастомных полей нет';
                return settings.map((s) => {
                    const f = s.custom_field;
                    const opts = f.enum_options?.slice(0, 5).map((o) => `${o.name}(${o.gid})`).join(', ');
                    const enumPart = opts ? ` [${opts}${(f.enum_options?.length ?? 0) > 5 ? '…' : ''}]` : '';
                    return `- ${f.name} (gid: ${f.gid}, type: ${f.type ?? '?'})${enumPart}`;
                }).join('\n');
            }
            case 'list_workspace_custom_fields': {
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'list_workspace_custom_fields: workspace не определён';
                const fields = await listWorkspaceCustomFields(ws);
                if (fields.length === 0)
                    return 'Глобальных кастомных полей нет';
                return fields.map((f) => `- ${f.name} (gid: ${f.gid}, type: ${f.type ?? '?'})`).join('\n');
            }
            case 'get_custom_field': {
                if (!params.field_gid)
                    return 'get_custom_field: укажите field_gid';
                const f = await getCustomField(params.field_gid);
                const opts = f.enum_options?.map((o) => `${o.name}(${o.gid})`).join(', ') ?? '';
                return `${f.name} (${f.type ?? '?'}) gid=${f.gid}${opts ? `\nOptions: ${opts}` : ''}`;
            }
            case 'get_task_fields': {
                if (!params.task_id)
                    return 'get_task_fields: укажите task_id';
                const t = await getTaskWithCustomFields(params.task_id);
                const lines = (t.custom_fields ?? []).map((cf) => {
                    const v = cf.display_value ?? cf.text_value ?? cf.number_value ??
                        cf.enum_value?.name ??
                        cf.multi_enum_values?.map((e) => e.name).join(',') ??
                        cf.date_value?.date ??
                        cf.people_value?.map((p) => p.name).join(',') ??
                        '—';
                    return `- ${cf.name}: ${v} (gid: ${cf.gid})`;
                });
                return lines.length === 0 ? 'Кастомных полей нет' : lines.join('\n');
            }
            // ─── search ──────────────────────────────────────────────────────
            case 'search_tasks': {
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'search_tasks: workspace не определён';
                const results = await searchTasks(ws, {
                    text: params.text,
                    completed: params.completed === 'true' ? true :
                        params.completed === 'false' ? false : undefined,
                    projects_any: params.project_ids ? params.project_ids.split(',') : undefined,
                    assignee_any: params.assignee_gids ? params.assignee_gids.split(',') : undefined,
                    tags_any: params.tag_ids ? params.tag_ids.split(',') : undefined,
                    due_on_before: params.due_before,
                    due_on_after: params.due_after,
                    sort_by: params.sort_by,
                    sort_ascending: params.sort_ascending === 'true',
                    limit: params.limit ? Number(params.limit) : 20,
                });
                if (results.length === 0)
                    return 'Ничего не найдено';
                return results.slice(0, 25).map((t) => {
                    const a = t.assignee ? ` (${t.assignee.name})` : '';
                    const due = t.due_on ? `, до ${t.due_on}` : '';
                    return `- ${t.name}${a}${due} [gid: ${t.gid}]`;
                }).join('\n');
            }
            case 'find_by_custom_id': {
                if (!params.custom_id)
                    return 'find_by_custom_id: укажите custom_id';
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'find_by_custom_id: workspace не определён';
                const t = await getTaskByCustomId(ws, params.custom_id);
                return `${t.name} (gid: ${t.gid})\n${t.permalink_url ?? ''}`;
            }
            // ─── followers / dependencies / parent / duplicate ──────────────
            case 'add_followers': {
                if (!params.task_id)
                    return 'add_followers: укажите task_id';
                if (!params.user_ids)
                    return 'add_followers: укажите user_ids (через запятую)';
                const gids = params.user_ids.split(',').map((s) => s.trim()).filter(Boolean);
                await addFollowers(params.task_id, gids);
                return `Добавлено подписчиков: ${gids.length} к задаче ${params.task_id}`;
            }
            case 'remove_followers': {
                if (!params.task_id)
                    return 'remove_followers: укажите task_id';
                if (!params.user_ids)
                    return 'remove_followers: укажите user_ids';
                const gids = params.user_ids.split(',').map((s) => s.trim()).filter(Boolean);
                await removeFollowers(params.task_id, gids);
                return `Удалено подписчиков: ${gids.length} с задачи ${params.task_id}`;
            }
            case 'set_parent': {
                if (!params.task_id)
                    return 'set_parent: укажите task_id';
                await setParent(params.task_id, params.parent_id || null);
                return params.parent_id
                    ? `Задача ${params.task_id} теперь подзадача ${params.parent_id}`
                    : `Задача ${params.task_id} отсоединена от родителя`;
            }
            case 'list_dependencies': {
                if (!params.task_id)
                    return 'list_dependencies: укажите task_id';
                const deps = await listDependencies(params.task_id);
                if (deps.length === 0)
                    return 'Зависимостей нет';
                return deps.map((t) => `- ${t.name} (gid: ${t.gid})${t.completed ? ' ✓' : ''}`).join('\n');
            }
            case 'list_dependents': {
                if (!params.task_id)
                    return 'list_dependents: укажите task_id';
                const deps = await listDependents(params.task_id);
                if (deps.length === 0)
                    return 'Зависимых задач нет';
                return deps.map((t) => `- ${t.name} (gid: ${t.gid})${t.completed ? ' ✓' : ''}`).join('\n');
            }
            case 'add_dependencies': {
                if (!params.task_id)
                    return 'add_dependencies: укажите task_id';
                if (!params.dependency_ids)
                    return 'add_dependencies: укажите dependency_ids';
                const gids = params.dependency_ids.split(',').map((s) => s.trim()).filter(Boolean);
                await addDependencies(params.task_id, gids);
                return `Добавлено зависимостей: ${gids.length}`;
            }
            case 'remove_dependencies': {
                if (!params.task_id)
                    return 'remove_dependencies: укажите task_id';
                if (!params.dependency_ids)
                    return 'remove_dependencies: укажите dependency_ids';
                const gids = params.dependency_ids.split(',').map((s) => s.trim()).filter(Boolean);
                await removeDependencies(params.task_id, gids);
                return `Удалено зависимостей: ${gids.length}`;
            }
            case 'add_dependents': {
                if (!params.task_id)
                    return 'add_dependents: укажите task_id';
                if (!params.dependent_ids)
                    return 'add_dependents: укажите dependent_ids';
                const gids = params.dependent_ids.split(',').map((s) => s.trim()).filter(Boolean);
                await addDependents(params.task_id, gids);
                return `Добавлено зависимых: ${gids.length}`;
            }
            case 'remove_dependents': {
                if (!params.task_id)
                    return 'remove_dependents: укажите task_id';
                if (!params.dependent_ids)
                    return 'remove_dependents: укажите dependent_ids';
                const gids = params.dependent_ids.split(',').map((s) => s.trim()).filter(Boolean);
                await removeDependents(params.task_id, gids);
                return `Удалено зависимых: ${gids.length}`;
            }
            case 'duplicate_task': {
                if (!params.task_id)
                    return 'duplicate_task: укажите task_id';
                if (!params.name)
                    return 'duplicate_task: укажите name';
                const include = params.include
                    ? params.include.split(',').map((s) => s.trim()).filter(Boolean)
                    : undefined;
                const job = await duplicateTask(params.task_id, { name: params.name, include });
                return `Задача клонируется (job gid: ${job.gid}, статус: ${job.status ?? 'в очереди'})`;
            }
            // ─── task-project links ─────────────────────────────────────────
            case 'add_project_to_task': {
                if (!params.task_id)
                    return 'add_project_to_task: укажите task_id';
                if (!params.project_id)
                    return 'add_project_to_task: укажите project_id';
                await addProjectToTask(params.task_id, params.project_id, { section: params.section_id });
                return `Задача ${params.task_id} добавлена в проект ${params.project_id}`;
            }
            case 'remove_project_from_task': {
                if (!params.task_id)
                    return 'remove_project_from_task: укажите task_id';
                if (!params.project_id)
                    return 'remove_project_from_task: укажите project_id';
                await removeProjectFromTask(params.task_id, params.project_id);
                return `Задача ${params.task_id} удалена из проекта ${params.project_id}`;
            }
            case 'list_task_projects': {
                if (!params.task_id)
                    return 'list_task_projects: укажите task_id';
                const projects = await listTaskProjects(params.task_id);
                if (projects.length === 0)
                    return 'Задача не в проектах';
                return projects.map((p) => `- ${p.name} (gid: ${p.gid})`).join('\n');
            }
            // ─── tags ───────────────────────────────────────────────────────
            case 'list_tags': {
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'list_tags: workspace не определён';
                const tags = await listTags(ws);
                if (tags.length === 0)
                    return 'Тегов нет';
                return tags.map((t) => `- ${t.name} (gid: ${t.gid})`).join('\n');
            }
            case 'create_tag': {
                if (!params.name)
                    return 'create_tag: укажите name';
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'create_tag: workspace не определён';
                const tag = await createTag(ws, { name: params.name, color: params.color });
                return `Тег создан: ${tag.name} (gid: ${tag.gid})`;
            }
            case 'list_tag_tasks': {
                if (!params.tag_id)
                    return 'list_tag_tasks: укажите tag_id';
                const tasks = await listTasksForTag(params.tag_id);
                if (tasks.length === 0)
                    return 'Задач с этим тегом нет';
                return tasks.slice(0, 20).map((t) => `- ${t.name} (gid: ${t.gid})`).join('\n');
            }
            case 'list_task_tags': {
                if (!params.task_id)
                    return 'list_task_tags: укажите task_id';
                const tags = await listTaskTags(params.task_id);
                if (tags.length === 0)
                    return 'Тегов нет';
                return tags.map((t) => `- ${t.name} (gid: ${t.gid})`).join('\n');
            }
            case 'add_tag': {
                if (!params.task_id)
                    return 'add_tag: укажите task_id';
                if (!params.tag_id)
                    return 'add_tag: укажите tag_id';
                await addTagToTask(params.task_id, params.tag_id);
                return `Тег ${params.tag_id} добавлен к ${params.task_id}`;
            }
            case 'remove_tag': {
                if (!params.task_id)
                    return 'remove_tag: укажите task_id';
                if (!params.tag_id)
                    return 'remove_tag: укажите tag_id';
                await removeTagFromTask(params.task_id, params.tag_id);
                return `Тег ${params.tag_id} удалён с ${params.task_id}`;
            }
            // ─── projects & sections CRUD ───────────────────────────────────
            case 'get_project': {
                if (!params.project_id)
                    return 'get_project: укажите project_id';
                const p = await getProject(params.project_id);
                return `${p.name} (gid: ${p.gid})\n${p.notes ?? ''}${p.archived ? '\n[архивный]' : ''}`;
            }
            case 'update_project': {
                if (!params.project_id)
                    return 'update_project: укажите project_id';
                await updateProject(params.project_id, {
                    name: params.name, notes: params.notes, color: params.color,
                    archived: params.archived === 'true' ? true : params.archived === 'false' ? false : undefined,
                });
                return `Проект ${params.project_id} обновлён`;
            }
            case 'list_workspace_projects': {
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'list_workspace_projects: workspace не определён';
                const projects = await listWorkspaceProjects(ws, {
                    archived: params.archived === 'true' ? true : params.archived === 'false' ? false : undefined,
                });
                if (projects.length === 0)
                    return 'Проектов нет';
                return projects.slice(0, 50).map((p) => `- ${p.name} (gid: ${p.gid})`).join('\n');
            }
            case 'project_task_counts': {
                if (!params.project_id)
                    return 'project_task_counts: укажите project_id';
                const c = await getProjectTaskCounts(params.project_id);
                return `Задач: ${c.num_tasks ?? 0}, открытых: ${c.num_incomplete_tasks ?? 0}, закрытых: ${c.num_completed_tasks ?? 0}, вех: ${c.num_milestones ?? 0}`;
            }
            case 'create_section': {
                if (!params.project_id)
                    return 'create_section: укажите project_id';
                if (!params.name)
                    return 'create_section: укажите name';
                const s = await createSection(params.project_id, { name: params.name });
                return `Секция создана: ${s.name} (gid: ${s.gid})`;
            }
            case 'update_section': {
                if (!params.section_id)
                    return 'update_section: укажите section_id';
                if (!params.name)
                    return 'update_section: укажите name';
                await updateSection(params.section_id, { name: params.name });
                return `Секция ${params.section_id} переименована`;
            }
            case 'delete_section': {
                if (!params.section_id)
                    return 'delete_section: укажите section_id';
                await deleteSection(params.section_id);
                return `Секция ${params.section_id} удалена`;
            }
            case 'section_tasks': {
                if (!params.section_id)
                    return 'section_tasks: укажите section_id';
                const tasks = await listTasksInSection(params.section_id, {
                    include_completed: params.include_completed === 'true',
                });
                if (tasks.length === 0)
                    return 'В секции задач нет';
                return tasks.slice(0, 25).map((t) => `- ${t.name} (gid: ${t.gid})`).join('\n');
            }
            // ─── users ──────────────────────────────────────────────────────
            case 'get_user': {
                if (!params.user_id)
                    return 'get_user: укажите user_id';
                const u = await getUser(params.user_id);
                return `${u.name} (gid: ${u.gid})${u.email ? ' ' + u.email : ''}`;
            }
            case 'list_workspace_users': {
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'list_workspace_users: workspace не определён';
                const users = await listWorkspaceUsers(ws);
                return users.slice(0, 50).map((u) => `- ${u.name} (gid: ${u.gid})`).join('\n');
            }
            // ─── teams ──────────────────────────────────────────────────────
            case 'list_teams': {
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'list_teams: workspace не определён';
                const teams = await listWorkspaceTeams(ws);
                if (teams.length === 0)
                    return 'Команд нет';
                return teams.map((t) => `- ${t.name} (gid: ${t.gid})`).join('\n');
            }
            case 'list_team_projects': {
                if (!params.team_id)
                    return 'list_team_projects: укажите team_id';
                const projects = await listTeamProjects(params.team_id);
                if (projects.length === 0)
                    return 'Проектов у команды нет';
                return projects.map((p) => `- ${p.name} (gid: ${p.gid})`).join('\n');
            }
            // ─── portfolios ─────────────────────────────────────────────────
            case 'list_portfolios': {
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'list_portfolios: workspace не определён';
                const ownerGid = params.owner_gid ?? me.gid;
                const ports = await listPortfolios(ws, ownerGid);
                if (ports.length === 0)
                    return 'Портфолио нет';
                return ports.map((p) => `- ${p.name} (gid: ${p.gid})`).join('\n');
            }
            case 'list_portfolio_items': {
                if (!params.portfolio_id)
                    return 'list_portfolio_items: укажите portfolio_id';
                const items = await listPortfolioItems(params.portfolio_id);
                return items.map((i) => `- ${i.name} (gid: ${i.gid})`).join('\n') || 'Пусто';
            }
            case 'add_portfolio_item': {
                if (!params.portfolio_id)
                    return 'add_portfolio_item: укажите portfolio_id';
                if (!params.item_id)
                    return 'add_portfolio_item: укажите item_id';
                await addPortfolioItem(params.portfolio_id, params.item_id);
                return `Элемент ${params.item_id} добавлен в портфолио`;
            }
            case 'remove_portfolio_item': {
                if (!params.portfolio_id)
                    return 'remove_portfolio_item: укажите portfolio_id';
                if (!params.item_id)
                    return 'remove_portfolio_item: укажите item_id';
                await removePortfolioItem(params.portfolio_id, params.item_id);
                return `Элемент ${params.item_id} удалён из портфолио`;
            }
            // ─── goals ──────────────────────────────────────────────────────
            case 'list_goals': {
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'list_goals: workspace не определён';
                const goals = await listGoals(ws, {
                    team: params.team_id,
                    is_workspace_level: params.is_workspace_level === 'true',
                });
                if (goals.length === 0)
                    return 'Целей нет';
                return goals.map((g) => `- ${g.name} (${g.status ?? 'no-status'}) gid=${g.gid}`).join('\n');
            }
            case 'create_goal': {
                if (!params.name)
                    return 'create_goal: укажите name';
                const me = await getMe();
                const ws = params.workspace_gid ?? me.workspaces?.[0]?.gid;
                if (!ws)
                    return 'create_goal: workspace не определён';
                const g = await createGoal({
                    workspace: ws,
                    name: params.name,
                    team: params.team_id,
                    due_on: params.due_on,
                    start_on: params.start_on,
                    owner: params.owner_gid,
                    notes: params.notes,
                    is_workspace_level: params.is_workspace_level === 'true',
                });
                return `Цель создана: ${g.name} (gid: ${g.gid})`;
            }
            case 'goal_stories': {
                if (!params.goal_id)
                    return 'goal_stories: укажите goal_id';
                const stories = await listGoalStories(params.goal_id);
                if (stories.length === 0)
                    return 'История пуста';
                return stories.slice(0, 15).map((s) => `[${s.created_at.slice(0, 10)}] ${s.created_by?.name ?? 'system'}: ${(s.text ?? '').slice(0, 100)}`).join('\n');
            }
            case 'add_goal_story': {
                if (!params.goal_id)
                    return 'add_goal_story: укажите goal_id';
                if (!params.text)
                    return 'add_goal_story: укажите text';
                await addGoalStory(params.goal_id, params.text);
                return `Комментарий к цели ${params.goal_id} добавлен`;
            }
            // ─── story edit ─────────────────────────────────────────────────
            case 'edit_comment': {
                if (!params.story_id)
                    return 'edit_comment: укажите story_id';
                if (!params.text && !params.html)
                    return 'edit_comment: укажите text или html';
                await updateStory(params.story_id, params.html
                    ? { html_text: params.html }
                    : { text: params.text });
                return `Комментарий ${params.story_id} обновлён`;
            }
            case 'delete_comment': {
                if (!params.story_id)
                    return 'delete_comment: укажите story_id';
                await deleteStory(params.story_id);
                return `Комментарий ${params.story_id} удалён`;
            }
            // ─── attachments ────────────────────────────────────────────────
            case 'list_attachments': {
                if (!params.task_id)
                    return 'list_attachments: укажите task_id';
                const atts = await listAttachments(params.task_id);
                if (atts.length === 0)
                    return 'Вложений нет';
                return atts.map((a) => `- ${a.name} (gid: ${a.gid}, ${a.host ?? a.resource_type})`).join('\n');
            }
            case 'delete_attachment': {
                if (!params.attachment_id)
                    return 'delete_attachment: укажите attachment_id';
                await deleteAttachment(params.attachment_id);
                return `Вложение ${params.attachment_id} удалено`;
            }
            case 'attach_url': {
                if (!params.task_id)
                    return 'attach_url: укажите task_id';
                if (!params.url)
                    return 'attach_url: укажите url';
                const att = await attachUrl(params.task_id, params.url, params.name);
                return `Ссылка прикреплена: ${att.name} (gid: ${att.gid})`;
            }
            default:
                return `Неизвестное действие: ${action}`;
        }
    }
    catch (err) {
        logger.error({ err, action }, 'executeAsanaCommand failed');
        return `Ошибка Asana (${action}): ${err.message}`;
    }
}
