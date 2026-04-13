import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { GROQ_API_KEY } from './config.js';
import { logger } from './logger.js';
export function voiceCapabilities() {
    return { stt: Boolean(GROQ_API_KEY), tts: false };
}
export async function ensureOggExtension(filePath) {
    if (filePath.toLowerCase().endsWith('.oga')) {
        const fixed = filePath.slice(0, -4) + '.ogg';
        await fs.promises.rename(filePath, fixed);
        return fixed;
    }
    return filePath;
}
function buildMultipart(fileBuffer, filename, model) {
    const boundary = '----ClaudeClaw' + Math.random().toString(36).slice(2);
    const contentType = filename.endsWith('.mp3')
        ? 'audio/mpeg'
        : filename.endsWith('.wav')
            ? 'audio/wav'
            : filename.endsWith('.m4a')
                ? 'audio/mp4'
                : 'audio/ogg';
    const pre = `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: ${contentType}\r\n\r\n`;
    const mid = `\r\n--${boundary}\r\n` +
        `Content-Disposition: form-data; name="model"\r\n\r\n${model}\r\n`;
    const post = `--${boundary}--\r\n`;
    const body = Buffer.concat([
        Buffer.from(pre, 'utf8'),
        fileBuffer,
        Buffer.from(mid, 'utf8'),
        Buffer.from(post, 'utf8'),
    ]);
    return { body, boundary };
}
export async function transcribeAudio(filePath) {
    if (!GROQ_API_KEY) {
        throw new Error('GROQ_API_KEY not configured — cannot transcribe audio');
    }
    const fixedPath = await ensureOggExtension(filePath);
    const fileBuffer = await fs.promises.readFile(fixedPath);
    const filename = path.basename(fixedPath);
    const { body, boundary } = buildMultipart(fileBuffer, filename, 'whisper-large-v3');
    return new Promise((resolve, reject) => {
        const req = https.request({
            method: 'POST',
            hostname: 'api.groq.com',
            path: '/openai/v1/audio/transcriptions',
            headers: {
                Authorization: `Bearer ${GROQ_API_KEY}`,
                'Content-Type': `multipart/form-data; boundary=${boundary}`,
                'Content-Length': body.length,
            },
        }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                const raw = Buffer.concat(chunks).toString('utf8');
                if (!res.statusCode || res.statusCode >= 400) {
                    logger.error({ status: res.statusCode, raw }, 'groq transcription failed');
                    reject(new Error(`Groq transcription failed (${res.statusCode}): ${raw}`));
                    return;
                }
                try {
                    const parsed = JSON.parse(raw);
                    resolve(parsed.text ?? '');
                }
                catch (err) {
                    reject(err);
                }
            });
        });
        req.on('error', reject);
        req.write(body);
        req.end();
    });
}
