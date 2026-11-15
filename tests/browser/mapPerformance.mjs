// Local rendering benchmark. No real accounts, search quota or production writes.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { getCombinedDemoTracks } from '../../src/taste/demoUniverses.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://127.0.0.1:5193';
const label = process.env.PERF_LABEL || 'current';
const out = 'output/review/map-performance';
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const deadline = setTimeout(() => { console.error('Benchmark exceeded 120 seconds'); browser.close(); }, 120000);
const catalog = getCombinedDemoTracks();
const results = [];
try {
    for (const count of (process.env.PERF_COUNTS || '2000,5000').split(',').map(Number)) {
        console.log(`Opening ${count}-song fixture…`);
        const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: Number(process.env.PERF_DPR || 1), reducedMotion: 'reduce' });
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route(/\/src\/auth\/supabaseClient\.js(?:\?.*)?$/, route => route.fulfill({ contentType: 'application/javascript', body: 'export const supabase=null;export function finishGoogleLogin(){return Promise.reject();}' }));
        await page.route('**/api/**', route => route.fulfill({ json: { tracks: [] } }));
        const tracks = Array.from({ length: count }, (_, i) => ({ ...catalog[i % catalog.length], id: `performance-${i}`, demoUniverseId: undefined, name: `${catalog[i % catalog.length].name} [${i}]` }));
        await page.addInitScript(tracks => {
            sessionStorage.setItem('spectra:taste:v5', JSON.stringify({ tracks, mapId: `performance-${tracks.length}`, stats: { isDemo: false, totalAvailable: tracks.length, processedCount: tracks.length } }));
            localStorage.setItem('spectra:map-guide:v2:desktop', 'seen');
            window.layoutRequests = 0;
            const Worker = window.Worker;
            window.Worker = class extends Worker {
                constructor(url, options) { super(url, options); this.layout = String(url).includes('bubbleLayoutWorker'); }
                postMessage(data, ...args) { if (this.layout) window.layoutRequests++; return super.postMessage(data, ...args); }
            };
        }, tracks);
        await page.goto(`${base}/taste-map?lang=ko`, { waitUntil: 'domcontentloaded' });
        await page.locator('.tm-bubble-item').first().waitFor();
        console.log('Map ready');
        await page.waitForTimeout(900);
        const mounted = await page.locator('[data-bubble-id]').count();
        const initial = await page.locator('[data-bubble-id]').evaluateAll(items => items.map(node => [node.dataset.bubbleId, node.style.left, node.style.top]));
        const workerCount = await page.evaluate(() => window.layoutRequests);
        const session = await page.context().newCDPSession(page);
        await session.send('Performance.enable');
        await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
        await page.evaluate(() => {
            window.bubbleMutations = 0; window.mapFrames = []; window.lastMapFrame = 0;
            window.mapObserver = new MutationObserver(entries => { window.bubbleMutations += entries.length; });
            window.mapObserver.observe(document.querySelector('.tm-bubble-layer'), { attributes: true, subtree: true });
            const sample = now => { if (window.lastMapFrame) window.mapFrames.push(now - window.lastMapFrame); window.lastMapFrame = now; window.mapRaf = requestAnimationFrame(sample); };
            window.mapRaf = requestAnimationFrame(sample);
        });
        const before = await metrics();
        console.log('Measuring zoom…');
        await page.evaluate(async () => {
            const field = document.querySelector('.tm-bubble-wrap');
            for (let i = 0; i < 16; i++) {
                field.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, clientX: 950, clientY: 470, deltaY: i < 8 ? -14 : 14 }));
                await new Promise(resolve => setTimeout(resolve, 16));
            }
            await new Promise(resolve => setTimeout(resolve, 500));
        });
        const after = await metrics();
        console.log('Zoom finished');
        const sample = await page.evaluate(() => {
            cancelAnimationFrame(window.mapRaf); window.mapObserver.disconnect();
            const frames = window.mapFrames.sort((a, b) => a - b);
            return { mutations: window.bubbleMutations, frameP95: frames[Math.floor(frames.length * .95)], framesOver50ms: frames.filter(ms => ms > 50).length };
        });
        await session.send('Emulation.setCPUThrottlingRate', { rate: 1 });
        assert.equal(await page.evaluate(() => window.layoutRequests), workerCount, 'Wheel zoom must not rebuild the layout');
        const final = await page.locator('[data-bubble-id]').evaluateAll(items => items.map(node => [node.dataset.bubbleId, node.style.left, node.style.top]));
        assert.equal(await page.locator('.tm-bubble-layer').evaluate(node => node.style.transform), '', 'Settled zoom releases its preview');
        assert.equal(await page.locator('.tm-bubble-wrap.camera-moving').count(), 0, 'Idle effects resume after zoom');
        assert.equal(final.length, initial.length, 'Zooming back restores the mounted songs');
        const originalById = new Map(initial.map(([id, x, y]) => [id, [parseFloat(x), parseFloat(y)]]));
        for (const [id, x, y] of final) {
            const original = originalById.get(id);
            assert.ok(original && Math.abs(parseFloat(x) - original[0]) < .1 && Math.abs(parseFloat(y) - original[1]) < .1, 'Zoom round trip must preserve map positions');
        }
        // Drag remains a compositor-only preview; the final camera is committed on release.
        const field = page.locator('.tm-bubble-layer');
        await page.locator('.tm-bubble-wrap').evaluate(node => node.dispatchEvent(new WheelEvent('wheel', {
            bubbles: true, cancelable: true, clientX: 950, clientY: 470, deltaY: -2,
        })));
        await field.dispatchEvent('pointerdown', { pointerId: 7, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 720, clientY: 500 });
        await field.dispatchEvent('pointermove', { pointerId: 7, pointerType: 'mouse', buttons: 1, isPrimary: true, clientX: 800, clientY: 520 });
        await page.waitForTimeout(60);
        await field.dispatchEvent('pointerup', { pointerId: 7, pointerType: 'mouse', button: 0, isPrimary: true, clientX: 800, clientY: 520 });
        await page.waitForTimeout(400); // The map suppresses accidental clicks for350ms after dragging.
        const target = page.locator('.tm-bubble-item .tm-bubble').first();
        await target.focus(); await page.keyboard.press('Enter');
        await page.locator('.ccp-track-name').waitFor();
        assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('spectra:taste:v5')).tracks.length), count);
        assert.deepEqual(errors, []);
        await page.screenshot({ path: `${out}/${label}-${count}.png` });
        const row = { count, mounted, ...sample, taskMs: (after.TaskDuration - before.TaskDuration) * 1000,
            scriptMs: (after.ScriptDuration - before.ScriptDuration) * 1000, layoutMs: (after.LayoutDuration - before.LayoutDuration) * 1000,
            styleMs: (after.RecalcStyleDuration - before.RecalcStyleDuration) * 1000 };
        results.push(row); console.log(JSON.stringify(row));
        if (count === 2000) {
            // A view switch can interrupt a wheel burst before its trailing commit.
            await page.evaluate(() => {
                document.querySelector('.tm-bubble-wrap').dispatchEvent(new WheelEvent('wheel', {
                    bubbles: true, cancelable: true, clientX: 950, clientY: 470, deltaY: -2,
                }));
                document.querySelector('[data-map-view=constellation]').click();
            });
            await page.locator('.tm-constellation-item').first().waitFor();
            await page.waitForTimeout(250);
            assert.equal(await field.evaluate(node => node.style.transform), '', 'Switching views clears unfinished previews');
            await page.locator('[data-map-view=spotify]').click();
            await page.locator('.tm-bubble-item:not(.tm-constellation-item)').first().waitFor();
            assert.equal(await page.evaluate(() => JSON.parse(sessionStorage.getItem('spectra:taste:v5')).tracks.length), count);
        }
        await page.close();
    }
    await writeFile(`${out}/${label}.json`, JSON.stringify(results, null, 2));
} finally { clearTimeout(deadline); await browser.close(); }
