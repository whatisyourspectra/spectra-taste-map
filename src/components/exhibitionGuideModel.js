import { IMPORT_PLATFORMS } from './playlistImportGuides.js';

// Public receiver label for the exhibition guide; it does not discover devices
// or start an AirDrop transfer from the browser.
export const DEFAULT_EXHIBITION_MAC_NAME = 'Macbook Air';

export function exhibitionPlatform(id) {
    return IMPORT_PLATFORMS.find(platform => platform.id === id) || IMPORT_PLATFORMS[0];
}

export function exhibitionExportUrl(id, lang = 'ko') {
    return `https://www.tunemymusic.com/${lang === 'en' ? '' : 'ko/'}transfer/${exhibitionPlatform(id).exportPath}`;
}
