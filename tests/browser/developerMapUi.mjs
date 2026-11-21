import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.BASE_URL || 'http://127.0.0.1:5173';
const output = 'output/review/branch-ui-parity';
await mkdir(output, { recursive:true });
const browser = await chromium.launch({ headless:true, executablePath:process.env.CHROMIUM_EXECUTABLE || undefined });
const reports=[];
const personal = { mapId:'personal-map-preserved', featuresSource:'local-genres', updatedAt:'2026-11-21', stats:{isDemo:false}, tracks:[
    {id:'personal-song',name:'My saved song',artists:'My artist',genres:['house'],spotifyGenres:['house'],valence:.6,energy:.6,danceability:.7,acousticness:.1,instrumentalness:.3,coverUrl:'/dj-demo-covers/house.svg'},
]};
try {
    for(const lang of ['ko','en'])for(const width of [1440,390,320]) {
        const en=lang==='en';
        const context=await browser.newContext({locale:en?'en-US':'ko-KR',viewport:{width,height:900},reducedMotion:'reduce'});
        context.setDefaultTimeout(15000);
        await context.addInitScript(saved=>{
            localStorage.setItem('spectra:map-guide:v2:desktop','seen');
            sessionStorage.setItem('spectra:taste:v5',JSON.stringify(saved));
        },personal);
        await context.route(/\/src\/auth\/supabaseClient\.js(?:\?.*)?$/,route=>route.fulfill({contentType:'application/javascript',body:'export const supabase=null;export function finishGoogleLogin(){return Promise.reject();}'}));
        await context.route('**/api/**',route=>route.fulfill({json:{tracks:[]}}));
        await context.route('https://**/*',route=>route.abort());
        const page=await context.newPage(),errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        const heading=en?'Developer Picks Map':'개발자 추천 맵';
        const ownLabel=en?'Make it yours':'나의 음악으로 만들기';
        const demoLabel=en?'Try the demo map':'데모 지도 체험하기';
        const safePersonal=async()=>{
            const saved=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('spectra:taste:v5')));
            assert.equal(saved.mapId,personal.mapId);
            assert.equal(saved.tracks[0].id,personal.tracks[0].id);
        };
        const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),`${lang} ${width}px: no horizontal page overflow`);
        const mapTitle=async(title)=>{
            if(width>900) {
                await page.locator('.tm-header-main.is-collapsed.is-demo-header').waitFor();
                assert.equal(await page.locator('.tm-demo-about-link').innerText(),en?'About SPECTRA':'설명 보러가기');
                await page.locator('.tm-header-toggle').click();
                await page.getByRole('heading',{level:1,name:new RegExp(title)}).waitFor();
                await page.locator('.tm-header-toggle').click();
            } else await page.getByRole('heading',{level:1,name:new RegExp(title)}).waitFor();
        };
        const makeYours=async()=>{
            const entry=page.locator('.exhibition-guide-entry');
            await entry.waitFor();
            assert.equal((await entry.innerText()).replace('↗','').trim(),en?'Try it with my music':'내 음악으로 만들어보기');
            const box=await entry.boundingBox();
            assert.ok(box.height>=43.5&&box.x>=0&&box.x+box.width<=width,'The original bottom action fits the viewport');
            await entry.click();
            const guide=page.locator('.exhibition-guide-dialog');
            await guide.waitFor();
            assert.equal(await guide.locator('.exhibition-guide-steps > li').count(),4);
            if(width>900) await guide.locator('.exhibition-guide-import').click();
            else {
                await guide.locator('.exhibition-guide-help details').last().locator('summary').click();
                await guide.getByRole('link',{name:en?'Create a map on this device ↗':'이 기기에서 지도 만들기 ↗',exact:true}).click();
            }
            await page.waitForURL(url=>url.pathname==='/'&&url.hash==='#import');
            await page.waitForFunction(()=>document.activeElement===document.querySelector('#import h2'));
        };
        await page.goto(`${base}/?lang=${lang}#demo`,{waitUntil:'domcontentloaded'});
        const recommended=page.locator('.llp-dj-entry');
        await recommended.waitFor();
        assert.ok(await recommended.evaluate(el=>el.classList.contains('llp-demo-card')),'Reuse the standard demo card');
        assert.equal(await recommended.locator('h3').innerText(),heading);
        assert.equal(await page.locator('.llp-demo-grid .llp-demo-card').count(),3);
        assert.equal(await page.locator('.llp-demo-own').count(),4);
        assert.equal((await page.getByTestId('dj-demo-launch').innerText()).replace('→','').trim(),demoLabel);
        const previews=recommended.locator('.llp-dj-covers button');
        assert.equal(await previews.count(),4);
        const oldPreview=await recommended.locator('.llp-dj-preview strong').innerText();
        await previews.nth(1).click();
        assert.equal(await previews.nth(1).getAttribute('aria-pressed'),'true');
        assert.notEqual(await recommended.locator('.llp-dj-preview strong').innerText(),oldPreview);
        await previews.nth(2).focus();await page.keyboard.press('Enter');
        assert.equal(await previews.nth(2).getAttribute('aria-pressed'),'true');
        await fits();
        await recommended.screenshot({path:`${output}/${lang}-${width}-entry.png`});
        await recommended.getByRole('button',{name:ownLabel,exact:false}).click();
        await page.waitForFunction(()=>document.activeElement===document.querySelector('#import h2'));
        assert.ok(await page.locator('#import').evaluate(el=>Math.abs(el.getBoundingClientRect().top)<160));
        assert.ok(!new URL(page.url()).pathname.includes('taste-map'),'The import action must not enter a sample map');
        await safePersonal();

        await page.getByTestId('dj-demo-launch').click();
        await page.waitForURL('**/taste-map');
        await mapTitle(heading);
        await page.locator('.exhibition-guide-entry').waitFor();
        await page.waitForFunction(()=>document.querySelector('.tm2-local-player audio')?.duration>0);
        const audio=page.locator('.tm2-local-player audio');
        if(await audio.evaluate(el=>el.paused))await page.locator('.tm2-local-player button.primary').click();
        await page.waitForFunction(()=>document.querySelector('.tm2-local-player audio')?.currentTime>.1);
        if(width<901) {
            assert.equal(await page.locator('.mtm-save-state').evaluate(el=>el.tagName),'SPAN','A demo badge must not lead to account login');
            assert.match(await page.locator('.public-map-canvas').getAttribute('aria-label'),en?/Demo music map/:/데모 음악 지도/);
            await page.locator('.mtm-intro > p').filter({hasText:en?'Select an album':'앨범이나 별'}).waitFor();
        } else assert.ok(await page.locator('.tm-dock-action.is-demo-discovery-cued').count()>0,'Use the original discovery affordance');
        await fits();
        await page.screenshot({path:`${output}/${lang}-${width}-recommended.png`});
        await page.evaluate(()=>{window.finishedAudio=document.querySelector('.tm2-local-player audio');});
        await makeYours();
        assert.equal(await page.locator('.llp-dropzone').isVisible(),true);
        assert.ok(await page.evaluate(()=>window.finishedAudio.paused),'Navigating to import stops the actual player');
        await safePersonal();

        await page.locator('.llp-demo-grid .llp-demo-launch-btn').first().click();
        await page.waitForURL('**/taste-map');
        await mapTitle(en?'Demo map':'데모 지도');
        await page.locator('.exhibition-guide-entry').waitFor();
        const stats=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('spectra:taste:v5:demo:guest')));
        assert.equal(stats.tracks.length,240,'Keep the three original themes separate from developer recordings');
        if(width>900) {
            const home=page.locator('.tm-demo-about-link');
            await home.focus();await page.keyboard.press('Enter');
            await page.locator('.llp-root').waitFor();
        } else {
            await makeYours();
        }
        await safePersonal();
        assert.deepEqual(errors,[]);
        reports.push({lang,width,recommendedName:heading,originalExhibitionUi:true,previewKeyboard:true,personalImportFlow:true,preservedPersonalMap:true,originalTracks:240,recordingPlayback:true,errors});
        console.log(`${lang} ${width}px: original exhibition UI, recommended map, personal import, preview keyboard, existing demos and MP3 passed`);
        await context.close();
    }
    await writeFile(`${output}/report.json`,JSON.stringify(reports,null,2));
} finally {await browser.close();}
