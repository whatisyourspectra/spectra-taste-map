import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { localDjPlugin, localDjRequestAllowed, localDjRange, readLocalDjCatalog } from '../scripts/localDjPlugin.mjs';

test('DJ requests require loopback, a local Host, and a same-origin browser', () => {
    const req = { socket:{remoteAddress:'127.0.0.1'}, headers:{host:'localhost:5174'} };
    assert.equal(localDjRequestAllowed(req), true);
    assert.equal(localDjRequestAllowed({...req,socket:{remoteAddress:'192.168.0.20'}}), false);
    assert.equal(localDjRequestAllowed({...req,headers:{host:'spectra-music.org'}}), false);
    assert.equal(localDjRequestAllowed({...req,headers:{...req.headers,origin:'https://example.com'}}), false);
    assert.equal(localDjRequestAllowed({...req,headers:{...req.headers,'sec-fetch-site':'cross-site'}}), false);
    assert.equal(localDjRequestAllowed({...req,headers:{...req.headers,origin:'http://localhost:5174'}}), true);
    assert.equal(localDjRequestAllowed({...req,socket:{remoteAddress:'::1'},headers:{host:'[::1]:5174'}}), true);
});

test('audio ranges preserve seeking and reject unsatisfiable or multiple ranges', () => {
    assert.deepEqual(localDjRange('bytes=10-19',100),{start:10,end:19,partial:true});
    assert.deepEqual(localDjRange('bytes=90-',100),{start:90,end:99,partial:true});
    assert.deepEqual(localDjRange('bytes=-10',100),{start:90,end:99,partial:true});
    assert.deepEqual(localDjRange(undefined,100),{start:0,end:99,partial:false});
    for(const range of ['bytes=100-','bytes=20-10','bytes=-0','bytes=0-1,3-4','bytes=-','garbage']) assert.equal(localDjRange(range,100),null);
});

test('private catalog requires every recording to exist and never activates public builds', async () => {
    const root=await mkdtemp(path.join(tmpdir(),'spectra-local-dj-'));
    try {
        assert.equal(await readLocalDjCatalog(root),null);
        const local=path.join(root,'.local/dj-demo');
        await mkdir(path.join(local,'audio'),{recursive:true});
        const catalog=[{id:'demo-dj-0000000000000000',localAudioUrl:'/demo-audio/0000000000000000.mp3'}];
        await writeFile(path.join(local,'catalog.js'),`export const DJ_DEMO_CATALOG = ${JSON.stringify(catalog)};\n`);
        assert.equal(await readLocalDjCatalog(root),null);
        await writeFile(path.join(local,'audio/0000000000000000.mp3'),'private fixture');
        assert.deepEqual(await readLocalDjCatalog(root),catalog);
        const id=path.join(root,'src/taste/djAudioCatalog.js');
        for(const options of [
            {enabled:true,command:'build',mode:'development',catalog},
            {enabled:true,command:'serve',mode:'production',catalog},
            {enabled:false,command:'serve',mode:'development',catalog},
            {enabled:true,command:'serve',mode:'development',catalog:null},
        ]) assert.equal(localDjPlugin(root,options).resolveId(id),null);
        const plugin=localDjPlugin(root,{enabled:true,command:'serve',mode:'development',catalog});
        assert.equal(plugin.resolveId(id),path.join(local,'catalog.js'));
        assert.throws(()=>plugin.configResolved({publicDir:path.join(root,'public'),server:{host:'0.0.0.0'}}),/loopback/);
        await mkdir(path.join(root,'public/demo-audio'),{recursive:true});
        assert.throws(()=>plugin.configResolved({publicDir:path.join(root,'public'),server:{host:'127.0.0.1'}}),/out of public/);
    } finally { await rm(root,{recursive:true,force:true}); }
});
