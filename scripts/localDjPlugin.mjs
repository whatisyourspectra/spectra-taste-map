import { createReadStream, existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const loopback = host => ['localhost', '127.0.0.1', '::1', '[::1]', '::ffff:127.0.0.1'].includes(host);
export function localDjRequestAllowed(req) {
    if (!loopback(req.socket?.remoteAddress) || req.headers['sec-fetch-site'] === 'cross-site') return false;
    try {
        const host = new URL(`${req.socket?.encrypted ? 'https' : 'http'}://${req.headers.host}`);
        if (!loopback(host.hostname) || host.username || host.password) return false;
        return !req.headers.origin || new URL(req.headers.origin).origin === host.origin;
    } catch { return false; }
}

export async function readLocalDjCatalog(root) {
    const privateRoot = path.join(root, '.local/dj-demo');
    try {
        const text = await readFile(path.join(privateRoot, 'catalog.js'), 'utf8');
        const catalog = JSON.parse(text.match(/export const DJ_DEMO_CATALOG = ([\s\S]*);\s*$/)?.[1] || 'null');
        if (!Array.isArray(catalog) || !catalog.length) return null;
        for (const track of catalog) {
            if (!/^\/demo-audio\/[a-f0-9]{16}\.mp3$/.test(track.localAudioUrl)
                || !(await stat(path.join(privateRoot, 'audio', path.basename(track.localAudioUrl)))).isFile()) return null;
            if (track.coverUrl && (!/^\/demo-audio\/covers\/[a-f0-9]{16}\.jpg$/.test(track.coverUrl)
                || !(await stat(path.join(privateRoot, 'audio', track.coverUrl.slice('/demo-audio/'.length)))).isFile())) return null;
        }
        return catalog;
    } catch { return null; }
}

export function localDjRange(header, size) {
    if (!header) return { start: 0, end: size - 1, partial: false };
    const match = /^bytes=(\d*)-(\d*)$/.exec(header);
    if (!match || (!match[1] && !match[2])) return null;
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
    return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end && start < size
        ? { start, end, partial: true } : null;
}

export function localDjPlugin(root, { enabled = false, command = 'build', mode = 'production', catalog = null } = {}) {
    const active = enabled && command === 'serve' && mode !== 'production' && Boolean(catalog?.length);
    const privateRoot = path.join(root, '.local/dj-demo');
    const publicCatalog = path.join(root, 'src/taste/djAudioCatalog.js');
    const privateCatalog = path.join(privateRoot, 'catalog.js');
    const middleware = allow => async (req, res, next) => {
        let url;
        try { url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
        catch { res.writeHead(400).end(); return; }
        const audio = url.startsWith('/demo-audio/') || url === '/demo-audio';
        const cover = url.startsWith('/dj-demo-covers/') || url === '/dj-demo-covers';
        const privateFile = url.includes('/.local/dj-demo');
        if (!audio && !cover && !privateFile) { next(); return; }
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (!allow || !localDjRequestAllowed(req)) { res.writeHead(404).end(); return; }
        // Vite transforms the private catalog module for the local app only.
        if (privateFile) {
            if (url.endsWith('/.local/dj-demo/catalog.js')) next();
            else res.writeHead(404).end();
            return;
        }
        if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405).end(); return; }
        let file;
        if (/^\/demo-audio\/(?:[a-f0-9]{16}\.mp3|covers\/[a-f0-9]{16}\.jpg)$/.test(url)) {
            file = path.join(privateRoot, 'audio', url.slice('/demo-audio/'.length));
        } else if (/^\/dj-demo-covers\/(?:bass|deep|disco|electro|groove|house|pop)\.svg$/.test(url)) {
            file = path.join(root, 'src/taste/djDemoCovers', path.basename(url));
        } else { res.writeHead(404).end(); return; }
        try {
            const info = await stat(file);
            if (!info.isFile()) { res.writeHead(404).end(); return; }
            const range = localDjRange(req.headers.range, info.size);
            if (!range) { res.writeHead(416, { 'Content-Range': `bytes */${info.size}` }).end(); return; }
            const { start, end, partial } = range;
            res.setHeader('Content-Type', file.endsWith('.mp3') ? 'audio/mpeg' : file.endsWith('.jpg') ? 'image/jpeg' : 'image/svg+xml');
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Content-Length', end - start + 1);
            if (partial) res.setHeader('Content-Range', `bytes ${start}-${end}/${info.size}`);
            res.writeHead(partial ? 206 : 200);
            if (req.method === 'HEAD') { res.end(); return; }
            const stream = createReadStream(file, { start, end });
            stream.on('error', () => res.destroy());
            res.on('close', () => stream.destroy());
            stream.pipe(res);
        } catch { res.writeHead(404).end(); }
    };
    return {
        name: 'spectra-local-dj', enforce: 'pre',
        configResolved(config) {
            if (existsSync(path.join(config.publicDir, 'demo-audio')) || existsSync(path.join(config.publicDir, 'dj-demo-covers'))) {
                throw new Error('Move private DJ media out of public/ before serving or building. See docs/DEMO_MEDIA.md.');
            }
            if (active && !['127.0.0.1', 'localhost', '::1'].includes(config.server.host)) {
                throw new Error('Local DJ playback requires a loopback server host (127.0.0.1).');
            }
        },
        resolveId(id, importer) {
            const clean = id.split('?')[0];
            const resolved = clean.startsWith('.') && importer ? path.resolve(path.dirname(importer.split('?')[0]), clean)
                : clean.startsWith('/src/') ? path.join(root, clean) : clean;
            if (active && resolved === publicCatalog) return privateCatalog;
            return null;
        },
        configureServer(server) { server.middlewares.use(middleware(active)); },
        configurePreviewServer(server) { server.middlewares.use(middleware(false)); },
    };
}
