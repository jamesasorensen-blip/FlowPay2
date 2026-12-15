'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const {createHash} = require('node:crypto');
const preview = require('../private-beta-preview.cjs');
test('preview authorizes before serving fictional data and rejects cross-origin changes',async()=>{
  const password='synthetic-test-only-password';
  const hash=createHash('sha256').update(password).digest('hex');
  assert.throws(()=>preview({},'https://preview.example'));
  const app=express();
  app.use(preview({FLOWPAY_PREVIEW_PASSWORD_SHA256:hash},'https://preview.example'));
  const server=app.listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  const endpoint='http://127.0.0.1:'+server.address().port+'/preview-api';
  const Authorization='Basic '+Buffer.from('developer:'+password).toString('base64');
  try {
    assert.equal((await fetch(endpoint+'/bank-accounts')).status,401);
    const json=await (await fetch(endpoint+'/bank-accounts',{headers:{Authorization}})).json();
    assert.equal(json.accounts.length,2);
    const mutation=Origin=>fetch(endpoint+'/scenario',{method:'POST',
      headers:{Authorization,Origin,'Content-Type':'application/json'},body:'{"scenario":"disconnected"}'});
    assert.equal((await mutation('https://unrelated.example')).status,403);
    assert.equal((await mutation('https://preview.example')).status,200);
    const disconnected=await (await fetch(endpoint+'/bank-accounts',{headers:{Authorization}})).json();
    assert.deepEqual(disconnected.accounts,[]);
    assert.equal((await fetch(endpoint+'/link-token',{headers:{Authorization}})).status,404);
  } finally { server.close(); }
});
