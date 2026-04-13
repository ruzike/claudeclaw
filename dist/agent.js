import { query } from '@anthropic-ai/claude-agent-sdk';
import { PROJECT_ROOT, TYPING_REFRESH_MS } from './config.js';
import { loadSoulMd, DEFAULT_AGENT_ID } from './agent-registry.js';
import { logger } from './logger.js';
function buildMessage(userMessage, agentId) {
    const soul = loadSoulMd(agentId);
    if (!soul.trim())
        return userMessage;
    return ('You MUST follow these instructions at all times, this is your identity and personality:\n\n' +
        soul +
        '\n\n---\nUser message:\n' +
        userMessage);
}
export async function runAgent(message, sessionId, onTyping, agentId = DEFAULT_AGENT_ID) {
    logger.info({ agentId }, 'running agent');
    const prompt = buildMessage(message, agentId);
    let typingTimer = null;
    if (onTyping) {
        onTyping();
        typingTimer = setInterval(() => {
            try {
                onTyping();
            }
            catch {
                /* ignore */
            }
        }, TYPING_REFRESH_MS);
    }
    let text = null;
    let newSessionId;
    try {
        const iterator = query({
            prompt,
            options: {
                cwd: PROJECT_ROOT,
                resume: sessionId,
                settingSources: ['project', 'user'],
                permissionMode: 'bypassPermissions',
            },
        });
        for await (const event of iterator) {
            if (event.type === 'system' && event.subtype === 'init') {
                const sid = event.session_id;
                if (sid)
                    newSessionId = sid;
                continue;
            }
            if (event.type === 'result') {
                const ev = event;
                text = typeof ev.result === 'string' ? ev.result : null;
                if (ev.is_error) {
                    logger.warn({ subtype: ev.subtype }, 'agent returned error result');
                }
            }
        }
    }
    catch (err) {
        logger.error({ err }, 'runAgent failed');
        throw err;
    }
    finally {
        if (typingTimer)
            clearInterval(typingTimer);
    }
    return { text, newSessionId };
}
