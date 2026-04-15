import fs from 'node:fs';
import path from 'node:path';
import { PID_FILE, STORE_DIR, UPLOADS_DIR, TELEGRAM_BOT_TOKEN } from './config.js';
import { initDatabase, closeDb } from './db.js';
import { runDecaySweep } from './memory.js';
import { cleanupOldUploads } from './media.js';
import { createBot, sendTelegramMessage } from './bot.js';
import { initScheduler, stopScheduler } from './scheduler.js';
import { startAsanaWebhookServer } from './asana-webhook.js';
import { logger } from './logger.js';
function ensureDirs() {
    for (const d of [STORE_DIR, UPLOADS_DIR]) {
        if (!fs.existsSync(d))
            fs.mkdirSync(d, { recursive: true });
    }
}
function processAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}
function acquireLock() {
    ensureDirs();
    if (fs.existsSync(PID_FILE)) {
        const raw = fs.readFileSync(PID_FILE, 'utf8').trim();
        const oldPid = Number(raw);
        if (oldPid && oldPid !== process.pid && processAlive(oldPid)) {
            logger.warn({ oldPid }, 'killing existing ClaudeClaw instance');
            try {
                process.kill(oldPid, 'SIGTERM');
            }
            catch {
                /* ignore */
            }
        }
    }
    fs.writeFileSync(PID_FILE, String(process.pid), 'utf8');
}
function releaseLock() {
    try {
        if (fs.existsSync(PID_FILE))
            fs.unlinkSync(PID_FILE);
    }
    catch {
        /* ignore */
    }
}
function printBanner() {
    const bannerPath = path.join(STORE_DIR, '..', 'banner.txt');
    if (fs.existsSync(bannerPath)) {
        process.stdout.write(fs.readFileSync(bannerPath, 'utf8') + '\n');
    }
    else {
        process.stdout.write('\nClaudeClaw — starting up\n\n');
    }
}
async function main() {
    printBanner();
    if (!TELEGRAM_BOT_TOKEN) {
        console.error('✗ TELEGRAM_BOT_TOKEN is not set.\n  Run `npm run setup` or add it to .env.');
        process.exit(1);
    }
    acquireLock();
    initDatabase();
    runDecaySweep();
    const decayTimer = setInterval(runDecaySweep, 24 * 60 * 60 * 1000);
    cleanupOldUploads();
    const bot = createBot();
    let webhookServer = null;
    try {
        webhookServer = startAsanaWebhookServer();
    }
    catch (err) {
        logger.warn({ err }, 'asana webhook server failed to start (non-fatal)');
    }
    initScheduler(async (chatId, text) => {
        await sendTelegramMessage(chatId, text);
    });
    const shutdown = (signal) => {
        logger.info({ signal }, 'shutting down');
        clearInterval(decayTimer);
        stopScheduler();
        if (webhookServer)
            webhookServer.close();
        bot
            .stop()
            .catch(() => { })
            .finally(() => {
            closeDb();
            releaseLock();
            process.exit(0);
        });
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('uncaughtException', (err) => {
        logger.error({ err }, 'uncaught exception');
    });
    process.on('unhandledRejection', (err) => {
        logger.error({ err }, 'unhandled rejection');
    });
    logger.info('ClaudeClaw running — press Ctrl+C to stop');
    await bot.start({
        onStart: (info) => logger.info({ username: info.username }, 'telegram bot ready'),
    });
}
main().catch((err) => {
    logger.error({ err }, 'fatal startup error');
    releaseLock();
    process.exit(1);
});
