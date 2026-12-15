'use strict';
const express = require('express');
const path = require('path');
const {accessSync} = require('node:fs');
const configurePrivateBanking = require('./private-banking.cjs');

const app = express();
const privateBanking = configurePrivateBanking(process.env);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('X-Frame-Options', 'DENY');
  res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
});

if (privateBanking) {
  const router = express.Router({caseSensitive: true, strict: true});
  const assets = new Map([
    ['/private-banking.js', 'scripts/private-banking.js'],
    ['/private-banking-model.js', 'scripts/private-banking-model.js'],
    ['/private-assets/capital-one.svg', 'scripts/debt-logos/capital-one.svg'],
    ['/private-assets/upstart.png', 'scripts/debt-logos/upstart.png'],
    ['/private-assets/planning/inter.woff2', 'scripts/vendor/planning-fonts/inter-latin-wght-normal.woff2'],
    ['/private-assets/planning/manrope.woff2', 'scripts/vendor/planning-fonts/manrope-latin-wght-normal.woff2']
  ]);
  const vendorFiles = ['chart.js', 'supabase.js', 'css/tailwind.css', 'css/icons.css'];
  for (const font of ['fa-brands-400', 'fa-regular-400', 'fa-solid-900', 'fa-v4compatibility']) {
    for (const extension of ['woff2', 'ttf']) vendorFiles.push(`webfonts/${font}.${extension}`);
  }
  for (const file of vendorFiles) assets.set('/private-assets/' + file, '.private-banking-assets/' + file);
  for (const file of assets.values()) accessSync(path.join(__dirname, file));
  const hostname = new URL(privateBanking.frontend).hostname;

  router.get('/healthz', (_req, res) => res.set('Cache-Control', 'no-store').sendStatus(204));
  router.use((req, res, next) => {
    if (req.hostname !== hostname) return res.sendStatus(404);
    res.set('Cache-Control', 'no-store');
    res.set('Referrer-Policy', 'no-referrer');
    next();
  });
  if (privateBanking.preview) {
    router.use(require('./private-beta-preview.cjs')(process.env, privateBanking.frontend));
    router.get('/', (_req,res)=>res.redirect('/private-banking'));
  }
  if (!privateBanking.preview && hostname === 'flowpay-private-banking-staging.onrender.com') {
    const {installNotificationTest} = require('./notification-test.cjs');
    installNotificationTest(router, new URL(privateBanking.frontend).origin);
    for (const file of ['index.html', 'style.css', 'notify.js', 'worker.js', 'alerts.js']) {
      router.get('/notification-test/' + file, (_req, res) =>
        res.sendFile(path.join(__dirname, 'notification-test', file)));
    }
    router.get('/notification-test/', (_req, res) =>
      res.sendFile(path.join(__dirname, 'notification-test', 'index.html')));
  }
  router.get('/private-app.webmanifest', (_req, res) => {
    res.type('application/manifest+json').send(JSON.stringify({
      id:'/private-banking',name:'FlowPay Private Banking',short_name:'FlowPay Banking',
      start_url:'/private-banking',scope:'/private-banking',display:'standalone',
      theme_color:'#172033',background_color:'#f7f8fc',
      icons:[192,512].map(size=>({src:'/private-icon-'+size+'.png',sizes:size+'x'+size,type:'image/png'}))
    }));
  });
  for (const size of [192,512]) {
    router.get('/private-icon-'+size+'.png', (_req, res) =>
      res.sendFile(path.join(__dirname,'icon-'+size+'.png')));
  }
  router.get('/private-banking', (_req, res) => {
    const {html, csp} = privateBanking.document();
    res.set('Content-Security-Policy', csp).type('html').send(html);
  });
  for (const [route, file] of assets) {
    router.get(route, (_req, res) => res.sendFile(path.join(__dirname, file), {dotfiles: 'allow'}));
  }
  app.use(router, (_req, res) => res.status(404).send('Not found'));
}

// Legacy Plaid endpoints are retired in the public deployment.
app.use('/api', (_req, res) => res.status(410).json({ error: 'Legacy API retired' }));

// Only explicitly approved frontend assets may be served from repository root.
// Do not expose server.js, environment files, Git metadata, package files, or policies.
const publicAssets = new Set([
  'index.html', 'guest-demo.html', 'manifest.json', 'manifest.webmanifest', 'favicon.ico',
  'icon-192.png', 'icon-512.png', 'sw.js', 'service-worker.js'
]);
const assetAliases = new Map([
  ['manifest.webmanifest', 'manifest.json'],
  ['favicon.ico', 'icon-192.png']
]);
app.get('/', (_req, res) => res.sendFile(path.join(__dirname, 'index.html')));
app.get('/guest-fuel-averages.html', (_req, res) => {
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.sendFile(path.join(__dirname, 'guest-fuel-averages.html'));
});
app.get('/:filename', (req, res, next) => {
  if (!publicAssets.has(req.params.filename)) return next();
  const filename = assetAliases.get(req.params.filename) || req.params.filename;
  if (req.params.filename === 'manifest.webmanifest') res.type('application/manifest+json');
  res.sendFile(path.join(__dirname, filename), err => {
    if (err?.status === 404 && !res.headersSent) return next();
    if (err && !res.headersSent) next(err);
  });
});
app.use((_req, res) => res.status(404).send('Not found'));

const port = Number(process.env.PORT) || 3000;
app.listen(port, () => console.log('FlowPay frontend server listening'));
