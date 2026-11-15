import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { getCombinedDemoTracks } from '../../src/taste/demoUniverses.js';
import { DEFAULT_EXHIBITION_MAC_NAME } from '../../src/components/exhibitionGuideModel.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://127.0.0.1:5192';
const out = 'output/review/exhibition-guide';
await mkdir(out, { recursive: true });
const server = process.env.START_VITE === '1' ? spawn(process.execPath,
    ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', new URL(base).port, '--strictPort'], { stdio: 'ignore' }) : null;
let browser;
try {
    if (server) {
        let ready = false;
        for (let i = 0; i < 80; i++) {
            if (server.exitCode !== null) throw new Error('Temporary Vite server exited');
            try { ready = (await fetch(base)).ok; } catch { /* Startup. */ }
            if (ready) break;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        assert.ok(ready);
    }
    browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
    const tracks = getCombinedDemoTracks();
    const setup = async (context, demo = true) => {
        await context.route(/\/src\/auth\/supabaseClient\.js(?:\?.*)?$/, route => route.fulfill({ contentType: 'application/javascript', body: 'export const supabase=null;export function finishGoogleLogin(){return Promise.reject();}' }));
        await context.route('**/api/**', route => route.fulfill({ json: { tracks: [] } }));
        await context.route('https://www.tunemymusic.com/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Export link fixture. No account authorization.</p>' }));
        await context.addInitScript(({ tracks, demo }) => {
            localStorage.setItem('spectra:map-guide:v2:desktop', 'seen');
            const library = demo ? tracks : tracks.map((track, i) => ({ ...track, id: `personal-${i}`, demoUniverseId: undefined }));
            sessionStorage.setItem(demo ? 'spectra:taste:v5:demo:guest' : 'spectra:taste:v5', JSON.stringify({
                tracks: library, mapId: demo ? 'exhibition-demo' : 'exhibition-personal', stats: { isDemo: demo },
            }));
        }, { tracks, demo });
    };
    const services = [['Spotify', 'spotify-to-file'], ['Apple Music', 'apple-music-to-file'], ['YouTube Music', 'youtube-music-to-file']];
    for (const lang of ['ko', 'en']) for (const width of [1440, 390, 320]) {
        const en = lang === 'en';
        const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
        await setup(context);
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(`${base}/taste-map?lang=${lang}`);
        const entry = page.locator('.exhibition-guide-entry');
        await entry.waitFor();
        const entryBounds = await entry.boundingBox();
        assert.ok(entryBounds.y > 600 && entryBounds.x >= 0 && entryBounds.x + entryBounds.width <= width, 'Demo entry is at the bottom and fits the viewport');
        await entry.click();
        const dialog = page.locator('.exhibition-guide-dialog');
        await dialog.waitFor();
        assert.equal(await dialog.locator('.exhibition-guide-steps > li').count(), 4);
        assert.equal((await dialog.locator('.exhibition-guide-receiver strong').innerText()).trim(), DEFAULT_EXHIBITION_MAC_NAME);
        for (const [label, path] of services) {
            await dialog.getByRole('button', { name: label, exact: true }).click();
            const expected = `https://www.tunemymusic.com/${en ? '' : 'ko/'}transfer/${path}`;
            await page.waitForFunction(url => document.querySelector('.exhibition-guide-qr img')?.dataset.exportUrl === url, expected);
            assert.equal(await dialog.locator('.exhibition-guide-export-link').getAttribute('href'), expected);
            if (width > 900) assert.ok(await dialog.locator('.exhibition-guide-qr img').isVisible());
            else {
                assert.equal(await dialog.locator('.exhibition-guide-qr img').isVisible(), false, 'A phone gets a direct link instead of having to scan itself');
                const popupEvent = page.waitForEvent('popup');
                await dialog.locator('.exhibition-guide-export-link').click();
                const popup = await popupEvent;
                await popup.waitForURL(expected);
                assert.equal(popup.url(), expected);
                await popup.close();
            }
        }
        for (const details of await dialog.locator('.exhibition-guide-help > details').all()) await details.locator('summary').click();
        assert.ok((await dialog.innerText()).includes('Android'));
        if (en) assert.equal(/[가-힣]/.test(await dialog.innerText()), false, 'The whole guide follows English mode');
        assert.equal(await dialog.locator('.exhibition-guide-import').isVisible(), width > 900,
            'The phone must not pretend it can upload directly into the exhibition Mac');
        const bounds = await dialog.boundingBox();
        assert.ok(bounds.x >= 0 && bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 900);
        assert.ok(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'No horizontal overflow');
        await dialog.evaluate(node => { node.scrollTop = 0; });
        await page.screenshot({ path: `${out}/${lang}-${width}.png` });
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert.ok(await entry.evaluate(node => document.activeElement === node), 'Closing restores focus to the demo action');
        await entry.click();
        assert.equal(await dialog.getByRole('button', { name: 'YouTube Music', exact: true }).getAttribute('aria-pressed'), 'true', 'Service choice survives reopening');
        if (width > 900) {
            await page.setViewportSize({ width: 1024, height: 640 });
            const short = await dialog.boundingBox();
            assert.ok(short.y >= 0 && short.y + short.height <= 640);
            await dialog.locator('.exhibition-guide-import').click();
            await page.waitForURL(url => url.pathname === '/' && url.hash === '#import');
            const chooserEvent = page.waitForEvent('filechooser');
            await page.locator('.llp-dropzone').click();
            await (await chooserEvent).setFiles({ name: 'received-playlist.txt', mimeType: 'text/plain', buffer: Buffer.from('Frank Ocean - Nights\nBeach House - Space Song') });
            await page.getByRole('button', { name: en ? 'Create my map with 2 songs' : '2곡으로 나의 taste맵 생성하기', exact: true }).waitFor();
        }
        assert.deepEqual(errors, []);
        console.log(`${lang} ${width}px: four-step guide, actual receiver, three QR/direct export links, help, keyboard focus and handoff passed.`);
        await context.close();
    }
    const personal = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await setup(personal, false);
    const personalPage = await personal.newPage();
    await personalPage.goto(`${base}/taste-map?lang=ko`);
    await personalPage.locator('.tm-bubble-item').first().waitFor();
    assert.equal(await personalPage.locator('.exhibition-guide-entry').count(), 0, 'Personal maps stay free of exhibition-only UI');
    await personal.close();
} finally {
    if (browser) await browser.close();
    if (server) { server.kill('SIGTERM'); await new Promise(resolve => { if (server.exitCode !== null) resolve(); else server.once('exit', resolve); }); }
}
