import fs from 'node:fs';
import path from 'node:path';
import https from 'node:https';
import { UPLOADS_DIR } from './config.js';
import { logger } from './logger.js';
function ensureUploadsDir() {
    if (!fs.existsSync(UPLOADS_DIR))
        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
function sanitizeFilename(name) {
    return name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 120);
}
const MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024; // 10 MB
function httpsGet(url) {
    return new Promise((resolve, reject) => {
        https
            .get(url, (res) => {
            if (!res.statusCode || res.statusCode >= 400) {
                reject(new Error(`GET ${url} failed: ${res.statusCode}`));
                return;
            }
            const chunks = [];
            let total = 0;
            res.on('data', (c) => {
                total += c.length;
                if (total > MAX_DOWNLOAD_BYTES) {
                    res.destroy();
                    reject(new Error(`File too large (max ${MAX_DOWNLOAD_BYTES / 1024 / 1024} MB)`));
                    return;
                }
                chunks.push(c);
            });
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        })
            .on('error', reject);
    });
}
function httpsJson(url) {
    return new Promise((resolve, reject) => {
        https
            .get(url, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => {
                try {
                    resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
                }
                catch (err) {
                    reject(err);
                }
            });
            res.on('error', reject);
        })
            .on('error', reject);
    });
}
export async function downloadMedia(botToken, fileId, originalFilename) {
    ensureUploadsDir();
    const meta = (await httpsJson(`https://api.telegram.org/bot${botToken}/getFile?file_id=${encodeURIComponent(fileId)}`));
    if (!meta.ok || !meta.result?.file_path) {
        throw new Error('Telegram getFile failed');
    }
    const filePath = meta.result.file_path;
    const buffer = await httpsGet(`https://api.telegram.org/file/bot${botToken}/${filePath}`);
    const base = sanitizeFilename(originalFilename ?? path.basename(filePath)) || 'file.bin';
    const localPath = path.join(UPLOADS_DIR, `${Date.now()}_${base}`);
    await fs.promises.writeFile(localPath, buffer);
    logger.debug({ localPath, size: buffer.length }, 'media downloaded');
    return localPath;
}
export function buildPhotoMessage(localPath, caption) {
    const header = caption ? `[Photo attached — caption: ${caption}]` : '[Photo attached]';
    return `${header}\nLocal path: ${localPath}\n\nPlease analyze the image at that path and respond to what's in it.`;
}
export function buildDocumentMessage(localPath, filename, caption) {
    const header = caption
        ? `[Document "${filename}" attached — caption: ${caption}]`
        : `[Document "${filename}" attached]`;
    return `${header}\nLocal path: ${localPath}\n\nRead the file and respond to its contents.`;
}
export function cleanupOldUploads(maxAgeMs = 24 * 60 * 60 * 1000) {
    if (!fs.existsSync(UPLOADS_DIR))
        return;
    const cutoff = Date.now() - maxAgeMs;
    for (const name of fs.readdirSync(UPLOADS_DIR)) {
        const full = path.join(UPLOADS_DIR, name);
        try {
            const st = fs.statSync(full);
            if (st.mtimeMs < cutoff)
                fs.unlinkSync(full);
        }
        catch {
            /* ignore */
        }
    }
}
