// Run against Vite with PLAYWRIGHT_MODULE, optional CHROMIUM_EXECUTABLE and BASE_URL.
// The first case decodes the real DJ MP3 files; the remaining cases control media
// events to exercise rejection, pause and source-change races deterministically.
import assert from 'node:assert/strict';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://127.0.0.1:5173';
const source = await (await fetch(`${base}/src/main.jsx`)).text();
const react = source.match(/from "([^"]*\/react\.js[^"]*)"/)?.[1];
const dom = source.match(/from "([^"]*\/react-dom_client\.js[^"]*)"/)?.[1];
assert.ok(react && dom, 'Use the application’s Vite React imports');

const harness = `import React from ${JSON.stringify(react)};
import ReactDOM from ${JSON.stringify(dom)};
import Player from '/src/pages/MetroYouTubePlayer.jsx';
import {getDjDemoTracks} from '/src/taste/djDemoUniverse.js';
import '/src/pages/TasteMapMetroStudio.css';
const tracks=getDjDemoTracks().slice(0,3);
if(tracks.length<3)throw new Error('Prepare at least three DJ demo recordings before running playback tests.');
window.mediaTracks=tracks;
window.playbackEvents={states:[],progress:[],ended:[],unavailable:[]};
const initial=new URLSearchParams(location.search).get('mediaCase');
function Harness(){
 const [index,setIndex]=React.useState(0);
 const [options,setOptions]=React.useState({autoplayRequested:initial!=='real',playbackIntent:initial==='controlled'?false:null,nativeControls:false});
 const player=React.useRef(null);
 const track=tracks[index];
 window.mediaPlayer=player;
 window.mediaTrackId=track.id;
 window.renderMediaTrack=(next,nextOptions)=>{if(nextOptions)setOptions(value=>({...value,...nextOptions}));setIndex(next);};
 window.setMediaOptions=next=>setOptions(value=>({...value,...next}));
 return React.createElement(Player,{
  ref:player,track,nextTrack:tracks[(index+1)%tracks.length],lang:'en',trainName:'DJ Collection',embedded:true,
  ...options,queuePosition:index+1,queueLength:tracks.length,
  onPlaybackState:state=>window.playbackEvents.states.push({id:track.id,state}),
  onProgress:progress=>window.playbackEvents.progress.push({id:track.id,...progress}),
  onEnded:()=>{window.playbackEvents.ended.push(track.id);setIndex(value=>(value+1)%tracks.length);},
  onNext:()=>setIndex(value=>(value+1)%tracks.length),
  onPrevious:()=>setIndex(value=>(value-1+tracks.length)%tracks.length),
  onUnavailable:error=>window.playbackEvents.unavailable.push({id:track.id,...error}),
 });
}
ReactDOM.createRoot(document.getElementById('root')).render(React.createElement(Harness));`;

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE || undefined });
const forbiddenRequests = [];
const errors = [];
const timeout = 20000;

