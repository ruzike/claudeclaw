import http from 'node:http';
import crypto from 'node:crypto';
import { ASANA_WEBHOOK_PORT, ALLOWED_CHAT_ID } from './config.js';
import { exchangeCode, consumeState } from './asana-oauth.js';
import { getAnyAsanaWebhookSecret, updateMostRecentWebhookSecret, deactivateAsanaWebhook, listAsanaWebhooks, } from './db.js';
import { sendTelegramMessage } from './bot.js';
import { getTask } from './asana-client.js';
import { logger } from './logger.js';
function verifySignature(secret, body, signature) {
    const expected = crypto.createHmac('sha256', secret).update(body).digest('hex');
    try {
        return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
    }
    catch {
        return false;
    }
}
async function handleOAuthCallback(req, res) {
    const url = new URL(req.url ?? '/', `http://localhost`);
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const error = url.searchParams.get('error');
    if (error || !code) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end(`OAuth error: ${error ?? 'missing code'}`);
        return;
    }
    if (!state || !consumeState(state)) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('Invalid or expired state parameter');
        return;
    }
    try {
        await exchangeCode(code);
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<h1>Asana подключена!</h1><p>Вернитесь в Telegram.</p>');
        logger.info('asana oauth callback: token saved');
        if (ALLOWED_CHAT_ID) {
            await sendTelegramMessage(ALLOWED_CHAT_ID, 'Asana успешно подключена!');
        }
    }
    catch (err) {
        logger.error({ err }, 'asana oauth callback failed');
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('OAuth exchange failed');
    }
}
async function readBody(req) {
    const chunks = [];
    for await (const chunk of req)
        chunks.push(chunk);
    return Buffer.concat(chunks).toString();
}
// Try each active webhook's secret until one verifies. Asana sends X-Hook-Signature
// per webhook, so a workspace with >1 webhook needs per-secret verification.
function verifyAgainstAnySecret(body, sigHex) {
    const rows = listAsanaWebhooks();
    for (const row of rows) {
        if (!row.secret)
            continue;
        if (verifySignature(row.secret, body, sigHex)) {
            return { ok: true, matchedId: row.id };
        }
    }
    return { ok: false };
}
async function handleWebhookEvent(req, res) {
    // Handshake: first request from Asana after webhook creation
    const hookSecret = req.headers['x-hook-secret'];
    if (hookSecret) {
        const s = Array.isArray(hookSecret) ? hookSecret[0] : hookSecret;
        logger.info('asana webhook handshake received');
        updateMostRecentWebhookSecret(s);
        res.writeHead(200, { 'X-Hook-Secret': s });
        res.end();
        return;
    }
    const body = await readBody(req);
    const signature = req.headers['x-hook-signature'];
    if (!signature) {
        res.writeHead(400);
        res.end('Missing signature header');
        return;
    }
    const sigStr = Array.isArray(signature) ? signature[0] : signature;
    // Asana may prefix the signature with 'sha256='
    const sigHex = sigStr.startsWith('sha256=') ? sigStr.slice(7) : sigStr;
    // Verify signature against any active webhook secret (per-webhook check).
    // Fall back to legacy "any secret" helper for rows without a saved id match.
    const primary = verifyAgainstAnySecret(body, sigHex);
    if (!primary.ok) {
        const secret = getAnyAsanaWebhookSecret();
        if (!secret || !verifySignature(secret, body, sigHex)) {
            logger.warn('asana webhook signature mismatch');
            res.writeHead(401);
            res.end('Invalid signature');
            return;
        }
    }
    // Always respond 200 OK quickly — Asana retires the webhook after repeated
    // non-2xx responses. Actual processing happens after we've responded.
    res.writeHead(200);
    res.end();
    let payload;
    try {
        payload = JSON.parse(body);
    }
    catch (err) {
        logger.error({ err }, 'asana webhook: malformed JSON body');
        return;
    }
    // Heartbeat: Asana sends periodic empty-events POSTs to confirm target
    // reachability. Don't spam Telegram with these.
    const events = payload.events ?? [];
    if (events.length === 0) {
        logger.debug('asana webhook heartbeat received');
        return;
    }
    try {
        // Deduplicate: one notification per unique (action, gid) pair per batch
        const seen = new Set();
        for (const event of events) {
            if (event.resource.resource_type !== 'task')
                continue;
            const dedupeKey = `${event.action}:${event.resource.gid}`;
            if (seen.has(dedupeKey))
                continue;
            seen.add(dedupeKey);
            const iconMap = { added: '+', changed: '~', removed: '-' };
            const icon = iconMap[event.action] ?? '?';
            // Asana does not include the task name in webhook events — fetch it
            let taskName = event.resource.gid;
            try {
                const task = await getTask(event.resource.gid);
                taskName = task.name ?? taskName;
            }
            catch {
                // non-fatal: fall back to GID
            }
            const msg = `[Asana ${icon}] ${taskName}`;
            if (ALLOWED_CHAT_ID) {
                await sendTelegramMessage(ALLOWED_CHAT_ID, msg).catch((err) => {
                    logger.error({ err }, 'asana notification send failed');
                });
            }
        }
    }
    catch (err) {
        logger.error({ err }, 'asana event processing failed');
    }
}
/**
 * Deactivate a webhook locally when Asana returns 410 Gone (webhook retired).
 * Called by the client layer after a 410 on any /webhooks/{gid} operation.
 */
export function retireLocalWebhook(webhookGid) {
    deactivateAsanaWebhook(webhookGid);
    logger.warn({ webhookGid }, 'asana webhook retired (410 Gone) — deactivated locally');
}
export function createAsanaWebhookServer() {
    return http.createServer(async (req, res) => {
        const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
        try {
            if (req.method === 'GET' && pathname === '/asana/callback') {
                await handleOAuthCallback(req, res);
            }
            else if (req.method === 'POST' && pathname === '/asana/webhook') {
                await handleWebhookEvent(req, res);
            }
            else {
                res.writeHead(404);
                res.end('Not found');
            }
        }
        catch (err) {
            logger.error({ err, pathname }, 'asana server error');
            if (!res.headersSent) {
                res.writeHead(500);
                res.end('Internal error');
            }
        }
    });
}
export function startAsanaWebhookServer() {
    const server = createAsanaWebhookServer();
    server.listen(ASANA_WEBHOOK_PORT, () => {
        logger.info({ port: ASANA_WEBHOOK_PORT }, 'asana webhook server listening');
    });
    return server;
}
