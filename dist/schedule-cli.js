import crypto from 'node:crypto';
import { initDatabase, insertTask, listTasks, deleteTask, setTaskStatus, } from './db.js';
import { computeNextRun, validateCron } from './scheduler.js';
function usage() {
    console.log(`ClaudeClaw scheduler CLI

Usage:
  schedule-cli create "<prompt>" "<cron>" <chat_id> [agent_id]
  schedule-cli list
  schedule-cli delete <id>
  schedule-cli pause <id>
  schedule-cli resume <id>

Cron examples:
  "0 9 * * *"     daily 9am
  "0 9 * * 1"     every Monday 9am
  "0 */4 * * *"   every 4 hours

Agent IDs:
  assistant        (default) Личный Ассистент
  ops-coordinator  Операционный Координатор
  qc-officer       ОКК Контролёр
`);
}
function fmtTime(ms) {
    if (!ms)
        return '-';
    return new Date(ms).toISOString().replace('T', ' ').slice(0, 19);
}
function cmdCreate(prompt, cron, chatId, agentId = 'assistant') {
    if (!prompt || !cron || !chatId) {
        console.error('Missing arguments. See `schedule-cli create` usage.');
        process.exit(1);
    }
    if (!validateCron(cron)) {
        console.error(`Invalid cron expression: "${cron}"`);
        process.exit(1);
    }
    const task = {
        id: crypto.randomBytes(4).toString('hex'),
        chat_id: chatId,
        agent_id: agentId,
        prompt,
        schedule: cron,
        next_run: computeNextRun(cron),
        last_run: null,
        last_result: null,
        status: 'active',
        created_at: Date.now(),
    };
    insertTask(task);
    console.log(`Created task ${task.id}`);
    console.log(`  prompt:   ${prompt}`);
    console.log(`  cron:     ${cron}`);
    console.log(`  chat_id:  ${chatId}`);
    console.log(`  agent_id: ${agentId}`);
    console.log(`  next_run: ${fmtTime(task.next_run)}`);
}
function cmdList() {
    const tasks = listTasks();
    if (tasks.length === 0) {
        console.log('No scheduled tasks.');
        return;
    }
    console.log(`${tasks.length} task(s):\n`);
    for (const t of tasks) {
        console.log(`[${t.status.toUpperCase()}] ${t.id}`);
        console.log(`  prompt:   ${t.prompt}`);
        console.log(`  cron:     ${t.schedule}`);
        console.log(`  chat_id:  ${t.chat_id}`);
        console.log(`  agent_id: ${t.agent_id ?? 'assistant'}`);
        console.log(`  next_run: ${fmtTime(t.next_run)}`);
        console.log(`  last_run: ${fmtTime(t.last_run)}`);
        console.log('');
    }
}
function cmdDelete(id) {
    if (!id) {
        console.error('Missing task id');
        process.exit(1);
    }
    const ok = deleteTask(id);
    console.log(ok ? `Deleted ${id}` : `No task with id ${id}`);
}
function cmdStatus(id, status) {
    if (!id) {
        console.error('Missing task id');
        process.exit(1);
    }
    const ok = setTaskStatus(id, status);
    console.log(ok ? `${id} → ${status}` : `No task with id ${id}`);
}
function main() {
    initDatabase();
    const [cmd, ...rest] = process.argv.slice(2);
    switch (cmd) {
        case 'create':
            cmdCreate(rest[0], rest[1], rest[2], rest[3]);
            break;
        case 'list':
            cmdList();
            break;
        case 'delete':
            cmdDelete(rest[0]);
            break;
        case 'pause':
            cmdStatus(rest[0], 'paused');
            break;
        case 'resume':
            cmdStatus(rest[0], 'active');
            break;
        default:
            usage();
            if (cmd)
                process.exit(1);
    }
}
main();
