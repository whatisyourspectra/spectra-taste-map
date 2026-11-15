import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { createMapViewPng, mapViewSize } from './captureMapView.js';
import { frameMapView, mapTemplateLayout } from './mapViewTemplate.js';
import './SpectraShareDialog.css';
import './MapViewExport.css';

function MapViewDialog({ snapshot, onClose }) {
    const en = snapshot.lang === 'en';
    const id = useId(), dialog = useRef(null);
    const [attempt, setAttempt] = useState(0);
    const [capture, setCapture] = useState(null);
    const [mode, setMode] = useState('template');
    const [result, setResult] = useState(null);
    const [failure, setFailure] = useState(false);
    const [exporting, setExporting] = useState(null);
    const [feedback, setFeedback] = useState(null);
    const exportLock = useRef(false);
    const ready = result?.mode === mode && result?.capture === capture;
    const dimensions = mode === 'template' ? mapTemplateLayout(snapshot.outputWidth, snapshot.outputHeight)
        : { width: snapshot.outputWidth, height: snapshot.outputHeight };
    useEffect(() => { dialog.current.showModal(); }, []);
    useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => { setFailure(true); controller.abort(); }, 30000);
        createMapViewPng(snapshot.element, { signal: controller.signal }).then(image => {
            if (controller.signal.aborted) return;
            clearTimeout(timer);
            setCapture(image);
        }).catch(error => {
            if (controller.signal.aborted || error.name === 'AbortError') return;
            clearTimeout(timer); setFailure(true); controller.abort();
        });
        return () => { clearTimeout(timer); controller.abort(); };
    }, [snapshot, attempt]);
    useEffect(() => {
        if (!capture) return;
        let disposed = false, url;
        const generate = mode === 'template' ? frameMapView(capture, { lang: snapshot.lang }) : Promise.resolve(capture);
        generate.then(image => {
            if (disposed) return;
            url = URL.createObjectURL(image.blob);
            const file = new File([image.blob], 'my-spectra-view.png', { type: 'image/png' });
            setResult({ ...image, url, file, mode, capture });
        }).catch(() => { if (!disposed) setFailure(true); });
        return () => { disposed = true; if (url) URL.revokeObjectURL(url); };
    }, [capture, mode, snapshot.lang]);
    let canShare = false;
    try { canShare = Boolean(ready && navigator.share && navigator.canShare?.({ files: [result.file] })); } catch { /* Download stays available. */ }
    const canCopy = Boolean(ready && window.isSecureContext && navigator.clipboard?.write && window.ClipboardItem);
    const exportImage = async action => {
        if (!ready || exportLock.current) return;
        exportLock.current = true;
        setExporting(action); setFeedback(null);
        try {
            // The prepared File/Blob keeps the native API call in this click's activation.
            if (action === 'share') await navigator.share({ files: [result.file] });
            else await navigator.clipboard.write([new ClipboardItem({ 'image/png': result.blob })]);
            setFeedback({ message: action === 'share'
                ? (en ? 'Image handed to your share sheet.' : '이미지를 기기의 공유 창으로 전달했어요.')
                : (en ? 'Image copied. Paste it into your app.' : '이미지를 복사했어요. 원하는 앱에 붙여넣어 보세요.') });
        } catch (error) {
            if (error.name === 'AbortError') setFeedback({ message: en ? 'Sharing cancelled.' : '공유를 취소했어요.' });
            else setFeedback({ error: true, message: en ? 'Could not export the image. You can still save the PNG.' : '이미지를 내보내지 못했어요. PNG 저장을 이용해 주세요.' });
        } finally { exportLock.current = false; setExporting(null); }
    };
    const close = () => dialog.current.close();
    return <dialog ref={dialog} className="spectra-share-dialog map-view-export-dialog" aria-labelledby={`${id}-title`} onClose={onClose}
        onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
        onClick={event => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) close();
        }}>
        <header className="spectra-share-heading"><div><h2 id={`${id}-title`}>{en ? 'Share & export current map' : '현재 지도 공유·내보내기'}</h2></div><button type="button" autoFocus onClick={close} aria-label={en ? 'Close map export' : '지도 내보내기 닫기'}>×</button></header>
        <p className="spectra-share-description">{en ? 'Keep your current view. Overlay the SPECTRA template, then share or save the image.' : '현재 구도 위에 SPECTRA 템플릿을 얹어, 이미지로 공유하거나 저장하세요.'}<br /><span>{ready ? `${result.width} × ${result.height}` : `${dimensions.width} × ${dimensions.height}`} px · PNG</span></p>
        <div className="spectra-share-styles" role="group" aria-label={en ? 'Image layout' : '이미지 구성'}>
            {[["template", en ? 'SPECTRA overlay' : '기본 템플릿'], ["map", en ? 'Map only' : '지도만']].map(([key, label]) => <button key={key} type="button" aria-pressed={mode === key} disabled={!capture || Boolean(exporting)} onClick={() => {
                if (key === mode) return;
                setResult(null); setFailure(false); setFeedback(null); setMode(key);
            }}>{label}</button>)}
        </div>
        <div className="spectra-share-body"><div className="spectra-share-preview" aria-busy={!ready && !failure}>
            {ready ? <img src={result.url} alt={en ? 'Current map PNG preview' : '현재 지도 PNG 미리보기'} />
                : <div className="spectra-share-placeholder" role={failure ? 'alert' : 'status'}>{failure
                    ? <p>{en ? 'Could not load all map images. Please try again.' : '지도 이미지를 모두 불러오지 못했어요. 다시 시도해 주세요.'}</p>
                    : <><span className="spectra-share-spinner" aria-hidden="true" /><p>{en ? 'Capturing the current view…' : '현재 지도를 이미지로 담고 있어요…'}</p></>}</div>}
        </div></div>
        <footer className="spectra-share-footer">
            {ready ? <div className="spectra-share-actions">
                {(canShare || canCopy) && <button type="button" className="spectra-share-primary" disabled={Boolean(exporting)} onClick={() => exportImage(canShare ? 'share' : 'copy')}>
                    {exporting ? (en ? 'Opening…' : '내보내는 중…') : canShare ? (en ? 'Share image' : '이미지 공유하기') : (en ? 'Copy image' : '이미지 복사')}
                </button>}
                <a className={canShare || canCopy ? 'spectra-share-secondary' : 'spectra-share-primary'} href={result.url} download={result.file.name}>{en ? 'Save PNG' : 'PNG 저장'}</a>
            </div>
                : <button type="button" className="spectra-share-primary" disabled={!failure} onClick={() => { setResult(null); setCapture(null); setFailure(false); setAttempt(value => value + 1); }}>{failure ? (en ? 'Try again' : '다시 시도') : (en ? 'Preparing image…' : '이미지 준비 중…')}</button>}
            {ready && feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.message}</p>}
            {ready && !feedback && <p>{canShare
                ? (en ? 'Choose a destination in your device’s share sheet.' : '기기의 공유 창에서 보낼 앱이나 대상을 선택하세요.')
                : canCopy ? (en ? 'Copy the image to paste it into another app, or save the PNG.' : '이미지를 복사해 다른 앱에 붙여넣거나, PNG로 저장하세요.')
                    : (en ? 'Image sharing is unavailable in this browser. Save the PNG to share it.' : '이 브라우저에서는 PNG로 저장한 뒤 공유할 수 있어요.')}</p>}
        </footer>
    </dialog>;
}

export default function MapViewExport({ getCaptureTarget, lang = 'ko', className = '', showLabel = false, disabled = false }) {
    const [snapshot, setSnapshot] = useState(null);
    const [error, setError] = useState(false);
    const en = lang === 'en';
    const label = en ? 'Share or export current map' : '현재 지도 공유·내보내기';
    const open = () => {
        try {
            const element = getCaptureTarget();
            setSnapshot({ element, ...mapViewSize(element), lang });
            setError(false);
        } catch { setError(true); }
    };
    return <>
        <button type="button" className={className} title={label} aria-label={label} aria-haspopup="dialog" disabled={disabled} onClick={open}>
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 15V3m-4 4 4-4 4 4M5 12v9h14v-9" /></svg>
            {showLabel && (en ? 'Share / export' : '공유·내보내기')}
        </button>
        {error && <span className="map-view-export-error" role="alert">{en ? 'Open the map to save its view.' : '지도를 연 뒤 다시 저장해 주세요.'}</span>}
        {snapshot && createPortal(<MapViewDialog snapshot={snapshot} onClose={() => setSnapshot(null)} />, document.body)}
    </>;
}
