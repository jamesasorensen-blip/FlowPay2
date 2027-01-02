'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const http = require('node:http');

async function startServer(t, env = {}) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: require('node:path').join(__dirname, '..'),
    env: { ...process.env, FLOWPAY_FULL_GUEST_STAGING: 'false', PORT: String(port), ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(() => child.kill());
  const errors = [];
  child.stderr.on('data', chunk => errors.push(String(chunk)));
  let startupTimer;
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => { throw new Error('Server exited: ' + errors.join('')); }),
    new Promise((_, reject) => { startupTimer = setTimeout(() => reject(new Error('Server startup timed out')), 10000); })
  ]).finally(() => clearTimeout(startupTimer));
  return {port,errors};
}

test('frontend server smoke and security checks', async (t) => {
  const {port,errors} = await startServer(t);
  const get = (path) => fetch('http://127.0.0.1:' + port + path, { redirect: 'manual' });
  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /<html/i);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
  assert.equal(home.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(home.headers.get('strict-transport-security') || '', /max-age=/);
  const guest = await get('/guest-demo.html');
  assert.equal(guest.status, 200);
  const guestHtml = await guest.text();
  assert.match(guestHtml, /Guest workspace/);
  assert.match(guestHtml, /connect-src 'none'/);
  assert.ok(!guestHtml.includes('supabase.co'));
  assert.ok(!guestHtml.includes('workers.dev'));
  const manifest = await get('/manifest.json');
  assert.equal(manifest.status, 200);
  const appManifest = await manifest.json();
  assert.equal(appManifest.display, 'standalone');
  assert.equal(appManifest.start_url, '/');
  assert.ok(appManifest.icons.some(icon => icon.sizes === '192x192'));
  assert.ok(appManifest.icons.some(icon => icon.sizes === '512x512'));
  const manifestAlias = await get('/manifest.webmanifest');
  assert.equal(manifestAlias.status, 200);
  assert.match(manifestAlias.headers.get('content-type') || '', /^application\/manifest\+json/);
  assert.deepEqual(await manifestAlias.json(), appManifest);
  const favicon = await get('/favicon.ico');
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get('content-type') || '', /^image\/png/);
  const faviconBytes = Buffer.from(await favicon.arrayBuffer());
  assert.equal(faviconBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  for (const icon of appManifest.icons) {
    const asset = await get(icon.src);
    assert.equal(asset.status, 200, 'Manifest icon missing: ' + icon.src);
    assert.match(asset.headers.get('content-type') || '', /^image\//);
  }
  const retired = await get('/api/plaid');
  assert.equal(retired.status, 410);
  assert.deepEqual(await retired.json(), { error: 'Legacy API retired' });
  for (const route of ['/api', '/api/', '/api/sync-transactions', '/api/create-link-token']) {
    const response = await get(route);
    assert.equal(response.status, 410, route + ' must remain retired');
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  }
  const head = await fetch('http://127.0.0.1:' + port + '/', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('x-frame-options'), 'DENY');
  for (const path of ['/server.js', '/package.json', '/package-lock.json', '/.env', '/.git/config', '/not-a-real-page',
    '/private-banking', '/private-banking.js', '/private-banking-model.js']) {
    const response = await get(path);
    assert.equal(response.status, 404, path + ' must not be public');
  }
  for (const path of ['/sw.js', '/service-worker.js']) {
    assert.equal((await get(path)).status, 404);
  }
  assert.equal(errors.length, 0, 'Missing optional assets must not emit server errors');
});

test('private Web Service serves only the banking entry, OAuth return, allowlisted assets and health', async t => {
  const host = 'private-banking.example';
  const {port,errors} = await startServer(t,{
    FLOWPAY_FULL_GUEST_STAGING:'true',
    FLOWPAY_BANKING_ORIGIN:'https://'+host,
    FLOWPAY_BANKING_API:'https://worker.example',
    FLOWPAY_BANKING_SUPABASE_URL:'https://example.supabase.co',
    FLOWPAY_BANKING_SUPABASE_KEY:'sb_publishable_sample'
  });
  const request = (path, hostname = host, method = 'GET', headers = {}) => new Promise((resolve,reject) => {
    const req = http.request({hostname:'127.0.0.1',port,path,method,headers:{Host:hostname,...headers}}, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks).toString()}));
      res.on('error',reject);
    });
    req.on('error',reject);
    req.end();
  });
  const page = await request('/private-banking?oauth_state_id=synthetic');
  assert.equal(page.status,200);
  assert.match(page.body,/FlowPay private banking/);
  assert.equal(page.headers['cache-control'],'no-store');
  assert.equal(page.headers['referrer-policy'],'no-referrer');
  assert.match(page.headers['content-security-policy'],/script-src 'self' 'nonce-/);
  assert.notEqual(page.headers['content-security-policy'],(await request('/private-banking')).headers['content-security-policy']);
  assert.equal((await request('/healthz','localhost')).status,204);

  const release = await request('/flowpay-version.json');
  assert.equal(release.status,200);
  assert.equal(release.headers['cache-control'],'no-store');
  const marker=page.body.match(/<meta name="flowpay-build" content="([a-f0-9]{64})">/)[1];
  assert.deepEqual(JSON.parse(release.body),{version:marker});
  assert.equal((await request('/flowpay-version.json','guest.example')).status,404);
  assert.equal((await request('/flowpay-version.json',host,'POST')).status,404);

  for (const file of ['/private-banking.js','/private-banking-model.js','/private-assets/chart.js','/private-assets/supabase.js',
    '/private-assets/css/tailwind.css','/private-assets/css/icons.css','/private-assets/webfonts/fa-solid-900.woff2']) {
    const response = await request(file);
    assert.equal(response.status,200,file);
    assert.equal(response.headers['x-content-type-options'],'nosniff');
    assert.equal((await request(file,'guest.example')).status,404);
  }
  assert.match((await request('/private-assets/css/tailwind.css')).body,/\.bg-slate-50/);
  const manifestResponse=await request('/private-app.webmanifest');
  assert.equal(manifestResponse.status,200);
  const manifest=JSON.parse(manifestResponse.body);
  assert.equal(manifest.start_url,'/private-banking');
  assert.equal(manifest.scope,'/private-banking');
  assert.equal(manifest.display,'standalone');
  for(const icon of manifest.icons)assert.equal((await request(icon.src)).status,200);

  for (const file of ['/','/index.html','/guest-demo.html','/guest-fuel-averages.html','/manifest.json',
    '/api','/server.js','/private-assets/chart.js.map','/private-assets/../index.html','/cloudflare/wrangler.private-banking.local.toml']) {
    assert.equal((await request(file)).status,404,file);
  }
  assert.equal((await request('/private-banking','guest.example','GET',{'X-Forwarded-Host':host})).status,404);
  assert.equal((await request('/private-banking',host,'POST')).status,404);
  assert.deepEqual(errors,[]);
});