async function createPage(mediaCase, mocked = false, mode = 'allowed') {
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
    page.on('pageerror', error => errors.push(`${mediaCase}: ${error.message}`));
    page.on('request', request => {
        if (/youtube(?:-nocookie)?\.com|\/api\/youtube\/|googleapis\.com\/youtube\//.test(request.url())) forbiddenRequests.push(request.url());
    });
    await page.route('**/src/main.jsx*', route => route.fulfill({ contentType: 'application/javascript', body: harness }));
    if (mocked) await installMediaMock(page, mode);
    await page.goto(`${base}/?mediaCase=${mediaCase}`);
    await page.locator('.tm2-local-player audio').waitFor({ state: 'attached', timeout });
    await page.evaluate(() => { window.originalMediaElement = document.querySelector('audio'); });
    return page;
}

async function waitForState(page, state) {
    await page.waitForFunction(expected => window.mediaPlayer?.current?.getState() === expected, state, { timeout });
}

async function installMediaMock(page, mode) {
    await page.addInitScript(initialMode => {
        const states = new WeakMap();
        const read = audio => {
            if (!states.has(audio)) states.set(audio, { paused: true, ended: false, currentTime: 0, duration: 180, readyState: 1, error: null, src: '' });
            return states.get(audio);
        };
        const mock = window.mediaMock = { mode: initialMode, playCalls: 0, pending: [], read };
        for (const key of ['paused', 'ended', 'duration', 'readyState', 'error', 'src']) {
            Object.defineProperty(HTMLMediaElement.prototype, key, {
                configurable: true,
                get() { return read(this)[key]; },
                set(value) { read(this)[key] = value; },
            });
        }
        Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
            configurable: true,
            get() { return read(this).currentTime; },
            set(value) { read(this).currentTime = Number(value); this.dispatchEvent(new Event('timeupdate')); },
        });
        HTMLMediaElement.prototype.load = function () {
            Object.assign(read(this), { paused: true, ended: false, currentTime: 0, readyState: 1, error: null });
            queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')));
        };
        HTMLMediaElement.prototype.pause = function () {
            const state = read(this);
            if (state.paused) return;
            state.paused = true;
            queueMicrotask(() => this.dispatchEvent(new Event('pause')));
        };
        HTMLMediaElement.prototype.play = function () {
            mock.playCalls++;
            if (mock.mode === 'blocked') return Promise.reject(new DOMException('A user gesture is required.', 'NotAllowedError'));
            if (mock.mode === 'deferred') return new Promise((resolve, reject) => mock.pending.push({ resolve, reject }));
            const state = read(this);
            state.paused = false;
            state.ended = false;
            this.dispatchEvent(new Event('play'));
            queueMicrotask(() => { if (!read(this).paused) this.dispatchEvent(new Event('playing')); });
            return Promise.resolve();
        };
        mock.error = audio => { read(audio).error = { code: 3 }; audio.dispatchEvent(new Event('error')); };
        mock.end = audio => { read(audio).ended = true; read(audio).paused = true; audio.dispatchEvent(new Event('ended')); };
    }, mode);
}

