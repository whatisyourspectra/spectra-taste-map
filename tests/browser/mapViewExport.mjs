import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { getCombinedDemoTracks } from '../../src/taste/demoUniverses.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const base = process.env.BASE_URL || 'http://127.0.0.1:5173';
const out = 'output/review/map-view-export';
await mkdir(out, { recursive: true });
const tracks = getCombinedDemoTracks().map((track, i) => ({ ...track, id: `capture-${i}`, demoUniverseId: undefined }));
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce', acceptDownloads: true });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
let apiCalls = 0;
await page.route(/\/src\/auth\/supabaseClient\.js(?:\?.*)?$/, route => route.fulfill({ contentType: 'application/javascript', body: 'export const supabase=null;export function finishGoogleLogin(){return Promise.reject();}' }));
await page.route('**/api/**', route => { apiCalls++; return route.fulfill({ json: { tracks: [] } }); });
await page.addInitScript(tracks => {
    window.nativeShareMode = 'success'; window.sharedImages = []; window.shareSupported = true;
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: ({ files }) => window.shareSupported && files?.every(file => file.type === 'image/png') });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files }) => {
        if (window.nativeShareMode === 'cancel') throw new DOMException('Cancelled', 'AbortError');
        if (window.nativeShareMode === 'fail') throw new DOMException('Unavailable', 'NotAllowedError');
        window.sharedImages.push({ name: files[0].name, type: files[0].type, bytes: await files[0].arrayBuffer() });
        if (window.nativeShareMode === 'pending') await new Promise(resolve => { window.finishShare = resolve; });
    } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async items => {
        window.copiedImage = await items[0].getType('image/png');
    } } });
    if (!sessionStorage.getItem('spectra:taste:v5')) sessionStorage.setItem('spectra:taste:v5', JSON.stringify({ tracks, mapId: 'view-fixture', stats: {} }));
    localStorage.setItem('spectra:map-guide:v2:desktop', 'seen');
    window.layoutRequests = 0;
    const OriginalWorker = window.Worker;
    window.Worker = class extends OriginalWorker {
        constructor(url, options) { super(url, options); this.layout = String(url).includes('bubbleLayoutWorker'); }
        postMessage(data, ...rest) { if (this.layout) window.layoutRequests++; return super.postMessage(data, ...rest); }
    };
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function(source, ...rest) {
        if (source instanceof HTMLImageElement && source.src.startsWith('data:image/svg+xml')) {
            window.mapExportSvg = decodeURIComponent(source.src.slice(source.src.indexOf(',') + 1));
        }
        return drawImage.call(this, source, ...rest);
    };
}, tracks);
const dialog = page.locator('.map-view-export-dialog');
const image = dialog.locator('.spectra-share-preview img');
const open = async () => {
    await page.getByRole('button', { name: '현재 지도 공유·내보내기', exact: true }).filter({ visible: true }).click();
    await image.waitFor({ timeout: 45000 });
};

async function assertAnimatedEdges() {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const result = await page.evaluate(async () => {
        const { createMapViewPng } = await import('/src/share/captureMapView.js');
        const root = document.createElement('div');
        root.className = 'tm-bubble-wrap tm-constellation-view';
        root.style.cssText = 'position:fixed;left:0;top:0;width:420px;height:240px;min-height:0;background:#070b13;';
        root.innerHTML = '<div class="tm-bubble-layer"><svg class="tm-constellation-lines" viewBox="0 0 420 240"><line x1="60" y1="120" x2="360" y2="120" pathLength="1" style="--tm-constellation-color:#ff6699"/></svg></div>';
        document.body.append(root);
        const sourceAnimation = root.querySelector('line').getAnimations()[0];
        sourceAnimation.pause(); sourceAnimation.currentTime = 0;
        const sample = async () => {
            const capture = await createMapViewPng(root), image = new Image(), url = URL.createObjectURL(capture.blob);
            try {
                image.src = url; await image.decode();
                const canvas = document.createElement('canvas'); canvas.width = capture.width; canvas.height = capture.height;
                const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
                // Test the actual line pixels, not just SVG element counts.
                const pixels = ctx.getImageData(420, 237, 1, 6).data;
                return Math.max(...Array.from({ length: 6 }, (_, i) => pixels[i * 4] - pixels[i * 4 + 1]));
            } finally { URL.revokeObjectURL(url); }
        };
        try {
            const entering = await sample();
            const untouched = sourceAnimation.currentTime === 0 && sourceAnimation.playState === 'paused';
            sourceAnimation.currentTime = 1200;
            return { entering, settled: await sample(), untouched };
        } finally { root.remove(); }
    });
    assert.ok(result.entering > 15 && result.settled > 15, 'Constellation lines must be visible PNG pixels during entry and after animation');
    assert.ok(result.untouched, 'Export must never change the live animation');
    await page.emulateMedia({ reducedMotion: 'reduce' });
}

