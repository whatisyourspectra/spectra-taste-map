import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import QRCode from 'qrcode';
import { useLocale } from '../i18n/useLocale.js';
import SpectraLogo from './SpectraLogo.jsx';
import MusicServiceIcon from './MusicServiceIcon.jsx';
import { IMPORT_PLATFORMS } from './playlistImportGuides.js';
import { DEFAULT_EXHIBITION_MAC_NAME, exhibitionExportUrl, exhibitionPlatform } from './exhibitionGuideModel.js';
import { CLOSE_MAP_GUIDE_EVENT } from '../onboarding/mapGuideEvents.js';
import './ExhibitionGuide.css';

function PhoneIcon() {
    return <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="3" /><path d="M10 5h4m-3 14h2" /></svg>;
}

function ExhibitionDialog({ lang, onClose }) {
    const en = lang === 'en', id = useId(), dialog = useRef(null);
    const [service, setService] = useState(() => {
        try { return exhibitionPlatform(sessionStorage.getItem('spectra:import-platform')).id; } catch { return 'spotify'; }
    });
    const [qr, setQr] = useState(null);
    const [qrError, setQrError] = useState(null);
    const platform = exhibitionPlatform(service);
    const url = exhibitionExportUrl(service, lang);
    const receiver = import.meta.env.VITE_EXHIBITION_MAC_NAME?.trim() || DEFAULT_EXHIBITION_MAC_NAME;
    const importUrl = `/?lang=${en ? 'en' : 'ko'}#import`;
    const chooseService = key => {
        setService(key);
        try { sessionStorage.setItem('spectra:import-platform', key); } catch { /* Selection still works. */ }
    };
    useEffect(() => { dialog.current.showModal(); }, []);
    useEffect(() => {
        let disposed = false;
        QRCode.toDataURL(url, { width: 240, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#241b34', light: '#ffffff' } })
            .then(image => { if (!disposed) setQr({ url, image }); })
            .catch(() => { if (!disposed) setQrError(url); });
        return () => { disposed = true; };
    }, [url]);
    const close = () => dialog.current.close();
    return <dialog ref={dialog} className="exhibition-guide-dialog" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} onClose={onClose}
        onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
        onClick={event => {
            if (event.target !== event.currentTarget) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) close();
        }}>
        <header className="exhibition-guide-heading"><div><span>YOUR MUSIC · ON THIS MAC</span><h2 id={`${id}-title`}>{en ? 'Explore the exhibition with your music' : '내 음악으로 전시 체험하기'}</h2></div><button type="button" autoFocus onClick={close} aria-label={en ? 'Close exhibition guide' : '전시 체험 안내 닫기'}>×</button></header>
        <p id={`${id}-description`} className="exhibition-guide-intro">{en ? 'Download your playlist on your phone, then AirDrop the file to the exhibition Mac.' : '휴대폰에서 곡 목록을 다운로드하고, AirDrop으로 전시 맥북에 보내주세요.'}</p>
        <div className="exhibition-guide-body">
            <section className="exhibition-guide-start" aria-labelledby={`${id}-service`}>
                <h3 id={`${id}-service`}>{en ? 'Choose your music service' : '어디서 음악을 듣나요?'}</h3>
                <div className="exhibition-guide-services" role="group" aria-labelledby={`${id}-service`}>
                    {IMPORT_PLATFORMS.map(item => <button key={item.id} type="button" aria-pressed={service === item.id} onClick={() => chooseService(item.id)}><MusicServiceIcon service={item.id} /><span>{item.label}</span></button>)}
                </div>
                <div className="exhibition-guide-qr">
                    {qr?.url === url ? <img src={qr.image} width="240" height="240" alt={en ? `${platform.label} export QR code` : `${platform.label} 곡 목록 내보내기 QR 코드`} data-export-url={url} />
                        : <p role={qrError === url ? 'alert' : 'status'}>{qrError === url ? (en ? 'Could not load the QR code. Use the link below.' : 'QR을 만들지 못했어요. 아래 링크를 이용해 주세요.') : (en ? 'Preparing QR…' : 'QR 준비 중…')}</p>}
                    <strong>{en ? 'Scan with your phone' : '휴대폰 카메라로 스캔하세요'}</strong>
                    <span>{en ? `Opens ${platform.label} export in TuneMyMusic.` : `TuneMyMusic의 ${platform.label} 내보내기로 연결돼요.`}</span>
                </div>
                <a className={`exhibition-guide-export-link${qrError === url ? ' is-qr-error' : ''}`} href={url} target="_blank" rel="noopener noreferrer">{en ? 'Open TuneMyMusic ↗' : 'TuneMyMusic 열기 ↗'}</a>
                <p className="exhibition-guide-phone-note">{en ? 'Sign in to your music service on your own phone. Send only the CSV or TXT list to this Mac.' : '음악 서비스 로그인은 내 휴대폰에서 해요. 맥북에는 CSV·TXT 목록 파일만 보내요.'}</p>
            </section>
            <section className="exhibition-guide-instructions" aria-label={en ? 'Exhibition import steps' : '전시 체험 순서'}>
                <ol className="exhibition-guide-steps">
                    <li><span className="exhibition-step-number">01</span><div><h3>{en ? 'Sign in and choose a playlist' : '로그인하고 플레이리스트 고르기'}</h3><p>{en ? `Open the ${platform.label} export link on your phone. Sign in to the account you listen with, allow library access, and select one playlist and its songs.` : `휴대폰에서 ${platform.label} 내보내기를 열고, 평소 음악을 듣는 계정으로 로그인하세요. 보관함 접근을 허용한 뒤 플레이리스트와 가져올 곡을 선택하세요.`}</p></div></li>
                    <li><span className="exhibition-step-number">02</span><div><h3>{en ? 'Download the track list' : '곡 목록 파일 다운로드하기'}</h3><p>{en ? 'Choose “Export to file” as the destination, select CSV or TXT, and download the completed file.' : '목적지에서 ‘파일로 내보내기(Export to file)’를 고르고, CSV 또는 TXT로 다운로드하세요.'}</p><span className="exhibition-file-label">.csv / .txt</span></div></li>
                    <li><span className="exhibition-step-number">03</span><div><h3>{en ? 'Send the file with AirDrop' : '파일 앱에서 AirDrop으로 보내기'}</h3><p>{en ? 'On iPhone or iPad, open Files → Browse → Downloads. Touch and hold your CSV/TXT file, then choose Share → AirDrop.' : 'iPhone·iPad의 파일 앱 → 둘러보기 → 다운로드에서 CSV·TXT 파일을 찾으세요. 파일을 길게 누르고 공유 → AirDrop을 선택하세요.'}</p><div className="exhibition-guide-receiver"><span>{en ? 'Choose this Mac' : 'AirDrop에서 선택할 맥북'}</span><strong>{receiver}</strong></div><p className="exhibition-guide-small">{en ? 'Ask the staff to accept the file on the Mac. Wait for the transfer to finish.' : '스태프가 맥북에서 파일을 수락하면, 전송이 완료될 때까지 기다려주세요.'}</p></div></li>
                    <li><span className="exhibition-step-number">04</span><div><h3>{en ? 'Create your map on the Mac' : '맥북에서 내 지도 만들기'}</h3><p>{en ? 'On the exhibition Mac, choose “Import received file” below. Upload the CSV/TXT from Downloads, check the song count, and create your taste map.' : '전시 맥북에서 아래 ‘받은 파일 가져오기’를 누르세요. 다운로드 폴더의 CSV·TXT를 업로드하고, 곡 수를 확인한 뒤 지도를 생성하세요.'}</p></div></li>
                </ol>
                <div className="exhibition-guide-help">
                    <details><summary>{en ? 'Cannot find the downloaded file?' : '다운로드한 파일이 안 보여요'}</summary><p>{en ? 'In Files, check iCloud Drive → Downloads or On My iPhone → Downloads. You can also open Downloads from Safari’s download button.' : '파일 앱에서 iCloud Drive → 다운로드 또는 나의 iPhone → 다운로드를 확인하세요. Safari의 다운로드 버튼으로도 찾을 수 있어요.'}</p><a href={`https://support.apple.com/${en ? 'en-us' : 'ko-kr'}/102440`} target="_blank" rel="noopener noreferrer">{en ? 'Apple file download help ↗' : 'Apple 다운로드 파일 찾기 ↗'}</a></details>
                    <details><summary>{en ? 'Cannot see the Mac in AirDrop?' : 'AirDrop에 맥북이 안 보여요'}</summary><p>{en ? 'Keep your phone near the Mac and turn on Wi-Fi and Bluetooth on both devices. Disconnect Personal Hotspot if it is on. Ask the staff to check the Mac’s AirDrop receiving settings and the device name. If an AirDrop code is requested, ask the staff for the code shown on the Mac.' : '맥북 가까이에서 두 기기의 Wi-Fi·Bluetooth가 켜져 있는지 확인하세요. 개인용 핫스팟이 켜져 있다면 끄고, 스태프에게 맥북의 AirDrop 수신 설정과 기기 이름을 확인해 달라고 해주세요. AirDrop 코드를 요청하면 맥북에 표시된 코드를 스태프에게 확인하세요.'}</p><a href={`https://support.apple.com/${en ? 'en-us' : 'ko-kr'}/119857`} target="_blank" rel="noopener noreferrer">{en ? 'Apple AirDrop help ↗' : 'Apple AirDrop 도움말 ↗'}</a></details>
                    <details><summary>{en ? 'Using Android or another device?' : 'Android 등 다른 기기를 사용하고 있나요?'}</summary><p>{en ? 'The AirDrop steps are for iPhone and iPad. Ask the exhibition staff how to hand over your file, or upload it on your phone to create your map there.' : 'AirDrop 단계는 iPhone·iPad용 안내예요. 파일 전달 방법은 전시 스태프에게 문의하거나, 휴대폰에서 바로 파일을 올려 지도를 만들어보세요.'}</p><Link to={importUrl}>{en ? 'Create a map on this device ↗' : '이 기기에서 지도 만들기 ↗'}</Link></details>
                </div>
            </section>
        </div>
        <footer className="exhibition-guide-footer"><SpectraLogo decorative /><p>{en ? 'Once the file is sent, continue on the exhibition Mac.' : '파일을 보냈다면, 전시 맥북에서 이어서 진행하세요.'}</p><Link className="exhibition-guide-import" to={importUrl}>{en ? 'Import received file' : '받은 파일 가져오기'}<span aria-hidden="true">↗</span></Link></footer>
    </dialog>;
}

export default function ExhibitionGuide() {
    const { lang } = useLocale();
    const [open, setOpen] = useState(false);
    return <>
        <button className="exhibition-guide-entry" type="button" aria-haspopup="dialog" onClick={() => {
            window.dispatchEvent(new Event(CLOSE_MAP_GUIDE_EVENT));
            setOpen(true);
        }}><PhoneIcon /><span>{lang === 'en' ? 'Try it with my music' : '내 음악으로 만들어보기'}</span><span aria-hidden="true">↗</span></button>
        {open && createPortal(<ExhibitionDialog lang={lang} onClose={() => setOpen(false)} />, document.body)}
    </>;
}
