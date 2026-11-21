import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const local = process.env.BASE_URL || 'http://127.0.0.1:5174';
const publicBases = [process.env.PUBLIC_PREVIEW_URL || 'http://127.0.0.1:5175', process.env.DISABLED_DJ_URL || 'http://127.0.0.1:5176'];
const browser = await chromium.launch({ headless:true, executablePath:process.env.CHROMIUM_EXECUTABLE || undefined });
const out='output/review/local-dj-privacy';
await mkdir(out,{recursive:true});
const reports=[];
try {
    const context=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'});
    await context.route(/\/src\/auth\/supabaseClient\.js(?:\?.*)?$/,route=>route.fulfill({contentType:'application/javascript',body:'export const supabase=null;export function finishGoogleLogin(){return Promise.reject();}'}));
    await context.route('**/api/**',route=>route.fulfill({json:{tracks:[]}}));
    await context.route('https://**/*',route=>route.abort());
    const page=await context.newPage();
    await page.goto(`${local}/?lang=ko#demo`);
    await page.getByTestId('dj-demo-launch').click();
    const audio=page.locator('.tm2-local-player audio');
    await page.waitForFunction(()=>document.querySelector('.tm2-local-player audio')?.duration>0);
    if(await audio.evaluate(node=>node.paused))await page.locator('.tm2-local-player button.primary').click();
    await page.waitForFunction(()=>document.querySelector('.tm2-local-player audio')?.currentTime>.1);
    const cached=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('spectra:taste:v5:demo:guest')));
    assert.ok(cached.tracks.length>0);
    const track=cached.tracks[0];
    const range=await context.request.get(local+track.localAudioUrl,{headers:{Range:'bytes=0-63'}});
    assert.equal(range.status(),206);assert.equal((await range.body()).length,64);
    assert.equal(range.headers()['cache-control'],'private, no-store');
    assert.equal((await context.request.get(local+track.localAudioUrl,{headers:{Origin:'https://example.com'}})).status(),404);
    assert.ok([403,404].includes((await context.request.get(local+track.localAudioUrl,{headers:{Host:'spectra-music.org'}})).status()));
    assert.equal((await context.request.get(local+track.localAudioUrl,{headers:{'Sec-Fetch-Site':'cross-site'}})).status(),404);
    if(process.env.LEGACY_LOCAL_URL) {
        for(const url of [track.localAudioUrl,'/.local/dj-demo/catalog.js']) {
            try {
                const response=await context.request.get(process.env.LEGACY_LOCAL_URL+url,{headers:{Host:'192.168.0.20:5173',Origin:'https://example.com'},timeout:5000});
                assert.ok(response.status()>=400,'The earlier working folder must also reject nonlocal DJ access');
            } catch(error) {if(!String(error).includes('ECONNREFUSED'))throw error;}
        }
    }
    await page.screenshot({path:`${out}/local-enabled.png`});
    const cover=cached.tracks.find(item=>item.coverUrl?.startsWith('/demo-audio/')).coverUrl;
    await context.close();
    for(const base of publicBases) {
        const isolated=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:'reduce'});
        const personal={mapId:'preserved-personal',tracks:[{id:'my-private-song',name:'My song',artists:'My artist',genres:['house'],valence:.6,energy:.6,danceability:.7}],stats:{isDemo:false}};
        await isolated.addInitScript(({cached,personal})=>{
            localStorage.setItem('spectra:map-guide:v2:desktop','seen');
            sessionStorage.setItem('spectra:taste:v5:demo:guest',JSON.stringify(cached));
            sessionStorage.setItem('spectra:taste:v5',JSON.stringify(personal));
        },{cached,personal});
        await isolated.route('https://**/*',route=>route.abort());
        await isolated.route('**/api/**',route=>route.fulfill({json:{tracks:[]}}));
        const publicPage=await isolated.newPage(), requests=[];
        publicPage.on('request',request=>{if(/\/(demo-audio|dj-demo-covers)\//.test(request.url()))requests.push(request.url());});
        await publicPage.goto(`${base}/?lang=ko#demo`);
        await publicPage.locator('.llp-demo-grid').waitFor();
        assert.equal(await publicPage.getByTestId('dj-demo-launch').count(),0);
        assert.equal(await publicPage.locator('.llp-demo-grid .llp-demo-card').count(),3);
        await publicPage.goto(`${base}/taste-map?lang=ko`);
        await publicPage.locator('.tm-bubble-item').first().waitFor();
        assert.equal(await publicPage.locator('.tm2-local-player').count(),0);
        assert.equal(await publicPage.evaluate(()=>JSON.parse(sessionStorage.getItem('spectra:taste:v5')).mapId),'preserved-personal');
        assert.deepEqual(requests,[],'A stale private cache must not initiate any DJ media request');
        for(const url of [track.localAudioUrl,cover,'/dj-demo-covers/house.svg','/.local/dj-demo/catalog.js',`/.local/dj-demo/audio/${track.localAudioUrl.split('/').pop()}`]) {
            assert.equal((await isolated.request.get(base+url)).status(),404,`${base}${url} must not be publicly accessible`);
        }
        await publicPage.goto(`${base}/?lang=ko#demo`);
        await publicPage.locator('.llp-demo-grid .llp-demo-launch-btn').first().click();
        await publicPage.locator('.tm-bubble-item').first().waitFor();
        assert.equal(await publicPage.evaluate(()=>JSON.parse(sessionStorage.getItem('spectra:taste:v5:demo:guest')).tracks.length),240);
        await publicPage.screenshot({path:`${out}/public-${new URL(base).port}.png`});
        reports.push({base,developerEntry:false,privateCacheBlocked:true,directMedia404:true,personalMapPreserved:true,originalTracks:240});
        await isolated.close();
    }
    await writeFile(`${out}/report.json`,JSON.stringify({localTracks:cached.tracks.length,rangeSeek:true,crossOriginDenied:true,publicModes:reports},null,2));
    console.log('Local DJ privacy passed: real localhost audio and range seek; cross-origin/Host denied; production and disabled dev hide entry, reject media, ignore private cache, preserve personal maps and original 240-song demos.');
} finally {await browser.close();}