try {
    const real = await createPage('real');
    await real.waitForFunction(() => document.querySelector('audio').readyState >= 1 && Number.isFinite(document.querySelector('audio').duration), null, { timeout });
    const before = await real.locator('audio').evaluate(audio => ({ src: audio.currentSrc, preload: audio.preload, time: audio.currentTime, paused: audio.paused }));
    assert.match(before.src, /\/demo-audio\/[a-f0-9]+\.mp3$/);
    assert.equal(before.preload, 'metadata');
    assert.equal(before.paused, true, 'Opening a paused player must not start music');
    await real.getByRole('button', { name: 'Play', exact: true }).click();
    await waitForState(real, 'playing');
    await real.waitForFunction(() => document.querySelector('audio').currentTime > .25, null, { timeout });
    assert.ok(await real.evaluate(() => window.playbackEvents.progress.some(progress => progress.positionMs > 0)), 'Actual MP3 playback publishes progress');
    assert.equal(await real.evaluate(() => window.mediaPlayer.current.seekTo(12000)), true);
    await real.waitForFunction(() => document.querySelector('audio').currentTime >= 11.9, null, { timeout });
    await real.getByRole('button', { name: 'Pause', exact: true }).click();
    await waitForState(real, 'paused');
    const pausedAt = await real.locator('audio').evaluate(audio => audio.currentTime);
    await real.waitForTimeout(400);
    assert.ok(Math.abs(await real.locator('audio').evaluate(audio => audio.currentTime) - pausedAt) < .1, 'Pause stops real playback time');
    await real.getByRole('button', { name: 'Play', exact: true }).click();
    await waitForState(real, 'playing');
    await real.getByRole('button', { name: 'Next track', exact: true }).click();
    await real.waitForFunction(() => window.mediaTrackId === window.mediaTracks[1].id, null, { timeout });
    await waitForState(real, 'playing');
    assert.equal(await real.evaluate(() => document.querySelector('audio') === window.originalMediaElement), true, 'Queue changes reuse the same audio element');
    await real.waitForFunction(() => document.querySelector('audio').readyState >= 1 && Number.isFinite(document.querySelector('audio').duration), null, { timeout });
    await real.locator('audio').evaluate(audio => { audio.currentTime = Math.max(0, audio.duration - .15); });
    await real.waitForFunction(() => window.playbackEvents.ended.length === 1 && window.mediaTrackId === window.mediaTracks[2].id, null, { timeout });
    await waitForState(real, 'playing');
    assert.equal(await real.evaluate(() => document.querySelector('audio') === window.originalMediaElement), true);
    await real.evaluate(() => window.setMediaOptions({ nativeControls: true }));
    await real.locator('audio').waitFor({ state: 'visible', timeout });
    assert.equal(await real.locator('audio').isVisible(), true, 'Native controls remain usable when an embedding view hides the custom transport');
    assert.equal(await real.locator('audio').evaluate(audio => audio.controls), true);
    assert.deepEqual(await real.evaluate(() => window.playbackEvents.unavailable), []);
    await real.close();

    const controlled = await createPage('controlled', true);
    await waitForState(controlled, 'paused');
    assert.equal(await controlled.evaluate(() => window.mediaMock.playCalls), 0, 'An explicit pause overrides autoplayRequested');
    assert.equal(await controlled.evaluate(() => window.mediaPlayer.current.play()), false, 'Imperative autoplay cannot override a controlled pause');
    await controlled.evaluate(() => window.setMediaOptions({ playbackIntent: true }));
    await waitForState(controlled, 'playing');
    await controlled.evaluate(() => window.setMediaOptions({ playbackIntent: false }));
    await waitForState(controlled, 'paused');
    const playCalls = await controlled.evaluate(() => window.mediaMock.playCalls);
    await controlled.evaluate(() => window.renderMediaTrack(1));
    await controlled.waitForFunction(() => window.mediaTrackId === window.mediaTracks[1].id, null, { timeout });
    assert.equal(await controlled.evaluate(() => window.mediaMock.playCalls), playCalls, 'A new source stays paused while playbackIntent is false');
    assert.equal(await controlled.locator('audio').evaluate(audio => audio.paused), true);
    await controlled.close();

    const blocked = await createPage('blocked', true, 'blocked');
    await waitForState(blocked, 'paused');
    await blocked.getByText('Press play to start the music.', { exact: true }).waitFor();
    assert.equal(await blocked.evaluate(() => window.playbackEvents.unavailable.length), 0, 'A browser autoplay restriction is not a failed recording');
    await blocked.evaluate(() => { window.mediaMock.mode = 'allowed'; });
    await blocked.getByRole('button', { name: 'Play', exact: true }).click();
    await waitForState(blocked, 'playing');
    assert.equal(await blocked.evaluate(() => window.playbackEvents.unavailable.length), 0);
    await blocked.close();

    const races = await createPage('races', true);
    await waitForState(races, 'playing');
    await races.evaluate(() => {
        const audio = document.querySelector('audio');
        window.mediaMock.error(audio);
        window.mediaMock.error(audio);
    });
    await waitForState(races, 'error');
    assert.equal(await races.evaluate(() => window.playbackEvents.unavailable.length), 1, 'A broken recording is reported once, even when error events repeat');
    await races.evaluate(() => window.renderMediaTrack(1));
    await waitForState(races, 'playing');
    await races.locator('audio').evaluate(audio => audio.dispatchEvent(new Event('ended')));
    assert.equal(await races.evaluate(() => window.playbackEvents.ended.length), 0, 'A stale ended event cannot skip a new source that has not ended');
    assert.equal(await races.evaluate(() => window.mediaTrackId === window.mediaTracks[1].id), true);
    await races.evaluate(() => window.mediaMock.end(document.querySelector('audio')));
    await races.waitForFunction(() => window.playbackEvents.ended.length === 1 && window.mediaTrackId === window.mediaTracks[2].id, null, { timeout });
    await waitForState(races, 'playing');
    await races.evaluate(() => { window.mediaMock.mode = 'deferred'; window.renderMediaTrack(0); });
    await races.waitForFunction(() => window.mediaMock.pending.length > 0, null, { timeout });
    await races.evaluate(() => { window.mediaMock.mode = 'allowed'; window.renderMediaTrack(1); });
    await waitForState(races, 'playing');
    await races.evaluate(() => { for (const pending of window.mediaMock.pending) pending.reject(new Error('An old source failed after a new source started.')); });
    await races.waitForTimeout(50);
    assert.equal(await races.evaluate(() => window.playbackEvents.unavailable.length), 1, 'Rejected play promises from an old source cannot fail its replacement');
    assert.equal(await races.evaluate(() => window.mediaPlayer.current.getState()), 'playing');
    assert.equal(await races.evaluate(() => document.querySelector('audio') === window.originalMediaElement), true);
    await races.close();

    assert.deepEqual(forbiddenRequests, [], 'Local DJ playback must not load YouTube or call its search API');
    assert.deepEqual(errors, []);
    console.log('Real DJ MP3 playback, seek, pause, source reuse, automatic next song, native controls, pause intent, autoplay recovery and stale-event handling passed without YouTube requests.');
} finally {
    await browser.close();
}
