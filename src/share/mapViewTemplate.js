import { drawSpectraLogo } from '../brand/drawSpectraLogo.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// Overlay branding on the captured view without resizing, cropping or moving it.
export function mapTemplateLayout(width, height) {
    const padding = Math.round(clamp(width * .025, 24, 80));
    const header = Math.round(Math.min(height * .27, clamp(width * .08, 110, 220)));
    const footer = Math.round(Math.min(height * .15, clamp(width * .035, 50, 110)));
    return { width, height, map: { x: 0, y: 0, width, height }, padding, header, footer };
}

export async function frameMapView(image, { lang = 'ko' } = {}) {
    const layout = mapTemplateLayout(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = layout.width; canvas.height = layout.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    const url = URL.createObjectURL(image.blob);
    try {
        const map = new Image();
        await new Promise((resolve, reject) => {
            map.onload = resolve; map.onerror = () => reject(new Error('Map image unavailable'));
            map.src = url;
        });
        ctx.drawImage(map, layout.map.x, layout.map.y, image.width, image.height);
    } finally { URL.revokeObjectURL(url); }
    const topShade = ctx.createLinearGradient(0, 0, 0, layout.header * 1.6);
    topShade.addColorStop(0, '#070b13e8'); topShade.addColorStop(.55, '#070b1399'); topShade.addColorStop(1, '#070b1300');
    ctx.fillStyle = topShade; ctx.fillRect(0, 0, image.width, layout.header * 1.6);
    const bottomShade = ctx.createLinearGradient(0, image.height - layout.footer * 1.8, 0, image.height);
    bottomShade.addColorStop(0, '#070b1300'); bottomShade.addColorStop(1, '#070b13dd');
    ctx.fillStyle = bottomShade; ctx.fillRect(0, image.height - layout.footer * 1.8, image.width, layout.footer * 1.8);
    ctx.strokeStyle = '#c0b3db35'; ctx.lineWidth = 1;
    ctx.strokeRect(layout.padding * .45, layout.padding * .45, image.width - layout.padding * .9, image.height - layout.padding * .9);

    const logoWidth = Math.min(320, image.width * .24);
    await drawSpectraLogo(ctx, { centerX: layout.padding + logoWidth / 2, top: layout.padding, width: logoWidth });
    const en = lang === 'en';
    const titleSize = clamp(image.width * .016, 22, 40);
    ctx.fillStyle = '#eee8f7'; ctx.textAlign = 'left';
    ctx.font = `600 ${titleSize}px "Pretendard Variable", "Space Grotesk", sans-serif`;
    const titleY = layout.padding + logoWidth * 110 / 1200 + titleSize * 1.6;
    ctx.fillText(en ? 'MY TASTE MAP' : '나의 취향 지도', layout.padding, titleY);
    ctx.textAlign = 'right'; ctx.fillStyle = '#afa2c1';
    ctx.font = `400 ${clamp(image.width * .009, 16, 24)}px "Pretendard Variable", "Space Grotesk", sans-serif`;
    ctx.fillText(en ? `${image.count} ${image.count === 1 ? 'track' : 'tracks'} in view` : `${image.count}곡 표시`, canvas.width - layout.padding, titleY);

    ctx.font = `500 ${clamp(image.width * .006, 12, 17)}px "Space Grotesk", sans-serif`;
    const baseline = image.height - layout.padding;
    ctx.textAlign = 'left'; ctx.fillStyle = '#a99abf';
    ctx.fillText(image.view === 'constellation' ? 'SPECTRA' : 'TASTE FIELD', layout.padding, baseline);
    ctx.textAlign = 'right'; ctx.fillStyle = '#8b7d9f';
    ctx.fillText('SPECTRA-MUSIC.ORG', canvas.width - layout.padding, baseline);
    const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('PNG encoding failed')), 'image/png'));
    return { ...image, blob, width: canvas.width, height: canvas.height };
}
