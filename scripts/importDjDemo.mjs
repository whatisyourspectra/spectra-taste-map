#!/usr/bin/env node
// Read original DJ audio and preserve full songs in an ignored local directory.
import { createReadStream } from 'node:fs';
import { mkdir, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const privateDir = path.join(project, '.local/dj-demo');
const audioDir = path.join(privateDir, 'audio');
const coverDir = path.join(audioDir, 'covers');
const reportDir = path.join(project, 'output/demo-media');
const catalogFile = path.join(privateDir, 'catalog.js');
const { values } = parseArgs({ options: {
  source: { type: 'string', default: path.join(os.homedir(), 'Desktop', 'DJ') },
  ffmpeg: { type: 'string' }, limit: { type: 'string' },
  check: { type: 'boolean', default: false }, help: { type: 'boolean', default: false },
} });
if (values.help) {
  console.log(`Import full-length DJ MP3s as browser-playable 128 kbps MP3s.
Usage: node scripts/importDjDemo.mjs [--source <folder>] [--ffmpeg <executable>] [--limit <count>]
       node scripts/importDjDemo.mjs --check
Original files are read only. WAVs are excluded. Tags and filenames supply song identity;
unidentifiable URL titles are reported and omitted. --limit imports a development subset.
Re-running skips validated existing encodes. Audio and catalog stay in .local/dj-demo;
reports with source paths stay in output/demo-media. Never copy these files to public.`);
  process.exit(0);
}
const limit = values.limit === undefined ? Infinity : Number(values.limit);
if (limit !== Infinity && (!Number.isInteger(limit) || limit < 1)) throw new Error('--limit must be a positive integer.');
const clean = s => String(s || '').replaceAll('\0', '').replace(/\s+/gu, ' ').trim().normalize('NFC');
const identity = s => clean(s).normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const placeholder = s => !clean(s) || /(?:https?:\/\/|www\.|\b\S+\.(?:com|net|org)\b)/iu.test(s)
  || /^(?:unknown(?: artist| album| title)?|untitled|track[ _-]*\d+|\d+)$/iu.test(clean(s));

async function run(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', d => { stdout += d; });
    child.stderr.on('data', d => { stderr = (stderr + d).slice(-262144); });
    child.on('error', reject);
    child.on('close', code => resolve({ code, stdout, stderr }));
  });
}
async function findFfmpeg() {
  const envBase = path.join(project, 'output/video/render-env/lib');
  const candidates = [values.ffmpeg, process.env.FFMPEG_PATH, 'ffmpeg'];
  try {
    for (const py of await readdir(envBase)) {
      const dir = path.join(envBase, py, 'site-packages/imageio_ffmpeg/binaries');
      try { candidates.push(...(await readdir(dir)).filter(f => f.startsWith('ffmpeg-')).map(f => path.join(dir, f))); } catch {}
    }
  } catch {}
  for (const candidate of candidates.filter(Boolean)) {
    try { if ((await run(candidate, ['-version'])).code === 0) return candidate; } catch {}
  }
  throw new Error('FFmpeg is required. Install it or pass --ffmpeg <executable>.');
}
async function walk(dir) {
  const files = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(file));
    else if (entry.isFile() && path.extname(entry.name).toLowerCase() === '.mp3') files.push(file);
  }
  return files.sort((a,b) => a.localeCompare(b, 'en'));
}
async function hashFile(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
// FFmetadata uses backslash escaping, including escaped newlines.
function parseMetadata(raw) {
  const result = {};
  const lines = raw.replace(/\\\r?\n/g, '\\n').split(/\r?\n/);
  for (const line of lines) {
    if (!line || line.startsWith(';') || line.startsWith('#') || line.startsWith('[')) continue;
    const match = line.match(/^((?:\\.|[^=])+)=(.*)$/u);
    if (!match) continue;
    const decode = s => s.replace(/\\n/g, '\n').replace(/\\([\\=;#])/g, '$1');
    result[decode(match[1]).toLowerCase()] = clean(decode(match[2]));
  }
  return result;
}
async function probe(ffmpeg, file) {
  const result = await run(ffmpeg, ['-hide_banner', '-nostdin', '-i', file, '-f', 'ffmetadata', 'pipe:1']);
  const duration = result.stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/u);
  const audio = result.stderr.match(/Audio:\s*([^,]+),\s*(\d+)\s*Hz,\s*([^,\r\n]+)/u);
  if (result.code !== 0 || !duration || !audio) throw new Error(result.stderr.slice(-1200) || 'No decodable audio stream.');
  return { tags: parseMetadata(result.stdout), durationMs: Math.round((+duration[1]*3600 + +duration[2]*60 + +duration[3])*1000),
    codec: audio[1].trim(), sampleRate: +audio[2], channels: audio[3].trim(),
    hasCover: /Stream #\d+:\d+[^\r\n]*Video:/u.test(result.stderr) };
}
function filenameIdentity(file) {
  const stem = clean(path.basename(file, path.extname(file))).replace(/^\d{1,3}(?:-\d{1,3})?[ _.-]+/u, '').replace(/_/gu, ' ');
  const lower = stem.toLowerCase();
  // These names explicitly supply a title and artist in a reversed or quoted layout.
  if (lower.startsWith("feel like makin' love") && / - Supershy$/iu.test(stem)) return { name: stem.replace(/ - Supershy$/iu, ''), artists: 'Supershy' };
  if (stem.startsWith('아파트² - ')) return { name: '아파트²', artists: stem.slice('아파트² - '.length) };
  if (lower.startsWith('chung ha ') && /['"]im ready['"]/iu.test(stem)) return { name: "I'm Ready", artists: 'CHUNG HA' };
  if (lower.startsWith('hearts2hearts ') && /['"]focus['"]/iu.test(stem)) return { name: 'Focus', artists: 'Hearts2Hearts' };
  if (/^PICK\s+ME/iu.test(stem) && stem.includes('-프로듀스101')) return { name: 'PICK ME', artists: '프로듀스101' };
  const split = stem.match(/^(.+?)\s+-\s+(.+)$/u);
  if (split) return { artists: clean(split[1]), name: clean(split[2]).replace(/\s*\((?:Lyrics|320\s*kbps)\)/giu, '').trim() };
  return { name: stem, artists: 'Unknown Artist' };
}
function normalizeGenres(raw) {
  if (placeholder(raw)) return [];
  return [...new Set(clean(raw).split(/[;,/]/u).map(s => s.toLowerCase().replace(/[_*]/gu,' ').replace(/\s+/gu,' ').trim())
    .filter(s => s && !placeholder(s) && s !== 'other').map(s => /^(?:drum\s*(?:&|and|n)\s*bass|dnb)$/u.test(s) ? 'drum and bass' : s))];
}
function metadataFor(file, source) {
  const filename = filenameIdentity(file), tags = source.tags;
  let name = clean(tags.title), artists = clean(tags.artist || tags.album_artist);
  let metadataSource = 'embedded-tags';
  if (placeholder(name)) { name = filename.name; metadataSource = 'filename'; }
  if (placeholder(artists)) { artists = filename.artists; metadataSource = 'filename'; }
  if (placeholder(name)) return null;
  const genre = tags.genre || tags.tcon;
  const bpm = Number(tags.tbpm || tags.bpm || tags.tempo);
  const result = { name, artists: placeholder(artists) ? 'Unknown Artist' : artists,
    album: placeholder(tags.album) ? null : clean(tags.album), genres: normalizeGenres(genre), metadataSource };
  if (Number.isFinite(bpm) && bpm >= 30 && bpm <= 300) result.bpm = bpm;
  return result;
}
async function exists(file) { try { return (await stat(file)).size > 1024; } catch { return false; } }
async function saveCatalog(items) {
  const ordered = [...items].sort((a,b) => a.artists.localeCompare(b.artists,'en') || a.name.localeCompare(b.name,'en'));
  const data = '// Generated by scripts/importDjDemo.mjs. Full-length local audio; no private source paths.\n'
    + 'export const DJ_DEMO_CATALOG_VERSION = 1;\n'
    + `export const DJ_DEMO_CATALOG = ${JSON.stringify(ordered, null, 2)};\n`;
  const temp = catalogFile + '.tmp';
  await writeFile(temp, data); await rename(temp, catalogFile);
}
async function pool(items, concurrency, work) {
  let next=0;
  await Promise.all(Array.from({length:Math.min(concurrency, items.length)}, async () => {
    while (next < items.length) { const index=next++; await work(items[index],index); }
  }));
}
async function check(ffmpeg) {
  const { DJ_DEMO_CATALOG } = await import(pathToFileURL(catalogFile));
  const failures=[];
  await pool(DJ_DEMO_CATALOG, 4, async track => {
    try {
      if (!/^\/demo-audio\/[a-f0-9]{16}\.mp3$/u.test(track.localAudioUrl)) throw new Error('Invalid public audio path.');
      const file=path.join(audioDir,path.basename(track.localAudioUrl));
      const metadata=await probe(ffmpeg,file);
      if (!metadata.codec.startsWith('mp3') || metadata.sampleRate!==44100 || metadata.channels!=='stereo') throw new Error('Unexpected audio format.');
      if (Math.abs(metadata.durationMs-track.durationMs)>1500) throw new Error('Duration does not match catalog.');
      if (track.coverUrl && !await exists(path.join(audioDir,track.coverUrl.slice('/demo-audio/'.length)))) throw new Error('Missing local cover.');
    } catch(error) { failures.push({id:track.id,error:error.message}); }
  });
  const report={mode:'check',count:DJ_DEMO_CATALOG.length,failures};
  await mkdir(reportDir,{recursive:true});
  await writeFile(path.join(reportDir,'verification.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
  if(failures.length) process.exitCode=1;
}

async function main() {
  const ffmpeg = await findFfmpeg();
  if(values.check) return check(ffmpeg);
  const sourceRoot=path.resolve(values.source), files=await walk(sourceRoot);
  await Promise.all([mkdir(audioDir,{recursive:true}),mkdir(coverDir,{recursive:true}),mkdir(reportDir,{recursive:true})]);
  const report={mode:'import',sourceFiles:files.length,imported:0,skippedExisting:0,exactDuplicates:[],identityDuplicates:[],unidentifiable:[],errors:[],coverErrors:[],unknownArtists:[],metadata:{embedded:0,filename:0,withGenres:0,withBpm:0,embeddedCovers:0},sourceBytes:0,outputBytes:0,durationMs:0};
  const seenHash=new Map(),seenIdentity=new Map(),candidates=[],sourceMap=[];
  // Keep source paths exclusively in this private local mapping file.
  const hashed=[];
  await pool(files,4,async file=>{hashed.push({file,hash:await hashFile(file)});});
  hashed.sort((a,b)=>a.file.localeCompare(b.file,'en'));
  for(const {file,hash} of hashed) {
    const relative=path.relative(sourceRoot,file);
    if(seenHash.has(hash)){report.exactDuplicates.push({file:relative,duplicateOf:path.relative(sourceRoot,seenHash.get(hash))});continue;}
    seenHash.set(hash,file);candidates.push({file,hash,relative});
  }
  const prepared=[];
  await pool(candidates,4,async candidate=>{
    try {
      const source=await probe(ffmpeg,candidate.file),metadata=metadataFor(candidate.file,source);
      if(!metadata){report.unidentifiable.push({file:candidate.relative,reason:'Neither embedded title nor filename identifies a song.'});return;}
      prepared.push({...candidate,source,metadata});
    } catch(error){report.errors.push({file:candidate.relative,stage:'probe',error:error.message.replaceAll(candidate.file,candidate.relative)});}
  });
  prepared.sort((a,b)=>a.file.localeCompare(b.file,'en'));
  const selected=[];
  for(const candidate of prepared) {
    const key=identity(candidate.metadata.artists)+'|'+identity(candidate.metadata.name);
    if(seenIdentity.has(key)){report.identityDuplicates.push({file:candidate.relative,duplicateOf:seenIdentity.get(key)});continue;}
    seenIdentity.set(key,candidate.relative);selected.push(candidate);
  }
  const tracks=[];
  console.log(JSON.stringify({stage:'prepared',sourceFiles:files.length,uniqueTracks:selected.length,unidentifiable:report.unidentifiable.length,errors:report.errors.length,selected:Math.min(selected.length,limit)}));
  // Serialize catalog snapshots while four FFmpeg workers complete independently.
  let saves=Promise.resolve();
  await pool(selected.slice(0,limit),4,async candidate=>{
    const {file,hash,relative,source,metadata}=candidate,short=hash.slice(0,16);
    const target=path.join(audioDir,short+'.mp3'),temp=path.join(audioDir,short+'.tmp.mp3');
    try {
      let encoded=null;
      if(await exists(target)) {
        try { const p=await probe(ffmpeg,target);if(Math.abs(p.durationMs-source.durationMs)<1500&&p.codec.startsWith('mp3')&&p.sampleRate===44100&&p.channels==='stereo')encoded=p; } catch {}
      }
      if(encoded) report.skippedExisting++;
      else {
        const args=['-hide_banner','-nostdin','-v','error','-y','-i',file,'-map','0:a:0','-vn','-map_metadata','-1','-c:a','libmp3lame','-b:a','128k','-ar','44100','-ac','2','-threads','1','-metadata',`artist=${metadata.artists}`,'-metadata',`title=${metadata.name}`];
        if(metadata.album) args.push('-metadata',`album=${metadata.album}`);
        args.push('-id3v2_version','3',temp);
        const result=await run(ffmpeg,args);
        if(result.code!==0)throw new Error(result.stderr.slice(-1200)||'Encoding failed.');
        encoded=await probe(ffmpeg,temp);
        if(Math.abs(encoded.durationMs-source.durationMs)>1500)throw new Error('Encoded song length differs from original.');
        await rename(temp,target);
      }
      let coverUrl=null;
      if(source.hasCover) {
        const targetCover=path.join(coverDir,short+'.jpg'),tempCover=path.join(coverDir,short+'.tmp.jpg');
        try {
          if(!await exists(targetCover)) {
            const result=await run(ffmpeg,['-hide_banner','-nostdin','-v','error','-y','-i',file,'-map','0:v:0','-frames:v','1','-vf','scale=384:384:force_original_aspect_ratio=increase,crop=384:384','-c:v','mjpeg','-q:v','3','-threads','1','-update','1',tempCover]);
            if(result.code!==0||!await exists(tempCover))throw new Error(result.stderr.slice(-600)||'No embedded cover decoded.');
            await rename(tempCover,targetCover);
          }
          coverUrl=`/demo-audio/covers/${short}.jpg`;
        } catch(error){await unlink(tempCover).catch(()=>{});report.coverErrors.push({file:relative,error:error.message.replaceAll(file,relative)});}
      }
      tracks.push({id:'demo-dj-'+short,...metadata,coverUrl,localAudioUrl:`/demo-audio/${short}.mp3`,durationMs:encoded.durationMs});
      const sourceStat=await stat(file),outputStat=await stat(target);
      sourceMap.push({id:'demo-dj-'+short,sourcePath:file,relativePath:relative,sha256:hash,sourceBytes:sourceStat.size,sourceCodec:source.codec,sourceDurationMs:source.durationMs});
      report.imported++;report.sourceBytes+=sourceStat.size;report.outputBytes+=outputStat.size;report.durationMs+=encoded.durationMs;
      report.metadata[metadata.metadataSource==='embedded-tags'?'embedded':'filename']++;
      if(metadata.genres.length)report.metadata.withGenres++;
      if(metadata.bpm)report.metadata.withBpm++;
      if(source.hasCover)report.metadata.embeddedCovers++;
      if(metadata.artists==='Unknown Artist')report.unknownArtists.push({file:relative,title:metadata.name});
      saves=saves.then(()=>saveCatalog(tracks));await saves;
      if(tracks.length<=4||tracks.length%20===0)console.log(JSON.stringify({stage:'encoding',ready:tracks.length,total:Math.min(selected.length,limit),last:metadata.artists+' — '+metadata.name}));
    } catch(error){await unlink(temp).catch(()=>{});report.errors.push({file:relative,stage:'encode',error:error.message.replaceAll(file,relative)});}
  });
  await saves;
  if(!tracks.length)throw new Error('No songs imported; existing catalog was left unchanged.');
  report.finishedAt=new Date().toISOString();
  await writeFile(path.join(reportDir,'source-map.json'),JSON.stringify({sourceRoot,entries:sourceMap},null,2));
  await writeFile(path.join(reportDir,'import-report.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({...report,exactDuplicates:report.exactDuplicates.length,identityDuplicates:report.identityDuplicates.length,unknownArtists:report.unknownArtists.length,outputMiB:Math.round(report.outputBytes/1024/1024)},null,2));
  if(report.errors.length)process.exitCode=1;
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
