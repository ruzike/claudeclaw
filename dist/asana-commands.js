import { ASANA_CLIENT_ID, ASANA_WEBHOOK_TARGET, ASANA_PROJECT_IDS, ALLOWED_CHAT_ID } from './config.js';
import { getAsanaToken, listAsanaWebhooks, saveAsanaWebhook } from './db.js';
import { buildAuthUrl, generateState, getValidToken } from './asana-oauth.js';
import { listProjects, listTasks, createTask, registerWebhook } from './asana-client.js';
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
            const webhook = await registerWebhook(gid, targetUrl);
            // Save with empty secret placeholder; handshake handler fills it in
            saveAsanaWebhook(webhook.gid, gid, '');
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
            case 'projects': return await handleProjects(ctx);
            case 'tasks': return await handleTasks(ctx, rest || undefined);
            case 'create': return await handleCreate(ctx, rest);
            case 'webhook':
                if (rest === 'register')
                    return await handleWebhookRegister(ctx);
                await ctx.reply('Использование: /asana webhook register');
                return;
            default:
                await ctx.reply('<b>Команды Asana:</b>\n' +
                    '/asana auth\n/asana status\n/asana projects\n' +
                    '/asana tasks [проект]\n/asana create &lt;название&gt;\n' +
                    '/asana webhook register', { parse_mode: 'HTML' });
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
