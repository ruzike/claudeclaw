import { getValidToken } from './asana-oauth.js';
import { listTasks, createTask, updateTask, completeTask } from './asana-client.js';
import { logger } from './logger.js';
// ─── context injection ────────────────────────────────────────────────
export async function buildAsanaContext() {
    try {
        if (!(await getValidToken()))
            return '';
        const tasks = await listTasks();
        if (tasks.length === 0)
            return '';
        const lines = tasks.slice(0, 15).map((t) => {
            const due = t.due_on ? `, срок: ${t.due_on}` : '';
            const assignee = t.assignee
                ? `, исполнитель: ${t.assignee.name} (gid: ${t.assignee.gid})`
                : '';
            return `- [${t.gid}] ${t.name}${assignee}${due}`;
        });
        return (`\n\n[ASANA CONTEXT — открытые задачи (${tasks.length} шт.):\n` +
            lines.join('\n') +
            '\n]\n');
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
        for (const pair of m[2].split(',')) {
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
            default:
                return `Неизвестное действие: ${action}`;
        }
    }
    catch (err) {
        logger.error({ err, action }, 'executeAsanaCommand failed');
        return `Ошибка Asana (${action}): ${err.message}`;
    }
}
