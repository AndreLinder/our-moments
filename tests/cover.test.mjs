import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';

const env = { YANDEX_ACCESS_TOKEN: 'synthetic' };
const url = 'https://album.test';
const file = (name, revision = 1) => ({ name, revision, type: 'file', size: 12, modified: '2026-12-23T00:00:00Z' });

test('cover discovery reads only root, supports extensions and versions, and uses existing media routes', async () => {
  const originalFetch = globalThis.fetch;
  let root = [file('ignore.jpg'), file('cover.JPEG'), file('cover.webp'), { name: 'cover.png', type: 'dir' }];
  const hits = [];
  globalThis.fetch = async (input) => {
    const target = new URL(input);
    hits.push(target);
    if (target.hostname === 'cloud-api.yandex.net') {
      const path = target.searchParams.get('path');
      if (target.pathname.endsWith('/download')) return Response.json({ href: 'https://download.test/photo' });
      if (path === 'disk:/our-moments') return Response.json({_embedded: {items: root, total: root.length}});
      if (path === 'disk:/our-moments/cover.webp') return Response.json({preview: 'https://preview.yandex.net/photo'});
      if (['photos','videos','live'].some(folder => path === 'disk:/our-moments/'+folder)) return Response.json({_embedded:{items:[],total:0}});
    }
    if (['preview.yandex.net', 'download.test'].includes(target.hostname)) return new Response('image', {headers:{'Content-Type':'image/webp'}});
    return new Response('', {status:404});
  };
  try {
    let resp = await worker.fetch(new Request(url+'/api/cover'),env);
    assert.equal(resp.status,200);
    const cover = await resp.json();
    assert.match(cover.thumb, /path=cover.webp/);
    assert.match(cover.original, /v=1-/);
    assert.equal(hits.length,1);
    for (const route of [cover.thumb,cover.original]) assert.equal((await worker.fetch(new Request(url+route),env)).status,200);
    assert.deepEqual(await (await worker.fetch(new Request(url+'/api/photos'),env)).json(),[]);
    for (const path of ['secret.jpg','cover.mp4','../cover.jpg','folder/cover.jpg']) {
      assert.equal((await worker.fetch(new Request(url+'/media?path='+encodeURIComponent(path)),env)).status,400);
    }
    root = [file('cover.webp',2)];
    assert.match((await (await worker.fetch(new Request(url+'/api/cover'),env)).json()).original,/v=2-/);
    root = [file('cover.JPEG')];
    assert.match((await (await worker.fetch(new Request(url+'/api/cover'),env)).json()).thumb,/path=cover.JPEG/);
    root = [];
    assert.equal(await (await worker.fetch(new Request(url+'/api/cover'),env)).json(),null);
  } finally { globalThis.fetch = originalFetch; }
});
