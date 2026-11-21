// Verify the original idle invitation alongside the real DJ audio controls.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://127.0.0.1:5173';
const output = 'output/review/branch-ui-parity';
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const reports = [];
const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
try {
    for (const width of [1440, 390, 320]) {
        const context = await browser.newContext({ viewport: { width, height: width > 900 ? 960 : 844 }, reducedMotion: 'reduce' });
        context.setDefaultTimeout(15000);
        await context.addInitScript(() => localStorage.setItem('spectra:map-guide:v2:desktop', 'seen'));
        await context.route(/\/src\/auth\/supabaseClient\.js(?:\?.*)?$/, route => route.fulfill({ contentType: 'application/javascript', body: 'export const supabase=null;export function finishGoogleLogin(){return Promise.reject();}' }));
        await context.route('**/api/**', route => route.fulfill({ json: { tracks: [] } }));
        await context.route('https://**/*', route => route.abort());
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.clock.install();
        await page.goto(`${base}/?lang=ko#demo`);
        await page.getByTestId('dj-demo-launch').click();
        const player = page.locator('.tm2-local-player');
        await page.waitForFunction(() => document.querySelector('.tm2-local-player audio')?.duration > 0);
        if (await player.locator('audio').evaluate(audio => audio.paused)) await player.locator('button.primary').click();
        await page.waitForFunction(() => document.querySelector('.tm2-local-player audio')?.currentTime > .1);
        const previous = await player.locator('audio').evaluate(audio => {
            window.idleAudio = audio;
            return { src: audio.currentSrc, time: audio.currentTime };
        });
        if (width < 901) {
            const entry = await page.locator('.exhibition-guide-entry').boundingBox();
            for (const selector of ['.public-map-welcome-heading', '.public-map-peek-tracks']) {
                const track = await page.locator(selector).boundingBox();
                assert.ok(!overlaps(track, entry), 'The bottom action must not cover the song panel');
            }
        }
        await page.screenshot({ path: `${output}/ko-${width}-playing-recommended.png` });
        await page.clock.fastForward(46000);
        const invite = page.locator('.demo-map-invite');
        await invite.locator('.demo-invite-qr img').waitFor();
        assert.ok(await player.locator('audio').evaluate((audio, previous) => audio === window.idleAudio && !audio.paused && audio.currentSrc === previous.src && audio.currentTime >= previous.time, previous), 'The idle QR must preserve the same playing audio');
        const bounds = {
            invite: await invite.boundingBox(),
            player: await page.locator(width > 900 ? '.tm-playback-dock' : '.mtm-dj-dock').boundingBox(),
            entry: await page.locator('.exhibition-guide-entry').boundingBox(),
        };
        assert.ok(!overlaps(bounds.invite, bounds.player), 'QR must not cover audio controls');
        assert.ok(!overlaps(bounds.entry, bounds.player), 'The original bottom action must stay clear of audio controls');
        assert.ok(!overlaps(bounds.entry, bounds.invite), 'The bottom action must stay clear of the QR');
        await page.screenshot({ path: `${output}/ko-${width}-idle-recommended.png` });
        await player.locator('button.primary').click();
        assert.equal(await player.locator('audio').evaluate(audio => audio.paused), true, 'The visible player remains operable while QR is shown');
        await invite.locator('.demo-invite-create').click();
        await page.waitForURL(url => url.pathname === '/' && url.hash === '#import');
        await page.locator('#import .llp-dropzone').waitFor();
        assert.ok(await page.evaluate(() => window.idleAudio.paused));
        assert.deepEqual(errors, []);
        reports.push({ width, idleQr: true, uninterruptedPlayback: true, accessiblePlayer: true, personalImport: true, bounds, errors });
        console.log(`${width}px: developer map idle QR, uninterrupted MP3, unobstructed controls and actual import navigation passed`);
        await context.close();
    }
    await writeFile(`${output}/idle-report.json`, JSON.stringify(reports, null, 2));
} finally { await browser.close(); }
