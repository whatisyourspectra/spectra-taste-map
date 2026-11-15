import { memo, useMemo } from 'react';
import { translate } from '../i18n/translate.js';

function hash01(value) {
    let hash = 0;
    const text = String(value);
    for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
    return (hash % 10_000) / 10_000;
}

const range = (seed, min, max) => min + (max - min) * seed;

// Receive each song's flags rather than the complete hover/selection maps. A
// card, player or neighboring song can update without rebuilding every cover.
function TasteMapBubble({
    node, xPercent, yPercent, bubbleSize, active, showLabel,
    clusterFocused, clusterExpandPulsing, hovered, picked, nowPlaying,
    detailSelected, justAdded, absorbing, spectraBlur, spectraAnchor,
    isConstellationView, constellationCoverZoomed, isDemoUniverse, shareMode,
    isVoyageStar, isVoyageActive, isVoyageDimmed, lang,
    onDragStart, onDragMove, onDragEnd, onTrackClick, onShareToggle,
}) {
    const { track, style } = node;
    const motion = useMemo(() => {
        const group = String(track.artists || track.id).trim().toLowerCase();
        const groupDuration = range(hash01(`${group}:current-duration`), 18, 28);
        const floatDuration = range(hash01(`${track.id}:live-duration`), 7, 12);
        return {
            '--tm-demo-current-duration': `${groupDuration}s`,
            '--tm-demo-current-delay': `${-hash01(`${group}:current-phase`) * groupDuration}s`,
            '--tm-demo-current-x': `${range(hash01(`${group}:current-x`), 6, 11)}px`,
            '--tm-demo-current-y': `${range(hash01(`${group}:current-y`), -10, -5)}px`,
            '--tm-demo-live-duration': `${floatDuration}s`,
            '--tm-demo-live-delay': `${-hash01(`${track.id}:live-phase`) * floatDuration}s`,
            '--tm-demo-live-x': `${range(hash01(`${track.id}:live-x`), 6, 13)}px`,
            '--tm-demo-live-y': `${range(hash01(`${track.id}:live-y`), 5, 11)}px`,
        };
    }, [track.id, track.artists]);
    const shareLabel = translate(picked ? '선택에서 제거' : '선택에 추가', [], lang);
    const draggable = !isConstellationView && !shareMode;
    return (
        <div
            data-bubble-id={track.id}
            className={`tm-bubble-item${isConstellationView ? ' tm-constellation-item' : ''}${constellationCoverZoomed ? ' is-cover-zoom' : ''}${active ? '' : ' muted'}${showLabel || justAdded ? ' show-label' : ''}${justAdded && !absorbing ? ' is-new-addition' : ''}${absorbing ? ' is-absorbing' : ''}${hovered ? ' hovered' : ''}${detailSelected ? ' detail-selected' : ''}${picked ? ' picked' : ''}${nowPlaying ? ' now-playing' : ''}${clusterFocused ? ' cluster-focus' : ''}${clusterExpandPulsing ? ' cluster-expand-pulse' : ''}${spectraBlur ? ' spectra-blur' : ''}${spectraAnchor ? ' spectra-anchor' : ''}${isVoyageStar ? ' tm-voyage-star' : ''}${isVoyageActive ? ' is-voyage-active-star' : ''}${isVoyageDimmed ? ' is-voyage-dimmed' : ''}`}
            onPointerDown={draggable ? event => onDragStart(event, track.id) : undefined}
            onPointerMove={draggable ? onDragMove : undefined}
            onPointerUp={draggable ? onDragEnd : undefined}
            onPointerCancel={draggable ? onDragEnd : undefined}
            style={{
                '--tm-bubble-size': bubbleSize ?? style['--tm-bubble-size'],
                '--tm-bubble-color': style['--tm-bubble-color'],
                '--tm-float-duration': style['--tm-float-duration'],
                '--tm-drift-x': style['--tm-drift-x'],
                '--tm-drift-y': style['--tm-drift-y'],
                '--tm-float-delay': style['--tm-float-delay'],
                ...(isDemoUniverse && !isConstellationView ? motion : {}),
                '--tm-constellation-point-size': `${Math.round(Math.max(7, Math.min(13, 5 + node.size * 0.07)))}px`,
                left: `${xPercent}%`,
                top: `${yPercent}%`,
            }}
        >
            <div className="tm-bubble-float">
                <button
                    type="button"
                    className={`tm-bubble${isConstellationView ? ' tm-constellation-point' : ''}`}
                    onClick={event => {
                        if (!shareMode) {
                            event.stopPropagation();
                            onTrackClick(track);
                        }
                    }}
                    style={isConstellationView ? {
                        backgroundColor: style['--tm-bubble-color'],
                    } : {
                        borderColor: style.borderColor,
                        backgroundImage: style.backgroundImage,
                    }}
                    title={`${track.name} — ${track.artists}`}
                >
                    {!isConstellationView && <div className="tm-bubble-overlay" />}
                    {isConstellationView && track.coverUrl && (
                        <span className="tm-constellation-cover" style={{ backgroundImage: style.backgroundImage }} aria-hidden />
                    )}
                </button>
                {shareMode && (
                    <button
                        className={`tm-bubble-share-select${picked ? ' on' : ''}`}
                        onPointerDown={event => event.stopPropagation()}
                        onPointerUp={event => event.stopPropagation()}
                        onClick={event => {
                            event.stopPropagation();
                            onShareToggle(track);
                        }}
                        title={shareLabel}
                        aria-label={shareLabel}
                    >{picked ? '✓' : '+'}</button>
                )}
                <div className="tm-bubble-label">
                    <div className="tm-bubble-name">{track.name}</div>
                    <div className="tm-bubble-artist">{track.artists}</div>
                </div>
            </div>
        </div>
    );
}

export default memo(TasteMapBubble);
