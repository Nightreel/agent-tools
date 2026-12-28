import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { checkAddress, withScheme } from '../src/address.js';
import { makeInvite, readInvitePath } from '../src/invite.js';
import { start } from './client.mjs';
import { KEY } from './stand-in.mjs';

const ID = '0123456789abcdef0123456789abcdef';
const make = (o) => makeInvite({ kind: 'jellyfin', addresses: ['https://media.example.org'], ...o }).fragment;

describe('invite tools', () => {
  let m;
  before(async () => (m = await start({ NIGHTREEL_KEY: KEY })));
  after(() => m.close());

  it('make the example of the published format, and read it back', async () => {
    const r = (await m.call('make_invite', { kind: 'jellyfin', server_id: ID, name: 'Smith Family', addresses: ['https://media.example.org'] })).value;
    assert.equal(r.fragment, '#/add/1/j/' + ID + '/Smith%20Family/https%3A%2F%2Fmedia.example.org');
    assert.deepEqual([r.link, r.usable_now], [null, false]);
    assert.match(r.note, /no public address yet/);
    const withPage = (await m.call('make_invite', { kind: 'plex', addresses: ['http://10.0.0.5:32400', 'https://a.example'], page: 'https://watch.example' })).value;
    assert.ok(withPage.link.startsWith('https://watch.example/#/add/1/p/-/-/'));
    const back = (await m.call('read_invite', { link: withPage.link })).value;
    assert.deepEqual([back.valid, back.kind, back.addresses], [true, 'plex', ['https://a.example', 'http://10.0.0.5:32400']]);
    assert.equal((await m.call('read_invite', { link: 'https://watch.example/#/add/1/j/-/x/https%3A%2F%2Fa.example%2F%3Fapi_key%3D1' })).value.valid, false);
  });

  it('refuse what holds a secret', async () => {
    for (const o of [
      { addresses: ['https://me:pw@a.example'] },
      { addresses: ['https://a.example/?api_key=1'] },
      { addresses: ['https://a.example/#x'] },
      { addresses: ['https://a.example/k/9f8e7d6c5b4a39281706f5e4'] },
      { addresses: ['http://a.example'] },
      { name: 'my key ' + KEY },
      { page: 'http://watch.example' },
      { page: 'https://watch.example/?token=1' },
    ]) {
      const r = await m.call('make_invite', { kind: 'jellyfin', addresses: ['https://a.example'], ...o });
      assert.ok(r.error, JSON.stringify(o));
      assert.ok(!r.error.includes(KEY) && !r.error.includes('9f8e7d6c'));
    }
  });
});

// Fixed examples: a change here breaks links that people already have.
const LONG = 'https://a.example/' + 'long-path/'.repeat(25);
const MADE = [
  [{}, '#/add/1/j/-/-/https%3A%2F%2Fmedia.example.org'],
  [{ kind: 'any', addresses: ['HTTPS://Media.Example.ORG:443//'] }, '#/add/1/a/-/-/https%3A%2F%2Fmedia.example.org'],
  [{ kind: 'emby', name: "Smith's (family) *!" }, '#/add/1/e/-/Smith%27s%20%28family%29%20%2A%21/https%3A%2F%2Fmedia.example.org'],
  [{ kind: 'plex', server_id: ID, addresses: ['http://192.168.1.20:8096', 'https://media.example.org/x/'] }, '#/add/1/p/' + ID + '/-/http%3A%2F%2F192.168.1.20%3A8096/https%3A%2F%2Fmedia.example.org%2Fx'],
  [{ name: 'بيت' }, '#/add/1/j/-/%D8%A8%D9%8A%D8%AA/https%3A%2F%2Fmedia.example.org'],
  [{ name: 'a\u202eb\nc \ud83d' }, '#/add/1/j/-/a%20b%20c/https%3A%2F%2Fmedia.example.org'],
  [{ name: 'x'.repeat(90) }, '#/add/1/j/-/' + 'x'.repeat(60) + '/https%3A%2F%2Fmedia.example.org'],
  [{ name: 'خ'.repeat(60) }, '#/add/1/j/-/-/https%3A%2F%2Fmedia.example.org'],
  [{ addresses: ['https://ex\u0430mple.org'] }, '#/add/1/j/-/-/https%3A%2F%2Fxn--exmple-4nf.org'],
  [{ addresses: ['http://[fd00::1]:8096'] }, '#/add/1/j/-/-/http%3A%2F%2F%5Bfd00%3A%3A1%5D%3A8096'],
  [{ name: 'Home', addresses: [LONG] }, '#/add/1/j/-/Home/' + encodeURIComponent(LONG.slice(0, -1))],
];

describe('the format', () => {
  it('stays the same, letter by letter', () => {
    for (const [given, link] of MADE) assert.equal(make(given), link);
    assert.throws(() => make({ addresses: [LONG + LONG] }), /too long/);
  });

  it('is read back, the internet address first, and nothing damaged is', () => {
    assert.deepEqual(readInvitePath(MADE[3][1].slice(1)), { type: 'plex', id: ID, name: '', addresses: ['https://media.example.org/x', 'http://192.168.1.20:8096'] });
    const good = '/add/1/j/' + ID + '/Smith/https%3A%2F%2Fmedia.example.org';
    assert.ok(readInvitePath(good));
    for (const bad of [
      '', '/add', good.replace('/1/', '/2/'), good.replace('/j/', '/x/'), good.replace('/j/', '/constructor/'), good.replace('Smith', '%E0%A4%A'), good + '/token', good + '/', good + '%3Fapi_key%3D1',
      good + '/https%3A%2F%2Fb.example/https%3A%2F%2Fc.example', good.replace('https', 'http'), good.replace(ID, 'a%2Fb'), good + 'a'.repeat(400), good.slice(0, 45),
    ]) assert.equal(readInvitePath(bad), null, bad);
  });
});

describe('the address rule', () => {
  it('allows https anywhere and http only at home', () => {
    for (const a of ['https://media.example.org', 'http://10.0.0.5', 'http://172.16.0.1', 'http://172.31.0.1:8096', 'http://192.168.1.20:8096', 'http://127.0.0.1', 'http://localhost:8096', 'http://nas.local', 'http://[::1]', 'http://[fd00::1]:8096', 'http://[fe80::1]']) assert.equal(checkAddress(a).ok, true, a);
    for (const a of ['http://media.example.org', 'http://172.15.0.1', 'http://172.32.0.1', 'http://192.169.1.1', 'http://10.0.0.300', 'http://nas.local.example.org', 'http://[2001:db8::1]', 'ftp://10.0.0.5', 'https://u:p@media.example.org', 'media.example.org', '']) assert.equal(checkAddress(a).ok, false, a);
    assert.equal(withScheme('192.168.1.20:8096'), 'http://192.168.1.20:8096');
    assert.equal(withScheme('media.example.org'), 'https://media.example.org');
    assert.equal(withScheme('[fd00::1]:8096'), 'http://[fd00::1]:8096');
  });
});
