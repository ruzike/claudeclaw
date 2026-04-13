import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
function findProjectRoot() {
    let dir = __dirname;
    for (let i = 0; i < 6; i++) {
        if (fs.existsSync(path.join(dir, 'package.json')))
            return dir;
        const parent = path.dirname(dir);
        if (parent === dir)
            break;
        dir = parent;
    }
    return path.resolve(__dirname, '..');
}
const PROJECT_ROOT = findProjectRoot();
const ENV_PATH = path.join(PROJECT_ROOT, '.env');
function parseEnvFile(contents) {
    const out = {};
    for (const rawLine of contents.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#'))
            continue;
        const eq = line.indexOf('=');
        if (eq === -1)
            continue;
        const key = line.slice(0, eq).trim();
        let value = line.slice(eq + 1).trim();
        if ((value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))) {
            value = value.slice(1, -1);
        }
        out[key] = value;
    }
    return out;
}
export function readEnvFile(keys) {
    if (!fs.existsSync(ENV_PATH))
        return {};
    try {
        const contents = fs.readFileSync(ENV_PATH, 'utf8');
        const parsed = parseEnvFile(contents);
        if (!keys)
            return parsed;
        const filtered = {};
        for (const k of keys)
            if (k in parsed)
                filtered[k] = parsed[k];
        return filtered;
    }
    catch {
        return {};
    }
}
export function writeEnvFile(values) {
    const existing = readEnvFile();
    const merged = { ...existing, ...values };
    const lines = [];
    for (const [k, v] of Object.entries(merged)) {
        const needsQuotes = /\s|["']/.test(v);
        const escaped = v.replace(/"/g, '\\"');
        lines.push(needsQuotes ? `${k}="${escaped}"` : `${k}=${v}`);
    }
    fs.writeFileSync(ENV_PATH, lines.join('\n') + '\n', 'utf8');
}
export { PROJECT_ROOT, ENV_PATH };
