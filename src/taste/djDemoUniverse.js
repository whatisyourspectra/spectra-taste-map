import { DJ_DEMO_CATALOG, DJ_DEMO_CATALOG_VERSION } from './djAudioCatalog.js';
import { classifyMusicTags } from './musicTags.js';
import { deduplicateTracks } from '../utils/trackIdentity.js';

export const DJ_DEMO_UNIVERSE_ID = 'dj-library';
const hash = value => {
    let h = 2166136261;
    for (const ch of value) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
    return h >>> 0;
};
export function createDjDemoUniverse(catalog, version = 0) {
    const DJ_DEMO_REVISION = `${version}-${hash(JSON.stringify(catalog)).toString(16)}`;

    const artistCounts = new Map();
    for (const track of catalog) {
        if (track.artists && track.artists !== 'Unknown Artist') artistCounts.set(track.artists, (artistCounts.get(track.artists) || 0) + 1);
    }
    const DJ_DEMO_UNIVERSE = {
        id: DJ_DEMO_UNIVERSE_ID,
        name: 'Developer Picks Map',
        koreanName: '개발자 추천 맵',
        badge: 'DEVELOPER PICKS',
        symbol: 'orbit',
        color: '#C084FC',
        summary: '개발자가 고른 하우스·디스코·드럼앤베이스를 들으며 새로운 취향을 발견하는 지도.',
        featuredArtists: [...artistCounts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5).map(([artist]) => artist),
        tracks: catalog,
    };

    // These values arrange an illustrative demo map; they are not measured audio
    // analysis. Genre evidence comes from the file's tags and explicit collection tags.
    function genreProfile(genres) {
        const text = genres.join(' ');
        if (/drum and bass|dubstep|jungle/.test(text)) return { cover:'bass', values:[.46,.9,.72,.04,.4] };
        if (/techno|tech house|electro house/.test(text)) return { cover:'electro', values:[.43,.83,.83,.04,.6] };
        if (/disco|funk/.test(text)) return { cover:'disco', values:[.77,.7,.85,.14,.3] };
        if (/deep house|soulful house/.test(text)) return { cover:'deep', values:[.6,.6,.8,.18,.4] };
        if (/house/.test(text)) return { cover:'house', values:[.64,.76,.83,.08,.4] };
        if (/hip hop|r&b|rap/.test(text)) return { cover:'groove', values:[.55,.62,.76,.22,.12] };
        if (/pop/.test(text)) return { cover:'pop', values:[.67,.68,.76,.2,.06] };
        return { cover:'electro', values:[.55,.65,.72,.16,.35] };
    }

    function getDjDemoTracks() {
        return catalog.map(track => {
            const genres = classifyMusicTags(track.genres).genres;
            const evidence = genres.length ? genres : ['electronic'];
            const profile = genreProfile(evidence);
            const variation = ((hash(track.id) % 1000) / 999 - .5) * .08;
            const [valence, energy, danceability, acousticness, instrumentalness] = profile.values.map(value => Math.round(Math.max(0, Math.min(1, value + variation)) * 100) / 100);
            const coverUrl = track.coverUrl || `/dj-demo-covers/${profile.cover}.svg`;
            return {
                ...track,
                demoUniverseId: DJ_DEMO_UNIVERSE_ID,
                album: track.album || 'DJ Collection',
                coverUrl, albumArt: coverUrl, imageUrl: coverUrl,
                genres: evidence, spotifyGenres: evidence,
                valence, energy, danceability, acousticness, instrumentalness,
                featuresSource: 'local-genres', featureProvenance: 'illustrative-from-file-tags',
                popularity: 50,
            };
        });
    }

    function refreshDjDemoCatalog(data) {
        const privateMap = data?.stats?.demoUniverse === DJ_DEMO_UNIVERSE_ID
            || data?.tracks?.some(track => String(track?.id || '').startsWith('demo-dj-'));
        if (privateMap && !catalog.length) return null;
        if (!data?.tracks?.length || data.stats?.demoUniverse !== DJ_DEMO_UNIVERSE_ID
            || data.stats?.djCatalogRevision === DJ_DEMO_REVISION) return data;
        const tracks = deduplicateTracks([
            ...getDjDemoTracks(),
            ...data.tracks.filter(track => !String(track?.id || '').startsWith('demo-dj-')),
        ]);
        return {
            ...data, tracks,
            stats: {
                ...data.stats, isDemo: true, djCatalogRevision: DJ_DEMO_REVISION,
                fetchedCount: tracks.length, totalAvailable: tracks.length, processedCount: tracks.length,
            },
        };
    }
    return { DJ_DEMO_UNIVERSE, DJ_DEMO_REVISION, getDjDemoTracks, refreshDjDemoCatalog };
}

export const { DJ_DEMO_UNIVERSE, DJ_DEMO_REVISION, getDjDemoTracks, refreshDjDemoCatalog }
    = createDjDemoUniverse(DJ_DEMO_CATALOG, DJ_DEMO_CATALOG_VERSION);
