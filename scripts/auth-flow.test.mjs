import test from 'node:test';
import assert from 'node:assert/strict';
import { authFlow, accountError } from '../src/lib/authFlow.ts';

test('the API destination survives provider callbacks and password reset', () => {
  assert.deepEqual(authFlow('?next=api'), {
    api: true, returnTo: '/pricing#api', callback: '/pricing?open=api', recovery: '/login?next=api',
  });
});

test('account destinations remain local and never repeat arbitrary query parameters', () => {
  for (const value of ['', '?next=/terms', '?next=https://example.org', '?next=api%23partner', '?next=//example.org']) {
    assert.deepEqual(authFlow(value), {api:false,returnTo:'/', callback:'/', recovery:'/login'});
  }
  assert.equal(authFlow('?next=api&extra=1').recovery,'/login?next=api');
});

test('service errors give a useful path and do not echo an upstream message', () => {
  for (const [code,status,message] of [
    ['other',503,/connection/], ['other',429,/Wait/], ['otp_expired',400,/new recovery link/],
    ['invalid_credentials',400,/Forgot password/], ['email_not_confirmed',400,/inbox/],
    ['weak_password',400,/stronger/], ['same_password',400,/not used/], ['not safe to show',400,/Review the details/],
  ]) {
    const text = accountError(code,status);
    assert.match(text,message);
    assert.ok(!text.includes(code));
  }
});

import { captureFirstTouch, publicTouch } from '../src/lib/attribution.ts';

test('stored campaign attribution excludes callback details, unexpected properties and referrer paths', () => {
  const legacy = {
    landing_path: '/login?code=example#extra', referrer:'https://example.org/account/1?ref=2', unexpected: 1,
    utm_source: 'example', utm_campaign: 'launch',
  };
  const allowed = publicTouch(legacy);
  assert.equal(allowed.utm_source, 'example');
  assert.equal(allowed.utm_campaign, 'launch');
  assert.equal(allowed.landing_path, '/login');
  assert.equal(allowed.referrer, 'https://example.org');
  assert.ok(!('unexpected' in allowed));
  assert.equal(publicTouch({referrer:'malformed'}).referrer,null);
  let saved = JSON.stringify(legacy);
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem: () => saved, setItem: (_, value) => {saved=value;},
  }});
  try {
    assert.deepEqual(captureFirstTouch(), allowed);
    assert.deepEqual(JSON.parse(saved), allowed);
    assert.deepEqual(captureFirstTouch(), allowed);
  } finally {
    if(descriptor) Object.defineProperty(globalThis,'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});
