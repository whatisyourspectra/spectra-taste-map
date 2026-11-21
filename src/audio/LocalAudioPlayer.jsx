import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import './LocalAudioPlayer.css';

const COPY = {
    ko: {
        label: '음악 플레이어', close: '음악 플레이어 닫기', playing: '재생 중', paused: '일시 정지',
        buffering: '불러오는 중', ready: '재생 준비', play: '재생', pause: '일시 정지',
        previous: '이전 곡', next: '다음 곡', seek: '재생 위치 이동', playlist: '재생 목록',
        retry: '다시 시도', error: '이 곡을 불러오지 못했어요.',
        startHint: '재생 버튼을 누르면 음악이 시작돼요.',
    },
    en: {
        label: 'Music player', close: 'Close music player', playing: 'Playing', paused: 'Paused',
        buffering: 'Loading', ready: 'Ready to play', play: 'Play', pause: 'Pause',
        previous: 'Previous track', next: 'Next track', seek: 'Seek playback', playlist: 'Playlist',
        retry: 'Retry', error: 'This song could not be loaded.',
        startHint: 'Press play to start the music.',
    },
};

function formatTime(milliseconds) {
    const seconds = Math.max(0, Math.floor((Number(milliseconds) || 0) / 1000));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function getDuration(audio, fallback) {
    return Number.isFinite(audio?.duration) && audio.duration > 0
        ? audio.duration * 1000 : Math.max(0, Number(fallback) || 0);
}

// Keep the same media element between source changes. A queue owns the order;
// this player reports real media events and never loops or substitutes a song.
const LocalAudioPlayer = forwardRef(function LocalAudioPlayer({
    track, source, nextTrack, trainName, color, lang = 'ko', panelShifted = false,
    embedded = false, autoplayRequested = false, playbackIntent = null, nativeControls = false,
    queuePosition = 0, queueLength = 0, onPlaybackState, onProgress, onEnded,
    onPrevious, onNext, onUnavailable, onClose,
}, ref) {
    const copy = COPY[lang] || COPY.ko;
    const audioRef = useRef(null);
    const sessionRef = useRef(null);
    const callbacksRef = useRef({});
    const stateRef = useRef('idle');
    const continuePlaybackRef = useRef(false);
    const [playbackState, setPlaybackState] = useState('idle');
    const [positionMs, setPositionMs] = useState(0);
    const [durationMs, setDurationMs] = useState(() => Math.max(0, Number(source?.durationMs) || 0));
    const [autoplayBlocked, setAutoplayBlocked] = useState(false);
    const [failure, setFailure] = useState(null);
    const [failedCover, setFailedCover] = useState(null);
    const src = source?.src || '';
    const fallbackDurationMs = Math.max(0, Number(source?.durationMs || track?.durationMs) || 0);

    useLayoutEffect(() => {
        callbacksRef.current = {
            onPlaybackState, onProgress, onEnded, onUnavailable,
            playbackIntent, autoplayRequested, nativeControls, errorMessage: copy.error,
        };
    }, [onPlaybackState, onProgress, onEnded, onUnavailable, playbackIntent, autoplayRequested, nativeControls, copy.error]);

    const publishState = useCallback((state) => {
        if (stateRef.current === state) return;
        stateRef.current = state;
        setPlaybackState(state);
        callbacksRef.current.onPlaybackState?.(state);
    }, []);

    const publishProgress = useCallback(() => {
        const audio = audioRef.current;
        const session = sessionRef.current;
        if (!audio || !session?.active) return;
        const duration = getDuration(audio, session.durationMs);
        const position = Math.max(0, Number(audio.currentTime) || 0) * 1000;
        setPositionMs(position);
        setDurationMs(duration);
        callbacksRef.current.onProgress?.({ positionMs: position, durationMs: duration });
    }, []);

    const reportFailure = useCallback((session, code) => {
        if (!session?.active || sessionRef.current !== session) return;
        session.wantPlay = false;
        continuePlaybackRef.current = false;
        setFailure({ code });
        publishState('error');
        if (session.unavailableReported) return;
        session.unavailableReported = true;
        callbacksRef.current.onUnavailable?.({ code, message: callbacksRef.current.errorMessage });
    }, [publishState]);

    const requestPlay = useCallback(() => {
        const audio = audioRef.current;
        const session = sessionRef.current;
        const options = callbacksRef.current;
        if (!audio || !session?.active || !session.src) return false;
        if (options.playbackIntent === false && !options.nativeControls) return false;
        const attempt = ++session.attempt;
        session.wantPlay = true;
        session.endedReported = false;
        setAutoplayBlocked(false);
        setFailure(null);
        if (audio.ended) audio.currentTime = 0;
        publishState('buffering');
        let result;
        try { result = audio.play(); } catch (error) { result = Promise.reject(error); }
        Promise.resolve(result).catch((error) => {
            if (!session.active || sessionRef.current !== session || session.attempt !== attempt || !session.wantPlay) return;
            if (error?.name === 'AbortError') {
                session.wantPlay = false;
                publishState('paused');
                return;
            }
            if (error?.name === 'NotAllowedError') {
                session.wantPlay = false;
                continuePlaybackRef.current = false;
                setAutoplayBlocked(true);
                publishState('paused');
                return;
            }
            reportFailure(session, error?.name === 'NotSupportedError' ? 'LOCAL_AUDIO_UNSUPPORTED' : 'LOCAL_AUDIO_PLAY_FAILED');
        });
        return true;
    }, [publishState, reportFailure]);

    const pause = useCallback(() => {
        const audio = audioRef.current;
        const session = sessionRef.current;
        if (!audio || !session?.active) return false;
        session.wantPlay = false;
        session.attempt++;
        continuePlaybackRef.current = false;
        audio.pause();
        publishState('paused');
        return true;
    }, [publishState]);

    const toggle = useCallback(() => (
        audioRef.current && !audioRef.current.paused ? pause() : requestPlay()
    ), [pause, requestPlay]);

    const seekTo = useCallback((nextPositionMs) => {
        const audio = audioRef.current;
        const session = sessionRef.current;
        if (!audio || !session?.active) return false;
        const duration = getDuration(audio, session.durationMs);
        if (duration <= 0) return false;
        const bounded = Math.min(duration, Math.max(0, Number(nextPositionMs) || 0));
        try { audio.currentTime = bounded / 1000; } catch { return false; }
        publishProgress();
        return true;
    }, [publishProgress]);

    useImperativeHandle(ref, () => ({
        play: requestPlay, pause, toggle, seekTo,
        getState: () => stateRef.current,
    }), [requestPlay, pause, toggle, seekTo]);

    useLayoutEffect(() => {
        const audio = audioRef.current;
        if (!audio || !src) return undefined;
        const options = callbacksRef.current;
        const session = {
            active: true, src, durationMs: fallbackDurationMs, attempt: 0,
            wantPlay: options.playbackIntent === true
                || (options.playbackIntent === null && (options.autoplayRequested || continuePlaybackRef.current)),
            started: false, unavailableReported: false, endedReported: false,
        };
        sessionRef.current = session;
        setPositionMs(0);
        setDurationMs(fallbackDurationMs);
        setFailure(null);
        setAutoplayBlocked(false);
        const current = () => session.active && sessionRef.current === session;
        const events = {
            loadedmetadata() { if (current()) publishProgress(); },
            durationchange() { if (current()) publishProgress(); },
            timeupdate() { if (current()) publishProgress(); },
            seeked() { if (current()) publishProgress(); },
            play() {
                if (!current()) return;
                const latest = callbacksRef.current;
                if (latest.playbackIntent === false && !latest.nativeControls) { audio.pause(); return; }
                session.wantPlay = true;
                session.endedReported = false;
                publishState('buffering');
            },
            playing() {
                if (!current() || audio.paused) return;
                const latest = callbacksRef.current;
                if (!session.wantPlay || (latest.playbackIntent === false && !latest.nativeControls)) { audio.pause(); return; }
                session.started = true;
                continuePlaybackRef.current = true;
                setAutoplayBlocked(false);
                setFailure(null);
                publishState('playing');
                publishProgress();
            },
            pause() {
                if (!current() || !audio.paused || audio.ended) return;
                // load() can queue the previous source's pause event. It must not
                // cancel a new source's pending play request.
                if (!session.started && session.wantPlay) return;
                session.wantPlay = false;
                continuePlaybackRef.current = false;
                publishState('paused');
            },
            waiting() { if (current() && session.wantPlay) publishState('buffering'); },
            stalled() {
                if (current() && session.wantPlay && !audio.paused && audio.readyState < 3) publishState('buffering');
            },
            canplay() {
                if (current() && !session.wantPlay && !session.started) publishState('cued');
            },
            ended() {
                if (!current() || !audio.ended || session.endedReported) return;
                session.endedReported = true;
                session.wantPlay = false;
                publishProgress();
                publishState('ended');
                callbacksRef.current.onEnded?.();
            },
            error() {
                if (!current() || !audio.error || audio.error.code === 1) return;
                reportFailure(session, `LOCAL_AUDIO_${audio.error.code}`);
            },
        };
        for (const [name, handler] of Object.entries(events)) audio.addEventListener(name, handler);
        audio.preload = 'metadata';
        audio.src = src;
        audio.load();
        if (session.wantPlay) requestPlay();
        else publishState('cued');
        return () => {
            session.active = false;
            session.attempt++;
            for (const [name, handler] of Object.entries(events)) audio.removeEventListener(name, handler);
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
        };
    }, [src, track?.id, fallbackDurationMs, publishProgress, publishState, reportFailure, requestPlay]);

    useEffect(() => {
        if (playbackIntent === false) pause();
        else if (playbackIntent === true && audioRef.current?.paused && stateRef.current !== 'ended') requestPlay();
    }, [playbackIntent, src, pause, requestPlay]);

    const retry = () => {
        const audio = audioRef.current;
        if (!audio || !sessionRef.current?.active) return;
        sessionRef.current.attempt++;
        setFailure(null);
        audio.load();
        requestPlay();
    };
    const stateLabel = playbackState === 'playing' ? copy.playing
        : playbackState === 'buffering' ? copy.buffering
            : playbackState === 'cued' || playbackState === 'idle' ? copy.ready : copy.paused;
    const coverUrl = track?.coverUrl || track?.albumArt || track?.imageUrl;

    return <aside className={`tm2-youtube-player tm2-local-player${panelShifted ? ' panel-shifted' : ''}${embedded ? ' is-embedded' : ''}${nativeControls ? ' has-native-controls' : ''}`}
        aria-label={copy.label} style={{ '--tm2-youtube-accent': color || '#a9b8ff' }}>
        <header><div><span><i /> SPECTRA</span><strong>{trainName || copy.label}</strong></div><button type="button" onClick={onClose} aria-label={copy.close}>×</button></header>
        <div className="tm2-youtube-frame local-audio-stage">
            <div className="local-audio-artwork" aria-hidden="true">
                <span className="local-audio-orbit" />
                {coverUrl && failedCover !== coverUrl
                    ? <img className="local-audio-cover" src={coverUrl} alt="" onError={() => setFailedCover(coverUrl)} />
                    : <span className="local-audio-cover local-audio-cover-fallback">♪</span>}
                <span className={`local-audio-wave${playbackState === 'playing' ? ' is-playing' : ''}`}><i /><i /><i /><i /><i /></span>
            </div>
            <audio ref={audioRef} className="local-audio-element" controls={nativeControls} preload="metadata" aria-label={track?.name || copy.label} />
            {failure && <div className="tm2-youtube-overlay error" role="alert"><span>!</span><strong>{copy.error}</strong><button type="button" onClick={retry}>{copy.retry}</button></div>}
        </div>
        <div className="tm2-youtube-now"><div><span>{stateLabel}</span><strong>{track?.name || '-'}</strong><small>{track?.artists || '-'}</small></div><span className={`tm2-youtube-state state-${playbackState}`} aria-hidden="true"><i /><i /><i /></span></div>
        <div className="tm2-youtube-transport">
            <div className="tm2-youtube-controls">
                <button type="button" onClick={() => positionMs > 3000 ? seekTo(0) : onPrevious?.()} disabled={!onPrevious && positionMs <= 3000} aria-label={copy.previous}>◀◀</button>
                <button type="button" className="primary" onClick={toggle} aria-label={playbackState === 'playing' ? copy.pause : copy.play}>{playbackState === 'playing' ? 'Ⅱ' : '▶'}</button>
                <button type="button" onClick={onNext} disabled={!onNext} aria-label={copy.next}>▶▶</button>
                <span aria-label={copy.playlist}>{Math.max(0, queuePosition)} / {Math.max(0, queueLength)}</span>
            </div>
            <label className="tm2-youtube-progress"><input type="range" min="0" max={Math.max(1, durationMs)} step="250" value={Math.min(positionMs, Math.max(1, durationMs))} disabled={durationMs <= 0} onChange={event => seekTo(event.target.value)} aria-label={copy.seek} style={{ '--tm2-youtube-progress': `${durationMs > 0 ? positionMs / durationMs * 100 : 0}%` }} /><span><time>{formatTime(positionMs)}</time><time>{formatTime(durationMs)}</time></span></label>
        </div>
        {autoplayBlocked && <p className="tm2-youtube-start-hint" role="status">{copy.startHint}</p>}
        {nextTrack && <footer><span>{copy.next}</span><strong>{nextTrack.name}</strong></footer>}
    </aside>;
});

export default LocalAudioPlayer;