async function assertSharedPreview() {
    await page.evaluate(() => { window.nativeShareMode = 'pending'; });
    await dialog.getByRole('button', { name: '이미지 공유하기', exact: true }).click();
    await page.waitForFunction(() => typeof window.finishShare === 'function');
    assert.equal(await dialog.getByRole('button', { name: '지도만', exact: true }).isDisabled(), true);
    assert.equal(await page.evaluate(() => window.sharedImages.length), 1, 'One click opens sharing once');
    assert.ok(await page.evaluate(async () => {
        const expected = await (await fetch(document.querySelector('.map-view-export-dialog img').src)).arrayBuffer();
        const actual = window.sharedImages[0];
        const a = new Uint8Array(expected), b = new Uint8Array(actual.bytes);
        return actual.type === 'image/png' && actual.name === 'my-spectra-view.png' && a.length === b.length && a.every((value, i) => value === b[i]);
    }), 'The shared File is exactly the preview PNG, including its template');
    await page.evaluate(() => window.finishShare());
    await dialog.getByRole('button', { name: '이미지 공유하기', exact: true }).waitFor();
    await page.evaluate(() => { window.nativeShareMode = 'cancel'; });
    await dialog.getByRole('button', { name: '이미지 공유하기', exact: true }).click();
    await dialog.getByRole('status').filter({ hasText: '공유를 취소' }).waitFor();
    assert.equal(await dialog.getByRole('alert').count(), 0, 'Cancelling sharing is not an error');
    await page.evaluate(() => { window.nativeShareMode = 'fail'; });
    await dialog.getByRole('button', { name: '이미지 공유하기', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: 'PNG 저장' }).waitFor();
    assert.ok(await dialog.getByRole('link', { name: 'PNG 저장', exact: true }).isVisible());
    await page.evaluate(() => { window.nativeShareMode = 'success'; });
}
async function assertDesktopSnapshot(name) {
    await page.waitForTimeout(500);
    const expected = await page.locator('.tm-bubble-wrap').evaluate(root => {
        const box = root.getBoundingClientRect();
        return { width: Math.round(box.width), height: Math.round(box.height),
            items: [...root.querySelectorAll('[data-bubble-id]')].map(node => ({ id: node.dataset.bubbleId, left: getComputedStyle(node).left, top: getComputedStyle(node).top })),
            edges: root.querySelectorAll('.tm-constellation-lines line').length,
            workers: window.layoutRequests };
    });
    const callsBefore = apiCalls;
    const source = await page.locator('.tm-bubble-wrap').screenshot();
    const landmarks = await page.locator('.tm-bubble-wrap').evaluate(root => {
        const box = root.getBoundingClientRect();
        return [...root.querySelectorAll('.tm-bubble')].map(node => {
            const rect = node.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
            return { node, x, y };
        }).filter(({ node, x, y }) => x > box.x + 10 && x < box.right - 10 && y > box.y + 10 && y < box.bottom - 10
            && node.contains(document.elementFromPoint(x, y))).slice(0, 14).map(({ x, y }) => ({ x: x - box.x, y: y - box.y }));
    });
    await open();
    assert.equal(await dialog.getByRole('button', { name: '기본 템플릿', exact: true }).getAttribute('aria-pressed'), 'true');
    const framedSize = await image.evaluate(node => [node.naturalWidth, node.naturalHeight]);
    assert.deepEqual(framedSize, [expected.width * 2, expected.height * 2], 'Template overlays the map at its original size');
    const framedPixels = await image.evaluate(async node => {
        await node.decode(); const c = document.createElement('canvas'); c.width = node.naturalWidth; c.height = node.naturalHeight;
        const ctx = c.getContext('2d'); ctx.drawImage(node, 0, 0);
        return [...ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 4, 4).data];
    });
    if (name === 'filtered-zoomed-bubbles') await assertSharedPreview();
    const capturedSvg = await page.evaluate(() => window.mapExportSvg);
    const framedEvent = page.waitForEvent('download');
    await dialog.getByRole('link', { name: 'PNG 저장', exact: true }).click();
    await (await framedEvent).saveAs(`${out}/${name}-framed.png`);
    await page.screenshot({ path: `${out}/${name}-framed-preview.png` });
    await dialog.getByRole('button', { name: '지도만', exact: true }).click();
    await image.waitFor();
    assert.equal(await page.evaluate(() => window.mapExportSvg), capturedSvg, 'Layout options reuse the same capture');
    assert.deepEqual(await image.evaluate(node => [node.naturalWidth, node.naturalHeight]), [expected.width * 2, expected.height * 2]);
    assert.deepEqual(await image.evaluate(async node => {
        await node.decode(); const c = document.createElement('canvas'); c.width = node.naturalWidth; c.height = node.naturalHeight;
        const ctx = c.getContext('2d'); ctx.drawImage(node, 0, 0);
        return [...ctx.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 4, 4).data];
    }), framedPixels, 'The overlay keeps map pixels at their original coordinates');
    const actual = await page.evaluate(() => {
        const svg = new DOMParser().parseFromString(window.mapExportSvg, 'image/svg+xml');
        return { items: [...svg.querySelectorAll('[data-bubble-id]')].map(node => ({ id: node.getAttribute('data-bubble-id'), left: node.style.left, top: node.style.top })),
            edges: svg.querySelectorAll('.tm-constellation-lines line').length,
            controls: svg.querySelectorAll('.tm-overview-nav, .tm-dock-actions, .tm-rec-actions, .tm-group-panel').length,
            workers: window.layoutRequests };
    });
    assert.deepEqual(actual.items, expected.items, 'The camera, zoom, genre filter and all mounted positions are unchanged');
    assert.equal(actual.edges, expected.edges); assert.equal(actual.controls, 0);
    assert.equal(actual.workers, expected.workers, 'Saving never runs another layout');
    assert.equal(apiCalls, callsBefore, 'No enrichment/search or publishing requests');
    if (landmarks.length >= 3) {
        const difference = await page.evaluate(async ({ source, landmarks }) => {
            const decode = async url => { const img = new Image(); img.src = url; await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0); return ctx; };
            const screen = await decode(`data:image/png;base64,${source}`);
            const exported = await decode(document.querySelector('.map-view-export-dialog img').src);
            const errors = landmarks.map(({ x, y }) => {
                const a = screen.getImageData(Math.round(x), Math.round(y), 1, 1).data;
                const b = exported.getImageData(Math.round(x * 2), Math.round(y * 2), 1, 1).data;
                return (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 3;
            });
            return { count: errors.length, close: errors.filter(error => error < 35).length };
        }, { source: source.toString('base64'), landmarks });
        assert.ok(difference.close >= difference.count * .7, 'Album/star colors remain at their on-screen positions');
    }
    const event = page.waitForEvent('download');
    await dialog.getByRole('link', { name: 'PNG 저장', exact: true }).click();
    const download = await event;
    assert.equal(download.suggestedFilename(), 'my-spectra-view.png');
    await download.saveAs(`${out}/${name}.png`);
    const png = await readFile(`${out}/${name}.png`);
    assert.equal(png.readUInt32BE(16), expected.width * 2); assert.equal(png.readUInt32BE(20), expected.height * 2);
    await page.screenshot({ path: `${out}/${name}-preview.png` });
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
}
try {
    await page.goto(`${base}/taste-map?lang=ko`);
    await page.locator('.tm-bubble-item').first().waitFor();
    await assertAnimatedEdges();
    await page.locator('.tm-map-tag-chip[data-region]').first().click();
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: 'zoom in', exact: true }).click();
    await page.waitForTimeout(500);
    await page.mouse.move(1100, 400); await page.mouse.down(); await page.mouse.move(1190, 450, { steps: 8 }); await page.mouse.up();
    await assertDesktopSnapshot('filtered-zoomed-bubbles');
    await page.locator('[data-map-view=constellation]').click();
    await assertDesktopSnapshot('current-constellation');

    // Failure must not silently omit a cover, and retry must recover.
    await page.evaluate(() => {
        const taste = JSON.parse(sessionStorage.getItem('spectra:taste:v5'));
        taste.tracks.forEach(track => { track.coverUrl = '/capture-failure.jpg'; });
        sessionStorage.setItem('spectra:taste:v5', JSON.stringify(taste));
    });
    const cover = '**/capture-failure.jpg';
    await page.route(cover, route => route.abort());
    await page.goto(`${base}/taste-map?lang=ko`);
    await page.locator('.tm-bubble-item').first().waitFor();
    await page.waitForTimeout(700);
    await page.getByRole('button', { name: '현재 지도 공유·내보내기', exact: true }).filter({ visible: true }).click();
    await dialog.getByRole('button', { name: '다시 시도', exact: true }).waitFor({ timeout: 45000 });
    assert.equal(await dialog.getByRole('link').count(), 0);
    await page.unroute(cover);
    await page.route(cover, route => route.fulfill({ path: 'public/demo-covers/currents.jpg', contentType: 'image/jpeg' }));
    await dialog.getByRole('button', { name: '다시 시도', exact: true }).click();
    await image.waitFor({ timeout: 45000 });
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });

    await page.goto(`${base}/?lang=ko`);
    await page.locator('.llp-demo-launch-btn').first().click();
    await page.waitForURL('**/taste-map');
    await page.locator('.is-demo-alive .tm-bubble-item').first().waitFor();
    await assertDesktopSnapshot('current-demo-field');

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/taste-map?lang=en`);
    await page.locator('.public-map-canvas').waitFor();
    await page.getByLabel('More options', { exact: true }).click();
    const size = await page.locator('.public-map-canvas').evaluate(node => { const r = node.getBoundingClientRect(); return [Math.round(r.width) * 2, Math.round(r.height) * 2]; });
    await page.getByRole('button', { name: 'Share or export current map', exact: true }).click();
    await image.waitFor({ timeout: 45000 });
    const framedSize = await image.evaluate(node => [node.naturalWidth, node.naturalHeight]);
    assert.deepEqual(framedSize, size, 'Mobile template also overlays the same view');
    await page.screenshot({ path: `${out}/mobile-framed-preview.png` });
    await dialog.getByRole('button', { name: 'Map only', exact: true }).click();
    await image.waitFor();
    assert.deepEqual(await image.evaluate(node => [node.naturalWidth, node.naturalHeight]), size);
    await page.screenshot({ path: `${out}/mobile-preview.png` });
    await page.evaluate(() => { window.shareSupported = false; });
    await dialog.getByRole('button', { name: 'SPECTRA overlay', exact: true }).click();
    await dialog.getByRole('button', { name: 'Copy image', exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Copy image', exact: true }).click();
    await dialog.getByRole('status').filter({ hasText: 'Image copied' }).waitFor();
    assert.ok(await page.evaluate(async () => {
        const expected = new Uint8Array(await (await fetch(document.querySelector('.map-view-export-dialog img').src)).arrayBuffer());
        const actual = new Uint8Array(await window.copiedImage.arrayBuffer());
        return expected.length === actual.length && expected.every((value, i) => value === actual[i]);
    }), 'Clipboard fallback copies the exact rendered preview');
    await page.evaluate(() => { window.ClipboardItem = undefined; });
    await dialog.getByRole('button', { name: 'Map only', exact: true }).click();
    await image.waitFor();
    await dialog.getByRole('link', { name: 'Save PNG', exact: true }).waitFor();
    assert.equal(await dialog.getByRole('button', { name: 'Copy image', exact: true }).count(), 0);
    assert.ok((await dialog.textContent()).includes('sharing is unavailable'));
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    console.log('Map export passed: animated edge pixels preserved, template overlays original pixels, native sharing sends exact preview with cancellation/failure fallback; pan/zoom/filter positions, cover/star landmarks, failed-cover retry, demo and mobile views preserved.');
} catch (error) {
    await page.screenshot({ path: `${out}/failure.png` });
    console.error(errors, await dialog.textContent().catch(() => 'No dialog'));
    throw error;
} finally { await browser.close(); }
