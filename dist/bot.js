import { Bot } from 'grammy';
import { requireTelegramToken, ALLOWED_CHAT_ID, MAX_MESSAGE_LENGTH, } from './config.js';
import { runAgent } from './agent.js';
import { getSession, setSession, clearSession } from './db.js';
import { buildMemoryContext, saveConversationTurn } from './memory.js';
import { listAgents, getAgent } from './agent-registry.js';
import { getActiveAgent, setActiveAgent } from './router.js';
import { transcribeAudio } from './voice.js';
import { downloadMedia, buildPhotoMessage, buildDocumentMessage, } from './media.js';
import { logger } from './logger.js';
import { registerAsanaCommands, tryAsanaAttachCaption } from './asana-commands.js';
import { parseAsanaCommands, executeAsanaCommand } from './asana-tools.js';
// ─── formatting ───────────────────────────────────────────────────────
export function formatForTelegram(input) {
    if (!input)
        return '';
    const codeBlocks = [];
    let text = input.replace(/```([\s\S]*?)```/g, (_m, code) => {
        const idx = codeBlocks.length;
        codeBlocks.push(code);
        return `\u0000CODEBLOCK${idx}\u0000`;
    });
    const inlineCodes = [];
    text = text.replace(/`([^`\n]+)`/g, (_m, c) => {
        const idx = inlineCodes.length;
        inlineCodes.push(c);
        return `\u0000INLINE${idx}\u0000`;
    });
    text = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    text = text.replace(/^#{1,6}\s+(.+)$/gm, '<b>$1</b>');
    text = text.replace(/(\*\*|__)(.+?)\1/g, '<b>$2</b>');
    text = text.replace(/(?<!\*)\*(?!\*)([^*\n]+)\*(?!\*)/g, '<i>$1</i>');
    text = text.replace(/(?<!_)_(?!_)([^_\n]+)_(?!_)/g, '<i>$1</i>');
    text = text.replace(/~~(.+?)~~/g, '<s>$1</s>');
    text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label, url) => `<a href="${url}">${label}</a>`);
    text = text.replace(/^- \[ \] /gm, '☐ ');
    text = text.replace(/^- \[x\] /gim, '☑ ');
    text = text.replace(/^[-*]{3,}\s*$/gm, '');
    text = text.replace(/\u0000INLINE(\d+)\u0000/g, (_m, i) => {
        const code = inlineCodes[Number(i)]
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        return `<code>${code}</code>`;
    });
    text = text.replace(/\u0000CODEBLOCK(\d+)\u0000/g, (_m, i) => {
        const code = codeBlocks[Number(i)]
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        return `<pre>${code}</pre>`;
    });
    return text.trim();
}
export function splitMessage(text, limit = MAX_MESSAGE_LENGTH) {
    if (text.length <= limit)
        return [text];
    const out = [];
    let remaining = text;
    while (remaining.length > limit) {
        let cut = remaining.lastIndexOf('\n', limit);
        if (cut < limit * 0.5)
            cut = remaining.lastIndexOf(' ', limit);
        if (cut < limit * 0.5)
            cut = limit;
        out.push(remaining.slice(0, cut));
        remaining = remaining.slice(cut).trimStart();
    }
    if (remaining)
        out.push(remaining);
    return out;
}
// ─── auth ─────────────────────────────────────────────────────────────
export function isAuthorised(chatId) {
    if (!ALLOWED_CHAT_ID)
        return true; // first-run mode
    return String(chatId) === String(ALLOWED_CHAT_ID);
}
// ─── bot ──────────────────────────────────────────────────────────────
let botInstance = null;
export function createBot() {
    const token = requireTelegramToken();
    const bot = new Bot(token);
    botInstance = bot;
    bot.command('start', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        await ctx.reply('ClaudeClaw is online. Send me a message, voice note, photo, or document.\n\n' +
            'Commands:\n' +
            '/agents — list available agents\n' +
            '/agent &lt;id&gt; — switch active agent\n' +
            '/asana — Asana task management\n' +
            '/chatid — show your chat ID\n' +
            '/newchat — clear current agent session\n' +
            '/forget — clear current agent session', { parse_mode: 'HTML' });
    });
    bot.command('chatid', async (ctx) => {
        await ctx.reply(`Your chat ID: <code>${ctx.chat.id}</code>`, {
            parse_mode: 'HTML',
        });
    });
    bot.command('newchat', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        const agentId = getActiveAgent(String(ctx.chat.id));
        clearSession(String(ctx.chat.id), agentId);
        await ctx.reply('New chat — session cleared.');
    });
    bot.command('forget', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        const agentId = getActiveAgent(String(ctx.chat.id));
        clearSession(String(ctx.chat.id), agentId);
        await ctx.reply('Session cleared.');
    });
    registerAsanaCommands(bot);
    bot.command('agents', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        const agents = listAgents();
        if (agents.length === 0) {
            await ctx.reply('No agents configured.');
            return;
        }
        const current = getActiveAgent(String(ctx.chat.id));
        const lines = agents.map((a) => `${a.id === current ? '✅' : '▪️'} <b>${a.name}</b> — <code>${a.id}</code>`);
        await ctx.reply(`<b>Available agents:</b>\n\n${lines.join('\n')}\n\nUse /agent &lt;id&gt; to switch.`, { parse_mode: 'HTML' });
    });
    bot.command('agent', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        const requestedId = ctx.match?.trim() ?? '';
        if (!requestedId) {
            const current = getActiveAgent(String(ctx.chat.id));
            const agent = getAgent(current);
            await ctx.reply(`Current agent: <b>${agent?.name ?? current}</b> (<code>${current}</code>)\n\nUse /agent &lt;id&gt; to switch.`, { parse_mode: 'HTML' });
            return;
        }
        const agent = getAgent(requestedId);
        if (!agent) {
            await ctx.reply(`Unknown agent: <code>${requestedId}</code>\n\nUse /agents to see available agents.`, { parse_mode: 'HTML' });
            return;
        }
        setActiveAgent(String(ctx.chat.id), requestedId);
        await ctx.reply(`Switched to <b>${agent.name}</b> (<code>${agent.id}</code>).`, { parse_mode: 'HTML' });
    });
    bot.on('message:voice', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        try {
            const fileId = ctx.message.voice.file_id;
            const localPath = await downloadMedia(token, fileId, 'voice.oga');
            await ctx.reply('🎙 transcribing...');
            const transcript = await transcribeAudio(localPath);
            if (!transcript) {
                await ctx.reply('Transcription returned empty.');
                return;
            }
            await handleMessage(ctx, `[Voice transcribed]: ${transcript}`);
        }
        catch (err) {
            logger.error({ err }, 'voice handler failed');
            await ctx.reply(`Voice handling failed: ${err.message}`);
        }
    });
    bot.on('message:photo', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        try {
            const photo = ctx.message.photo.at(-1);
            if (!photo)
                return;
            const localPath = await downloadMedia(token, photo.file_id, 'photo.jpg');
            if (await tryAsanaAttachCaption(ctx, localPath, ctx.message.caption, 'photo.jpg'))
                return;
            const msg = buildPhotoMessage(localPath, ctx.message.caption);
            await handleMessage(ctx, msg);
        }
        catch (err) {
            logger.error({ err }, 'photo handler failed');
            await ctx.reply(`Photo handling failed: ${err.message}`);
        }
    });
    bot.on('message:document', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        try {
            const doc = ctx.message.document;
            const localPath = await downloadMedia(token, doc.file_id, doc.file_name);
            const filename = doc.file_name ?? 'document';
            if (await tryAsanaAttachCaption(ctx, localPath, ctx.message.caption, filename))
                return;
            const msg = buildDocumentMessage(localPath, filename, ctx.message.caption);
            await handleMessage(ctx, msg);
        }
        catch (err) {
            logger.error({ err }, 'document handler failed');
            await ctx.reply(`Document handling failed: ${err.message}`);
        }
    });
    bot.on('message:text', async (ctx) => {
        if (!isAuthorised(ctx.chat.id))
            return;
        if (ctx.message.text.startsWith('/'))
            return;
        await handleMessage(ctx, ctx.message.text);
    });
    bot.catch((err) => {
        logger.error({ err }, 'bot error');
    });
    return bot;
}
async function handleMessage(ctx, rawText) {
    if (!ctx.chat)
        return;
    const chatId = String(ctx.chat.id);
    const agentId = getActiveAgent(chatId);
    try {
        const memoryContext = await buildMemoryContext(chatId, rawText, agentId);
        const fullMessage = memoryContext ? `${memoryContext}\n${rawText}` : rawText;
        const sessionId = getSession(chatId, agentId) ?? undefined;
        const onTyping = () => {
            ctx.replyWithChatAction('typing').catch(() => {
                /* ignore */
            });
        };
        const { text, newSessionId } = await runAgent(fullMessage, sessionId, onTyping, agentId);
        if (newSessionId)
            setSession(chatId, newSessionId, agentId);
        const reply = text?.trim() || '(no output)';
        await saveConversationTurn(chatId, rawText, reply, agentId);
        // Strip [ASANA:...] command tokens before displaying to user
        const cleanReply = reply.replace(/\[ASANA:[a-z_]+:[^\]]*\]/g, '').trim() || '(no output)';
        // Send agent reply first
        try {
            const formatted = formatForTelegram(cleanReply);
            for (const chunk of splitMessage(formatted)) {
                await ctx.reply(chunk, { parse_mode: 'HTML' });
            }
        }
        catch {
            // HTML markup broken — fallback to plaintext
            for (const chunk of splitMessage(cleanReply)) {
                await ctx.reply(chunk);
            }
        }
        // Then execute any Asana commands and send results
        const asanaCmds = parseAsanaCommands(reply); // parse from original reply, not cleaned
        for (const cmd of asanaCmds) {
            const result = await executeAsanaCommand(cmd);
            await ctx.reply(result);
        }
    }
    catch (err) {
        logger.error({ err }, 'handleMessage failed');
        await ctx.reply(`⚠️ ${err.message}`);
    }
}
export async function sendTelegramMessage(chatId, text) {
    if (!botInstance)
        throw new Error('Bot not initialised');
    const formatted = formatForTelegram(text);
    for (const chunk of splitMessage(formatted)) {
        await botInstance.api.sendMessage(chatId, chunk, { parse_mode: 'HTML' });
    }
}
