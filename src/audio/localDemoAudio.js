import { DJ_DEMO_CATALOG } from '../taste/djAudioCatalog.js';
import { songIdentity } from '../utils/trackIdentity.js';

export function createLocalDemoAudio(catalog) {
    const byId = new Map(catalog.map(track => [track.id, track]));
    const bySong = new Map(catalog.map(track => [songIdentity(track), track]));

    // Resolve only curated files. Never use a supplied arbitrary URL or a different
    // song as a fallback for a demo star with no matching recording.
    function getLocalDemoAudio(track) {
        if (!track) return null;
        const isDemo = String(track.id || '').startsWith('demo-');
        const recording = byId.get(track.id) || (isDemo ? bySong.get(songIdentity(track)) : null);
        if (!recording || !/^\/demo-audio\/[a-f0-9]{16,64}\.mp3$/.test(recording.localAudioUrl)
            || !Number.isFinite(recording.durationMs) || recording.durationMs <= 0) return null;
        return { src: recording.localAudioUrl, durationMs: recording.durationMs, mimeType: 'audio/mpeg' };
    }

    function isDjDemoTrack(track) {
        return String(track?.id || '').startsWith('demo-dj-') && byId.has(track.id);
    }

    function getDjPlaybackQueue(tracks, selectedTrack) {
        if (!isDjDemoTrack(selectedTrack)) return selectedTrack ? [selectedTrack] : [];
        const queue = tracks.filter(track => isDjDemoTrack(track) && getLocalDemoAudio(track));
        return queue.some(track => track.id === selectedTrack.id) ? queue : [selectedTrack, ...queue];
    }
    function playbackComponentKey(track) {
        return isDjDemoTrack(track) ? 'dj-library-audio-player' : track?.id;
    }
    return { getLocalDemoAudio, isDjDemoTrack, getDjPlaybackQueue, playbackComponentKey };
}

export const { getLocalDemoAudio, isDjDemoTrack, getDjPlaybackQueue, playbackComponentKey } = createLocalDemoAudio(DJ_DEMO_CATALOG);

// A bounded scan makes an all-failed queue stop rather than retry forever.
export function getNextPlaybackTrack(queue, currentId, direction = 1, { loop = false, failedIds = new Set() } = {}) {
    if (!Array.isArray(queue) || !queue.length || ![1, -1].includes(direction)) return null;
    const index = queue.findIndex(track => track.id === currentId);
    if (index < 0) return null;
    for (let distance = 1; distance <= queue.length; distance++) {
        const nextIndex = index + direction * distance;
        if (!loop && (nextIndex < 0 || nextIndex >= queue.length)) return null;
        const candidate = queue[((nextIndex % queue.length) + queue.length) % queue.length];
        if (!failedIds.has(candidate.id)) return candidate;
    }
    return null;
}
