// One vocabulary for both the original sample maps and the curated recordings.
// Importing a personal playlist is an explicit next step; viewing a demo never
// turns the sample songs into the visitor's personal library.
export function getDemoMapCopy(lang = 'ko', recommended = false) {
    const en = lang === 'en';
    return {
        title: recommended
            ? (en ? 'Developer Picks Map' : '개발자 추천 맵')
            : (en ? 'Demo map' : '데모 지도'),
        eyebrow: recommended ? 'DEVELOPER PICKS' : 'DEMO MAP',
        description: recommended
            ? (en ? 'Listen to the developer’s picks and explore the connections between songs.' : '개발자가 고른 음악을 들으며 곡 사이의 연결을 둘러보세요.')
            : (en ? 'Explore SPECTRA with a sample music collection.' : '예시 음악으로 만든 지도에서 스펙트라를 체험해 보세요.'),
        hint: en ? 'Select an album or a star to see the song.' : '앨범이나 별을 눌러 곡 정보를 살펴보세요.',
        actionLabel: en ? 'Make it yours' : '나의 음악으로 만들기',
        importHref: '/#import',
    };
}
