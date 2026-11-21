import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, openSync, closeSync, readSync, statSync } from 'node:fs';
import { DJ_DEMO_CATALOG } from '../src/taste/djAudioCatalog.js';
import { DJ_DEMO_UNIVERSE_ID, createDjDemoUniverse } from '../src/taste/djDemoUniverse.js';
import { getCombinedDemoTracks, refreshDemoCatalog } from '../src/taste/demoUniverses.js';
import { createLocalDemoAudio, getNextPlaybackTrack, getLocalDemoAudio as publicAudio } from '../src/audio/localDemoAudio.js';
import { readLocalDjCatalog } from '../scripts/localDjPlugin.mjs';
import { songIdentity } from '../src/utils/trackIdentity.js';
import { demoTasteStorageKey, persistLocalTaste, loadLocalTaste } from '../src/taste/tasteStorage.js';

const fixture = Array.from({length:3}, (_,i) => ({
    id:`demo-dj-${String(i).padStart(16,'0')}`, name:`Fixture song ${i}`, artists:'Test artist',
    genres:['house'], localAudioUrl:`/demo-audio/${String(i).padStart(16,'0')}.mp3`, durationMs:120000,
}));
const { DJ_DEMO_REVISION, getDjDemoTracks, refreshDjDemoCatalog } = createDjDemoUniverse(fixture, 1);
const { getLocalDemoAudio, getDjPlaybackQueue, isDjDemoTrack, playbackComponentKey } = createLocalDemoAudio(fixture);
const localCatalog = await readLocalDjCatalog(new URL('..',import.meta.url).pathname);

test('public code has no DJ catalog and never resolves private recordings', () => {
    assert.deepEqual(DJ_DEMO_CATALOG, []);
    assert.equal(publicAudio(fixture[0]), null);
});

test('DJ recordings form a separate catalog while all 240 existing demo songs remain', () => {
    assert.equal(getCombinedDemoTracks().length, 240);
    assert.ok(getCombinedDemoTracks().every(track => !track.id.startsWith('demo-dj-')));
    const dj = getDjDemoTracks();
    assert.equal(dj.length, fixture.length);
    assert.equal(dj.length, fixture.length);
    assert.equal(new Set(dj.map(track => track.id)).size, dj.length);
    assert.equal(new Set(dj.map(songIdentity)).size, dj.length);
    assert.ok(!JSON.stringify(DJ_DEMO_CATALOG).includes('/Users/'), 'Do not bundle source filesystem paths');
    for (const track of dj) {
        assert.equal(track.demoUniverseId, DJ_DEMO_UNIVERSE_ID);
        assert.ok(track.genres.length && track.coverUrl);
        assert.equal(track.featuresSource, 'local-genres');
        assert.equal(track.featureProvenance, 'illustrative-from-file-tags');
        assert.ok(getLocalDemoAudio(track));
    }
});

test('optional laptop recordings and artwork remain valid outside public', {skip:!localCatalog}, () => {
    const media = createLocalDemoAudio(localCatalog);
    for (const track of createDjDemoUniverse(localCatalog).getDjDemoTracks()) {
        const source = media.getLocalDemoAudio(track);
        const file = new URL(`../.local/dj-demo/audio/${source.src.slice('/demo-audio/'.length)}`, import.meta.url);
        const cover = new URL(track.coverUrl.startsWith('/demo-audio/')
            ? `../.local/dj-demo/audio/${track.coverUrl.slice('/demo-audio/'.length)}`
            : `../src/taste/djDemoCovers/${track.coverUrl.split('/').pop()}`, import.meta.url);
        assert.ok(existsSync(file), `Missing recording for ${track.artists} / ${track.name}`);
        assert.ok(existsSync(cover), `Missing cover for ${track.name}`);
        assert.ok(source.durationMs > 1000);
        assert.ok(statSync(file).size > 10000);
        const fd = openSync(file, 'r');
        const header = Buffer.alloc(10);
        try { readSync(fd, header, 0, 10, 0); } finally { closeSync(fd); }
        assert.ok(header.subarray(0, 3).toString() === 'ID3' || (header[0] === 0xff && (header[1] & 0xe0) === 0xe0), `${source.src} must contain MP3, including original files disguised as MP3`);
    }
});

