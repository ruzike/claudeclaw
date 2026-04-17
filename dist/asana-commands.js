import { ASANA_CLIENT_ID, ASANA_WEBHOOK_TARGET, ASANA_PROJECT_IDS, ALLOWED_CHAT_ID } from './config.js';
import { getAsanaToken, listAsanaWebhooks, saveAsanaWebhook, updateWebhookId, deactivateAsanaWebhook, } from './db.js';
import { buildAuthUrl, generateState, getValidToken } from './asana-oauth.js';
import { listProjects, listTasks, createTask, createProject, registerWebhook, getMe, listWorkspaces, listMyTasks, deleteTask, addComment, listSubtasks, listWebhooksRemote, deleteWebhookRemote, completeTask, listStories, listSections, addTaskToSection, searchTypeahead, setCustomField, uploadAttachment, listProjectCustomFields, searchTasks, addFollowers, removeFollowers, listTags, createTag, addTagToTask, removeTagFromTask, listWorkspaceProjects, getProjectTaskCounts, createSection, duplicateTask, addDependencies, listDependencies, listPortfolios, listGoals, listAttachments, listWorkspaceTeams, getTaskByCustomId, attachUrl, } from './asana-client.js';
import { logger } from './logger.js';
async function handleAuth(ctx) {
    if (!ASANA_CLIENT_ID) {
        await ctx.reply('ASANA_CLIENT_ID не настроен. Добавьте в .env и перезапустите.');
        return;
    }
    const url = buildAuthUrl(generateState());
    await ctx.reply(`Откройте ссылку для авторизации Asana:\n\n${url}`);
}
async function handleStatus(ctx) {
    const row = getAsanaToken();
    const webhooks = listAsanaWebhooks();
    if (!row) {
        await ctx.reply('Asana не авторизована. Используйте /asana auth');
        return;
    }
    const valid = await getValidToken();
    const lines = [
        `Токен: ${valid ? 'активен' : 'недействителен'}`,
        `Пользователь: ${row.user_gid}`,
        `Проектов: ${ASANA_PROJECT_IDS.length}`,
        `Вебхуки: ${webhooks.length > 0 ? `${webhooks.length} активных` : 'не зарегистрированы'}`,
    ];
    await ctx.reply(`<b>Статус Asana</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleProjects(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const projects = await listProjects();
    if (projects.length === 0) {
        await ctx.reply('Проекты не найдены. Проверьте ASANA_PROJECT_IDS.');
        return;
    }
    const lines = projects.map((p) => `${p.name} (${p.gid})`);
    await ctx.reply(`<b>Проекты Asana:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleTasks(ctx, projectName) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    await ctx.replyWithChatAction('typing');
    let projectId;
    if (projectName) {
        const all = await listProjects();
        projectId = all.find((p) => p.name.toLowerCase().includes(projectName.toLowerCase()))?.gid;
    }
    const tasks = await listTasks({ project_id: projectId });
    if (tasks.length === 0) {
        await ctx.reply('Нет открытых задач.');
        return;
    }
    const lines = tasks.slice(0, 20).map((t) => {
        const due = t.due_on ? `, ${t.due_on}` : '';
        const assignee = t.assignee ? ` — ${t.assignee.name}` : '';
        return `${t.name}${assignee}${due}`;
    });
    const suffix = tasks.length > 20 ? ` (показано 20 из ${tasks.length})` : '';
    await ctx.reply(`<b>Задачи${suffix}:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleCreate(ctx, name) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!name.trim()) {
        await ctx.reply('Укажите название: /asana create <название>');
        return;
    }
    await ctx.replyWithChatAction('typing');
    const task = await createTask({ name: name.trim() });
    await ctx.reply(`Задача создана: ${task.name}\n${task.permalink_url ?? ''}`);
}
async function handleCreateProject(ctx, name) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!name.trim()) {
        await ctx.reply('Укажите название: /asana project create <название>');
        return;
    }
    await ctx.replyWithChatAction('typing');
    const project = await createProject({ name: name.trim() });
    await ctx.reply(`Проект создан: ${project.name} (gid: ${project.gid})`);
}
async function handleMe(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const me = await getMe();
    const wsLines = (me.workspaces ?? []).map((w) => `- ${w.name} (${w.gid})`).join('\n');
    await ctx.reply(`<b>Я в Asana</b>\n\n${me.name}\n${me.email ?? ''}\ngid: ${me.gid}\n\n<b>Workspaces:</b>\n${wsLines || '—'}`, { parse_mode: 'HTML' });
}
async function handleWorkspaces(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const list = await listWorkspaces();
    if (list.length === 0) {
        await ctx.reply('Workspaces не найдены.');
        return;
    }
    const lines = list.map((w) => `${w.name} (${w.gid})${w.is_organization ? ' — org' : ''}`);
    await ctx.reply(`<b>Workspaces:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleMine(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    await ctx.replyWithChatAction('typing');
    const tasks = await listMyTasks();
    if (tasks.length === 0) {
        await ctx.reply('Нет открытых задач, назначенных вам.');
        return;
    }
    const lines = tasks.slice(0, 30).map((t) => {
        const due = t.due_on ? `, ${t.due_on}` : '';
        return `${t.name}${due}`;
    });
    const suffix = tasks.length > 30 ? ` (показано 30 из ${tasks.length})` : '';
    await ctx.reply(`<b>Мои задачи${suffix}:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleDelete(ctx, taskGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!taskGid.trim()) {
        await ctx.reply('Использование: /asana delete <task_gid>');
        return;
    }
    await deleteTask(taskGid.trim());
    await ctx.reply(`Задача ${taskGid.trim()} удалена.`);
}
async function handleComment(ctx, rest) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const [taskGid, ...textParts] = rest.split(/\s+/);
    const text = textParts.join(' ').trim();
    if (!taskGid || !text) {
        await ctx.reply('Использование: /asana comment <task_gid> <текст>');
        return;
    }
    const story = await addComment(taskGid, text);
    await ctx.reply(`Комментарий добавлен (gid: ${story.gid}).`);
}
async function handleSubtasks(ctx, taskGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!taskGid.trim()) {
        await ctx.reply('Использование: /asana subtasks <task_gid>');
        return;
    }
    const subs = await listSubtasks(taskGid.trim());
    if (subs.length === 0) {
        await ctx.reply('Подзадач нет.');
        return;
    }
    const lines = subs.map((t) => {
        const due = t.due_on ? `, ${t.due_on}` : '';
        const assignee = t.assignee ? ` — ${t.assignee.name}` : '';
        return `${t.name}${assignee}${due}`;
    });
    await ctx.reply(`<b>Подзадачи:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleComplete(ctx, taskGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!taskGid.trim()) {
        await ctx.reply('Использование: /asana complete <task_gid>');
        return;
    }
    await completeTask(taskGid.trim());
    await ctx.reply(`Задача ${taskGid.trim()} отмечена выполненной.`);
}
async function handleStories(ctx, taskGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!taskGid.trim()) {
        await ctx.reply('Использование: /asana stories <task_gid>');
        return;
    }
    const stories = await listStories(taskGid.trim());
    if (stories.length === 0) {
        await ctx.reply('История пуста.');
        return;
    }
    const lines = stories.slice(0, 20).map((s) => {
        const who = s.created_by?.name ?? 'system';
        const when = s.created_at.slice(0, 10);
        const text = (s.text ?? '').slice(0, 160);
        return `[${when}] ${who}: ${text}`;
    });
    const suffix = stories.length > 20 ? ` (показано 20 из ${stories.length})` : '';
    await ctx.reply(`<b>История${suffix}:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleSections(ctx, projectGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!projectGid.trim()) {
        await ctx.reply('Использование: /asana sections <project_gid>');
        return;
    }
    const sections = await listSections(projectGid.trim());
    if (sections.length === 0) {
        await ctx.reply('Секций нет.');
        return;
    }
    const lines = sections.map((s) => `${s.name} (${s.gid})`);
    await ctx.reply(`<b>Секции:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleMove(ctx, rest) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const [taskGid, sectionGid] = rest.split(/\s+/).filter(Boolean);
    if (!taskGid || !sectionGid) {
        await ctx.reply('Использование: /asana move <task_gid> <section_gid>');
        return;
    }
    await addTaskToSection(sectionGid, taskGid);
    await ctx.reply(`Задача ${taskGid} перемещена в секцию ${sectionGid}.`);
}
async function handleFind(ctx, query) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!query.trim()) {
        await ctx.reply('Использование: /asana find <имя пользователя>');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Не удалось определить workspace');
        return;
    }
    const results = await searchTypeahead(ws, query.trim(), 'user', 10);
    if (results.length === 0) {
        await ctx.reply(`Пользователь "${query}" не найден.`);
        return;
    }
    const lines = results.map((u) => `${u.name} (${u.gid})`);
    await ctx.reply(`<b>Найдено:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleSearch(ctx, query) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!query.trim()) {
        await ctx.reply('Использование: /asana search <текст>');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Не удалось определить workspace');
        return;
    }
    const results = await searchTypeahead(ws, query.trim(), 'task', 15);
    if (results.length === 0) {
        await ctx.reply(`Задача "${query}" не найдена.`);
        return;
    }
    const lines = results.map((t) => `${t.name} (${t.gid})`);
    await ctx.reply(`<b>Найдено задач:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleSetField(ctx, rest) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const [taskGid, fieldGid, ...valueParts] = rest.split(/\s+/).filter(Boolean);
    const raw = valueParts.join(' ');
    if (!taskGid || !fieldGid || raw === '') {
        await ctx.reply('Использование: /asana setfield <task_gid> <field_gid> <значение>');
        return;
    }
    let value;
    if (raw === 'null') {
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
    await setCustomField(taskGid, fieldGid, value);
    await ctx.reply(`Custom field ${fieldGid} обновлён на задаче ${taskGid}.`);
}
async function handleFields(ctx, projectGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!projectGid.trim()) {
        await ctx.reply('Использование: /asana fields <project_gid>');
        return;
    }
    const settings = await listProjectCustomFields(projectGid.trim());
    if (settings.length === 0) {
        await ctx.reply('Кастомных полей нет.');
        return;
    }
    const lines = settings.slice(0, 30).map((s) => {
        const f = s.custom_field;
        const opts = f.enum_options?.slice(0, 4).map((o) => `${o.name}(${o.gid})`).join(', ');
        const enumPart = opts ? `\n   ↳ ${opts}` : '';
        return `${f.name} (${f.type ?? '?'}) gid=${f.gid}${enumPart}`;
    });
    await ctx.reply(`<b>Custom fields:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleDeepSearch(ctx, query) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!query.trim()) {
        await ctx.reply('Использование: /asana ftsearch <текст>');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Workspace не определён');
        return;
    }
    try {
        const results = await searchTasks(ws, { text: query.trim(), limit: 25 });
        if (results.length === 0) {
            await ctx.reply(`Ничего не найдено: "${query}"`);
            return;
        }
        const lines = results.map((t) => {
            const a = t.assignee ? ` — ${t.assignee.name}` : '';
            const due = t.due_on ? `, ${t.due_on}` : '';
            return `${t.name}${a}${due}`;
        });
        await ctx.reply(`<b>Найдено (full-text, ${results.length}):</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
    }
    catch (err) {
        const msg = err.message;
        if (msg.includes('402') || msg.includes('payment')) {
            await ctx.reply('Full-text search требует премиум-подписку Asana. Используйте /asana search (typeahead).');
        }
        else
            throw err;
    }
}
async function handleFollow(ctx, rest, remove = false) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const [taskGid, ...userGids] = rest.split(/\s+/).filter(Boolean);
    if (!taskGid || userGids.length === 0) {
        await ctx.reply(`Использование: /asana ${remove ? 'unfollow' : 'follow'} <task_gid> <user_gid> [...]`);
        return;
    }
    if (remove)
        await removeFollowers(taskGid, userGids);
    else
        await addFollowers(taskGid, userGids);
    await ctx.reply(`${remove ? 'Убрано' : 'Добавлено'} подписчиков: ${userGids.length}`);
}
async function handleTags(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Workspace не определён');
        return;
    }
    const tags = await listTags(ws);
    if (tags.length === 0) {
        await ctx.reply('Тегов нет.');
        return;
    }
    const lines = tags.slice(0, 50).map((t) => `${t.name} (${t.gid})`);
    await ctx.reply(`<b>Теги:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleTag(ctx, rest, remove = false) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const [taskGid, tagGid] = rest.split(/\s+/).filter(Boolean);
    if (!taskGid || !tagGid) {
        await ctx.reply(`Использование: /asana ${remove ? 'untag' : 'tag'} <task_gid> <tag_gid>`);
        return;
    }
    if (remove)
        await removeTagFromTask(taskGid, tagGid);
    else
        await addTagToTask(taskGid, tagGid);
    await ctx.reply(`Тег ${tagGid} ${remove ? 'удалён с' : 'добавлен к'} задаче ${taskGid}`);
}
async function handleTagCreate(ctx, name) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!name.trim()) {
        await ctx.reply('Использование: /asana tagnew <название>');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Workspace не определён');
        return;
    }
    const tag = await createTag(ws, { name: name.trim() });
    await ctx.reply(`Тег создан: ${tag.name} (${tag.gid})`);
}
async function handleAllProjects(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Workspace не определён');
        return;
    }
    const projects = await listWorkspaceProjects(ws, { archived: false });
    if (projects.length === 0) {
        await ctx.reply('Проектов нет.');
        return;
    }
    const lines = projects.slice(0, 50).map((p) => `${p.name} (${p.gid})`);
    const suffix = projects.length > 50 ? ` (50 из ${projects.length})` : '';
    await ctx.reply(`<b>Все проекты${suffix}:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleCounts(ctx, projectGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!projectGid.trim()) {
        await ctx.reply('Использование: /asana counts <project_gid>');
        return;
    }
    const c = await getProjectTaskCounts(projectGid.trim());
    await ctx.reply(`<b>Счётчики:</b>\nЗадач: ${c.num_tasks ?? 0}\nОткрытых: ${c.num_incomplete_tasks ?? 0}\nЗакрытых: ${c.num_completed_tasks ?? 0}\nВех: ${c.num_milestones ?? 0}`, { parse_mode: 'HTML' });
}
async function handleSectionCreate(ctx, rest) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const match = rest.match(/^(\S+)\s+(.+)$/);
    if (!match) {
        await ctx.reply('Использование: /asana sectionnew <project_gid> <название>');
        return;
    }
    const s = await createSection(match[1], { name: match[2].trim() });
    await ctx.reply(`Секция создана: ${s.name} (${s.gid})`);
}
async function handleDuplicate(ctx, rest) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const match = rest.match(/^(\S+)\s+(.+)$/);
    if (!match) {
        await ctx.reply('Использование: /asana duplicate <task_gid> <новое название>');
        return;
    }
    const job = await duplicateTask(match[1], { name: match[2].trim(), include: ['notes', 'assignee', 'subtasks', 'dates'] });
    await ctx.reply(`Клонирование запущено (job: ${job.gid})`);
}
async function handleDepAdd(ctx, rest) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const [taskGid, ...depGids] = rest.split(/\s+/).filter(Boolean);
    if (!taskGid || depGids.length === 0) {
        await ctx.reply('Использование: /asana depadd <task_gid> <dep_gid> [...]');
        return;
    }
    await addDependencies(taskGid, depGids);
    await ctx.reply(`Добавлено ${depGids.length} зависимост(ь/и)`);
}
async function handleDepList(ctx, taskGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!taskGid.trim()) {
        await ctx.reply('Использование: /asana deps <task_gid>');
        return;
    }
    const deps = await listDependencies(taskGid.trim());
    if (deps.length === 0) {
        await ctx.reply('Зависимостей нет.');
        return;
    }
    const lines = deps.map((t) => `${t.name} (${t.gid})${t.completed ? ' ✓' : ''}`);
    await ctx.reply(`<b>Зависимости:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleListPortfolios(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Workspace не определён');
        return;
    }
    try {
        const ports = await listPortfolios(ws, me.gid);
        if (ports.length === 0) {
            await ctx.reply('Портфолио нет.');
            return;
        }
        await ctx.reply(`<b>Портфолио:</b>\n\n${ports.map((p) => `${p.name} (${p.gid})`).join('\n')}`, { parse_mode: 'HTML' });
    }
    catch (err) {
        const msg = err.message;
        if (msg.includes('402')) {
            await ctx.reply('Портфолио требуют премиум-подписку.');
            return;
        }
        throw err;
    }
}
async function handleListGoals(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Workspace не определён');
        return;
    }
    try {
        const goals = await listGoals(ws);
        if (goals.length === 0) {
            await ctx.reply('Целей нет.');
            return;
        }
        await ctx.reply(`<b>Цели:</b>\n\n${goals.map((g) => `${g.name} (${g.status ?? '—'}) ${g.gid}`).join('\n')}`, { parse_mode: 'HTML' });
    }
    catch (err) {
        const msg = err.message;
        if (msg.includes('402')) {
            await ctx.reply('Цели требуют премиум-подписку.');
            return;
        }
        throw err;
    }
}
async function handleAttachments(ctx, taskGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!taskGid.trim()) {
        await ctx.reply('Использование: /asana atts <task_gid>');
        return;
    }
    const atts = await listAttachments(taskGid.trim());
    if (atts.length === 0) {
        await ctx.reply('Вложений нет.');
        return;
    }
    const lines = atts.map((a) => `${a.name} (${a.gid}) — ${a.host ?? a.resource_type}${a.size ? `, ${Math.round(a.size / 1024)}KB` : ''}`);
    await ctx.reply(`<b>Вложения:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleAttachUrl(ctx, rest) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const [taskGid, url, ...nameParts] = rest.split(/\s+/).filter(Boolean);
    if (!taskGid || !url) {
        await ctx.reply('Использование: /asana attachurl <task_gid> <url> [имя]');
        return;
    }
    const att = await attachUrl(taskGid, url, nameParts.join(' ') || undefined);
    await ctx.reply(`Ссылка прикреплена: ${att.name} (${att.gid})`);
}
async function handleTeams(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Workspace не определён');
        return;
    }
    const teams = await listWorkspaceTeams(ws);
    if (teams.length === 0) {
        await ctx.reply('Команд нет.');
        return;
    }
    await ctx.reply(`<b>Команды:</b>\n\n${teams.map((t) => `${t.name} (${t.gid})`).join('\n')}`, { parse_mode: 'HTML' });
}
async function handleCustomId(ctx, customId) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!customId.trim()) {
        await ctx.reply('Использование: /asana cid <custom_id>');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Workspace не определён');
        return;
    }
    try {
        const t = await getTaskByCustomId(ws, customId.trim());
        await ctx.reply(`${t.name} (gid: ${t.gid})\n${t.permalink_url ?? ''}`);
    }
    catch (err) {
        const msg = err.message;
        if (msg.includes('404'))
            await ctx.reply(`Задача "${customId}" не найдена.`);
        else
            throw err;
    }
}
async function handleWebhookList(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    const me = await getMe();
    const ws = me.workspaces?.[0]?.gid;
    if (!ws) {
        await ctx.reply('Не удалось определить workspace');
        return;
    }
    const hooks = await listWebhooksRemote(ws);
    if (hooks.length === 0) {
        await ctx.reply('Вебхуков нет.');
        return;
    }
    const lines = hooks.map((h) => `${h.active ? '✓' : '✗'} ${h.gid} → ${h.resource.name ?? h.resource.gid} (${h.resource.resource_type})`);
    await ctx.reply(`<b>Вебхуки Asana:</b>\n\n${lines.join('\n')}`, { parse_mode: 'HTML' });
}
async function handleWebhookDelete(ctx, webhookGid) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!webhookGid.trim()) {
        await ctx.reply('Использование: /asana webhook delete <webhook_gid>');
        return;
    }
    await deleteWebhookRemote(webhookGid.trim());
    deactivateAsanaWebhook(webhookGid.trim());
    await ctx.reply(`Вебхук ${webhookGid.trim()} удалён.`);
}
async function handleWebhookRegister(ctx) {
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return;
    }
    if (!ASANA_WEBHOOK_TARGET) {
        await ctx.reply('ASANA_WEBHOOK_TARGET не настроен в .env (пример: http://62.238.4.201:3456)');
        return;
    }
    const targetUrl = `${ASANA_WEBHOOK_TARGET}/asana/webhook`;
    let registered = 0;
    for (const gid of ASANA_PROJECT_IDS) {
        try {
            // Insert placeholder BEFORE API call so the handshake (which arrives
            // concurrently while we await the response) can find and update the row.
            const pendingId = `pending_${gid}`;
            saveAsanaWebhook(pendingId, gid, '');
            const webhook = await registerWebhook(gid, targetUrl);
            updateWebhookId(pendingId, webhook.gid);
            registered++;
        }
        catch (err) {
            logger.error({ err, gid }, 'webhook registration failed');
        }
    }
    await ctx.reply(registered > 0
        ? `Вебхуки зарегистрированы для ${registered} проект(а).\nTarget: ${targetUrl}`
        : 'Не удалось зарегистрировать вебхуки. Проверьте логи.');
}
export async function handleAsanaCommand(ctx) {
    if (ALLOWED_CHAT_ID && String(ctx.chat?.id) !== String(ALLOWED_CHAT_ID))
        return;
    const parts = (ctx.match ?? '').trim().split(/\s+/);
    const sub = parts[0]?.toLowerCase() ?? '';
    const rest = parts.slice(1).join(' ');
    try {
        switch (sub) {
            case 'auth': return await handleAuth(ctx);
            case 'status': return await handleStatus(ctx);
            case 'me': return await handleMe(ctx);
            case 'workspaces': return await handleWorkspaces(ctx);
            case 'mine': return await handleMine(ctx);
            case 'projects': return await handleProjects(ctx);
            case 'project':
                if (rest.startsWith('create '))
                    return await handleCreateProject(ctx, rest.slice(7));
                await ctx.reply('Использование: /asana project create <название>');
                return;
            case 'tasks': return await handleTasks(ctx, rest || undefined);
            case 'create': return await handleCreate(ctx, rest);
            case 'delete': return await handleDelete(ctx, rest);
            case 'complete': return await handleComplete(ctx, rest);
            case 'comment': return await handleComment(ctx, rest);
            case 'subtasks': return await handleSubtasks(ctx, rest);
            case 'stories': return await handleStories(ctx, rest);
            case 'sections': return await handleSections(ctx, rest);
            case 'move': return await handleMove(ctx, rest);
            case 'find': return await handleFind(ctx, rest);
            case 'search': return await handleSearch(ctx, rest);
            case 'setfield': return await handleSetField(ctx, rest);
            case 'fields': return await handleFields(ctx, rest);
            case 'ftsearch': return await handleDeepSearch(ctx, rest);
            case 'follow': return await handleFollow(ctx, rest, false);
            case 'unfollow': return await handleFollow(ctx, rest, true);
            case 'tags': return await handleTags(ctx);
            case 'tag': return await handleTag(ctx, rest, false);
            case 'untag': return await handleTag(ctx, rest, true);
            case 'tagnew': return await handleTagCreate(ctx, rest);
            case 'allprojects': return await handleAllProjects(ctx);
            case 'counts': return await handleCounts(ctx, rest);
            case 'sectionnew': return await handleSectionCreate(ctx, rest);
            case 'duplicate': return await handleDuplicate(ctx, rest);
            case 'depadd': return await handleDepAdd(ctx, rest);
            case 'deps': return await handleDepList(ctx, rest);
            case 'portfolios': return await handleListPortfolios(ctx);
            case 'goals': return await handleListGoals(ctx);
            case 'atts': return await handleAttachments(ctx, rest);
            case 'attachurl': return await handleAttachUrl(ctx, rest);
            case 'teams': return await handleTeams(ctx);
            case 'cid': return await handleCustomId(ctx, rest);
            case 'webhook':
                if (rest === 'register')
                    return await handleWebhookRegister(ctx);
                if (rest === 'list')
                    return await handleWebhookList(ctx);
                if (rest.startsWith('delete '))
                    return await handleWebhookDelete(ctx, rest.slice(7));
                await ctx.reply('Использование: /asana webhook register | list | delete <gid>');
                return;
            default:
                await ctx.reply('<b>Команды Asana:</b>\n' +
                    '/asana auth — подключить аккаунт\n' +
                    '/asana status — статус токена и вебхуков\n' +
                    '/asana me — профиль + workspaces\n' +
                    '/asana workspaces — список workspaces\n' +
                    '/asana mine — мои открытые задачи\n' +
                    '/asana projects — настроенные проекты\n' +
                    '/asana tasks [проект] — задачи проекта\n' +
                    '/asana create &lt;название&gt; — создать задачу\n' +
                    '/asana delete &lt;gid&gt; — удалить задачу\n' +
                    '/asana complete &lt;gid&gt; — отметить выполненной\n' +
                    '/asana comment &lt;gid&gt; &lt;текст&gt; — добавить комментарий\n' +
                    '/asana subtasks &lt;gid&gt; — список подзадач\n' +
                    '/asana stories &lt;gid&gt; — история задачи (комментарии + события)\n' +
                    '/asana sections &lt;project_gid&gt; — секции проекта\n' +
                    '/asana move &lt;task_gid&gt; &lt;section_gid&gt; — переместить в секцию\n' +
                    '/asana find &lt;имя&gt; — найти пользователя (typeahead)\n' +
                    '/asana search &lt;текст&gt; — найти задачу (typeahead)\n' +
                    '/asana setfield &lt;task_gid&gt; &lt;field_gid&gt; &lt;значение&gt; — custom field\n' +
                    '/asana fields &lt;project_gid&gt; — список кастомных полей проекта\n' +
                    '/asana ftsearch &lt;текст&gt; — full-text поиск задач (premium)\n' +
                    '/asana follow &lt;task_gid&gt; &lt;user_gid&gt; — подписать на задачу\n' +
                    '/asana unfollow &lt;task_gid&gt; &lt;user_gid&gt;\n' +
                    '/asana tags | tagnew &lt;name&gt; | tag &lt;task&gt; &lt;tag&gt; | untag &lt;task&gt; &lt;tag&gt;\n' +
                    '/asana allprojects — все проекты workspace\n' +
                    '/asana counts &lt;project_gid&gt; — статистика проекта\n' +
                    '/asana sectionnew &lt;project_gid&gt; &lt;название&gt; — создать секцию\n' +
                    '/asana duplicate &lt;task_gid&gt; &lt;новое имя&gt;\n' +
                    '/asana depadd &lt;task&gt; &lt;dep&gt; | deps &lt;task&gt; — зависимости\n' +
                    '/asana portfolios | goals | teams\n' +
                    '/asana atts &lt;task_gid&gt; — список вложений\n' +
                    '/asana attachurl &lt;task_gid&gt; &lt;url&gt; [имя] — прикрепить ссылку\n' +
                    '/asana cid &lt;custom_id&gt; — найти задачу по custom ID\n' +
                    '/asana attach &lt;task_gid&gt; (как caption к фото/документу) — прикрепить файл\n' +
                    '/asana project create &lt;название&gt; — создать проект\n' +
                    '/asana webhook register | list | delete &lt;gid&gt;', { parse_mode: 'HTML' });
        }
    }
    catch (err) {
        logger.error({ err, sub }, 'asana command failed');
        await ctx.reply('Произошла ошибка. Проверьте логи.');
    }
}
export function registerAsanaCommands(bot) {
    bot.command('asana', handleAsanaCommand);
}
/**
 * If the caption starts with `/asana attach <task_gid>`, upload the file as an
 * attachment to that task and return true. Otherwise return false so the caller
 * can route the file to the normal AI pipeline.
 */
export async function tryAsanaAttachCaption(ctx, localPath, caption, filename) {
    if (!caption)
        return false;
    const m = caption.trim().match(/^\/asana\s+attach\s+(\S+)/i);
    if (!m)
        return false;
    if (!(await getValidToken())) {
        await ctx.reply('Asana не авторизована. /asana auth');
        return true;
    }
    const taskGid = m[1];
    try {
        const att = await uploadAttachment(taskGid, localPath, filename);
        await ctx.reply(`Файл прикреплён к задаче ${taskGid}: ${att.name}`);
    }
    catch (err) {
        logger.error({ err, taskGid }, 'asana attach failed');
        await ctx.reply(`Не удалось прикрепить файл: ${err.message}`);
    }
    return true;
}
