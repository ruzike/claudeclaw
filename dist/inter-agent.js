import { runAgent } from './agent.js';
import { getAgent } from './agent-registry.js';
import { logger } from './logger.js';
const MAX_DEPTH = 3;
const TIMEOUT_MS = 120_000;
// Wrap runAgent with a hard timeout.
// Returns null if the timeout fires before runAgent resolves.
function runAgentWithTimeout(message, agentId, timeoutMs) {
    return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
            if (!settled) {
                settled = true;
                resolve(null);
            }
        }, timeoutMs);
        runAgent(message, undefined, undefined, agentId)
            .then(({ text }) => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(text ?? '');
            }
        })
            .catch((err) => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                // Propagate the error message as the result so callers get honest feedback.
                const msg = err instanceof Error ? err.message : String(err);
                resolve(`Ошибка агента ${agentId}: ${msg}`);
            }
        });
    });
}
// Call one agent from another.
//
// Parameters:
//   fromAgentId — the calling agent
//   toAgentId   — the target agent
//   message     — the message to pass
//   depth       — recursion depth (starts at 1, incremented by each nested call)
//
// Returns the target agent's text response, or an error string.
// Never simulates a response — any failure is returned as an honest error message.
export async function callAgent(fromAgentId, toAgentId, message, depth = 1) {
    if (depth > MAX_DEPTH) {
        const msg = `Inter-agent call depth limit (${MAX_DEPTH}) exceeded: ${fromAgentId} → ${toAgentId}`;
        logger.warn({ fromAgentId, toAgentId, depth }, 'inter-agent depth limit exceeded');
        throw new Error(msg);
    }
    const targetAgent = getAgent(toAgentId);
    if (!targetAgent) {
        const msg = `Unknown agent: ${toAgentId}`;
        logger.warn({ fromAgentId, toAgentId }, 'inter-agent call to unknown agent');
        throw new Error(msg);
    }
    logger.info({ from: fromAgentId, to: toAgentId, depth }, 'inter-agent call');
    const result = await runAgentWithTimeout(message, toAgentId, TIMEOUT_MS);
    if (result === null) {
        const timeoutSecs = TIMEOUT_MS / 1000;
        logger.warn({ from: fromAgentId, to: toAgentId }, 'inter-agent call timed out');
        return `Агент ${toAgentId} не ответил в течение ${timeoutSecs} секунд`;
    }
    logger.info({ from: fromAgentId, to: toAgentId, depth }, 'inter-agent call complete');
    return result;
}