test('the resolver never substitutes an unrelated recording or trusts an arbitrary audio URL', () => {
    const recording = fixture[0];
    const demoMatch = { id:'demo-legacy', name:recording.name, artists:recording.artists };
    assert.equal(getLocalDemoAudio(demoMatch)?.src, recording.localAudioUrl);
    assert.equal(getLocalDemoAudio({ ...demoMatch, name:'A different song', localAudioUrl:recording.localAudioUrl }), null);
    assert.equal(getLocalDemoAudio({ ...demoMatch, id:'personal-track' }), null);
    assert.equal(getLocalDemoAudio({ id:'demo-fake', name:'Not in the library', artists:'Unlisted', localAudioUrl:'https://example.com/arbitrary.mp3' }), null);
    assert.equal(getLocalDemoAudio(null), null);
});

test('DJ queues retain the chosen track, wrap, skip unavailable files and stop after all failures', () => {
    const dj = getDjDemoTracks().slice(0, 3);
    const [a,b,c] = dj;
    assert.deepEqual(getDjPlaybackQueue(dj, b), dj);
    assert.equal(getNextPlaybackTrack(dj, b.id, 1).id, c.id);
    assert.equal(getNextPlaybackTrack(dj, c.id, 1), null);
    assert.equal(getNextPlaybackTrack(dj, c.id, 1, {loop:true}).id, a.id);
    assert.equal(getNextPlaybackTrack(dj, a.id, -1, {loop:true}).id, c.id);
    assert.equal(getNextPlaybackTrack(dj, a.id, 1, {loop:true, failedIds:new Set([b.id])}).id, c.id);
    assert.equal(getNextPlaybackTrack(dj, a.id, 1, {loop:true, failedIds:new Set(dj.map(track=>track.id))}), null);
    assert.equal(getNextPlaybackTrack(dj, 'missing', 1, {loop:true}), null);
    assert.equal(getNextPlaybackTrack([a], a.id, 1, {loop:true}), a);
    assert.equal(playbackComponentKey(a), playbackComponentKey(b), 'Use the same media element between local songs');
    const legacy=getCombinedDemoTracks()[0];
    assert.deepEqual(getDjPlaybackQueue(dj, legacy), [legacy]);
    assert.equal(isDjDemoTrack(legacy), false);
});

test('DJ session refresh preserves map and discoveries without mixing in the older catalog', () => {
    const discovery={id:'discovered',name:'New discovery',artists:'Artist'};
    const original={mapId:'dj-map',updatedAt:'2026-11-21',tracks:[fixture[0],discovery],
        stats:{isDemo:true,demoUniverse:DJ_DEMO_UNIVERSE_ID,voyageConstellations:[{id:'saved'}]}};
    const refreshed=refreshDjDemoCatalog(original);
    assert.equal(refreshed.mapId, original.mapId);
    assert.equal(refreshed.updatedAt, original.updatedAt);
    assert.equal(refreshed.tracks.length, fixture.length+1);
    assert.ok(refreshed.tracks.includes(discovery));
    assert.deepEqual(refreshed.stats.voyageConstellations, original.stats.voyageConstellations);
    assert.equal(refreshed.stats.djCatalogRevision, DJ_DEMO_REVISION);
    assert.equal(refreshDjDemoCatalog(refreshed), refreshed);
    assert.equal(refreshDemoCatalog(refreshed), refreshed);
    assert.equal(refreshDjDemoCatalog({tracks:[discovery]}).tracks[0], discovery);
    const values=new Map(),storage={getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
    persistLocalTaste(storage,null,original);
    assert.equal(values.has(demoTasteStorageKey()), false, 'Public code refuses private DJ imports');
    const personal={mapId:'personal',tracks:[discovery]};
    persistLocalTaste(storage,null,personal);
    values.set(demoTasteStorageKey(),JSON.stringify(original));
    assert.equal(loadLocalTaste(storage).mapId,'personal', 'A stale DJ preview must not reopen on a public build');
});
