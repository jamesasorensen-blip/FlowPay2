'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');
const {installNotificationTest, validateSubscription} = require('../notification-test.cjs');

const privateOrigin = 'https://flowpay-private-banking-staging.onrender.com';
const guestOrigin = 'https://flowpay-full-guest-staging.onrender.com';
const subscription = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/' + 'a'.repeat(50),
  keys: {p256dh:'B' + 'a'.repeat(86), auth:'a'.repeat(22)}
};

test('subscription must point to the Android push provider with an exact HTTPS path', () => {
  assert.deepEqual(validateSubscription(subscription), subscription);
  for (const endpoint of [
    'http://fcm.googleapis.com/fcm/send/' + 'a'.repeat(50),
    'https://example.com/fcm/send/' + 'a'.repeat(50),
    'https://x@fcm.googleapis.com/fcm/send/' + 'a'.repeat(50),
    subscription.endpoint + '?redirect=1'
  ]) assert.equal(validateSubscription({...subscription, endpoint}), null);
});

test('only staging origins can relay a fixed sample and duplicate requests are rejected', async () => {
  const app = express(), calls = [];
  installNotificationTest(app, privateOrigin, async (...args) => calls.push(args));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening',resolve));
  try {
    const base = 'http://127.0.0.1:' + server.address().port + '/notification-test/';
    const key = await fetch(base + 'key', {headers:{Origin:guestOrigin}});
    assert.equal(key.headers.get('access-control-allow-origin'), guestOrigin);
    assert.deepEqual(Object.keys(await key.json()), ['key']);
    const post = (origin, kind) => fetch(base+'send',{
      method:'POST', headers:{Origin:origin,'Content-Type':'application/json'},
      body:JSON.stringify({kind,subscription})
    });
    assert.equal((await post('https://example.com','test')).status,403);
    assert.equal((await post(guestOrigin,'arbitrary text')).status,400);
    const first = post(guestOrigin,'purchase');
    await new Promise(resolve => setTimeout(resolve,100));
    assert.equal((await post(privateOrigin,'purchase')).status,429);
    assert.equal((await first).status,204);
    assert.equal(calls.length,1);
    assert.deepEqual(calls[0].slice(0,2),[subscription,'purchase']);
  } finally {
    server.close();
  }
});
