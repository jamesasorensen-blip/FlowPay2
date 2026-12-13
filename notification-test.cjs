'use strict';
const {createHash} = require('node:crypto');
const express = require('express');
const webPush = require('web-push');

const guestOrigin = 'https://flowpay-full-guest-staging.onrender.com';
const kinds = new Set(['test', 'deposit', 'bill', 'purchase']);
const pushPath = /^\/fcm\/send\/[A-Za-z0-9_:~-]{20,350}$/;
const clientKey = /^B[A-Za-z0-9_-]{86}$/;
const authKey = /^[A-Za-z0-9_-]{22}$/;

function validateSubscription(subscription) {
  const endpoint = subscription?.endpoint;
  if (typeof endpoint !== 'string' || endpoint.length > 440) return null;
  let url;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.origin !== 'https://fcm.googleapis.com' || url.username || url.password ||
      url.search || url.hash || !pushPath.test(url.pathname)) return null;
  const {p256dh, auth} = subscription.keys ?? {};
  if (typeof p256dh !== 'string' || typeof auth !== 'string' ||
      !clientKey.test(p256dh) || !authKey.test(auth)) return null;
  return {endpoint: url.href, keys: {p256dh, auth}};
}

function installNotificationTest(router, privateOrigin, send = webPush.sendNotification.bind(webPush)) {
  const keys = webPush.generateVAPIDKeys();
  const recent = new Map();
  const interval = 30000;
  const prefix = '/notification-test';
  const cors = (req, res, next) => {
    res.set('Cache-Control', 'no-store').vary('Origin');
    const origin = req.get('Origin');
    if (origin === guestOrigin || origin === privateOrigin) {
      res.set('Access-Control-Allow-Origin', origin);
      return next();
    }
    if (req.method === 'GET' && !origin) return next();
    return res.sendStatus(403);
  };
  router.get(prefix + '/key', cors, (_req, res) => res.json({key: keys.publicKey}));
  router.options(prefix + '/send', cors, (_req, res) => res
    .set('Access-Control-Allow-Methods', 'POST').set('Access-Control-Allow-Headers', 'Content-Type').sendStatus(204));
  router.post(prefix + '/send', cors, express.json({limit:'2kb'}), async (req, res) => {
    const {kind, subscription} = req.body ?? {};
    const target = validateSubscription(subscription);
    if (!kinds.has(kind) || !target) return res.sendStatus(400);
    const now = Date.now();
    for (const [id, time] of recent) if (time + interval <= now) recent.delete(id);
    const id = createHash('sha256').update(target.endpoint).digest('hex');
    if (recent.has(id) || recent.size >= 12) return res.sendStatus(429);
    recent.set(id, now);
    await new Promise(resolve => setTimeout(resolve, 8000));
    try {
      await send(target, kind, {
        TTL:120, urgency:'high', timeout:6000,
        vapidDetails:{subject:privateOrigin, publicKey:keys.publicKey, privateKey:keys.privateKey}
      });
      return res.sendStatus(204);
    } catch {
      return res.sendStatus(502);
    }
  }, (_error, _req, res, _next) => res.sendStatus(400));
}

module.exports = {installNotificationTest, validateSubscription};
