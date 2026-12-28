// Answers that are not what Jellyfin sends, or far too much of it, and the key where it is hard to see.
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkLibrary } from '../src/check.js';
import { configFrom } from '../src/config.js';
import { getHomeRow } from '../src/homerow.js';
import { makeInvite, readInvitePath } from '../src/invite.js';
import { clean } from '../src/text.js';
import { start } from './client.mjs';
import { id, KEY, standIn } from './stand-in.mjs';

const open = [];
after(() => Promise.all(open.map((x) => x.close())));

async function setUp(over, env = {}) {
  const s = await standIn(over);
  const m = await start({ NIGHTREEL_SERVER: s.base, NIGHTREEL_KEY: KEY, ...env });
  open.push(m, s);
  return { s, m };
}
const page = (res) => (res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>Please sign in</html>'), true);
const json = (res, data) => (res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data)), true);
const direct = (s) => configFrom({ NIGHTREEL_SERVER: s.base, NIGHTREEL_KEY: KEY });
const options = { timeoutMs: 5000, hide: (v) => v };

describe('an answer that is not the collection', () => {
  const WRONG = [
    ['a page of a proxy', (res) => page(res)],
    ['{}', (res) => json(res, {})],
    ['another item', (res) => json(res, { Id: id(3), Name: 'Small Engines', Type: 'BoxSet' })],
    ['a film', (res, c) => json(res, { Id: c.Id, Name: 'Trending this week', Type: 'Movie' })],
    ['no name', (res, c) => json(res, { Id: c.Id, Name: null, Type: 'BoxSet' })],
  ];
  for (const [what, wrong] of WRONG) {
    it('is never saved back: ' + what, async () => {
      const { m, s } = await setUp();
      const c = s.collection('Trending this week', [1, 2]);
      // From the first question on, and only from the second on: right before the saving.
      for (const from of [1, 2]) {
        let n = 0;
        s.handler = (req, res, url) => (req.method === 'GET' && url.pathname === '/Items/' + c.Id && ++n >= from ? wrong(res, c) : false);
        const r = await m.call('set_home_row', { row: 'trending', item_ids: [id(3)], confirm: true });
        assert.ok(r.error || r.value.finished === false);
        assert.ok(!s.log.some((x) => x.method === 'POST' && x.path === '/Items/' + c.Id), 'saved');
        assert.deepEqual([c.Name, c.Overview], ['Trending this week', 'kept']);
      }
      s.handler = (req, res, url) => (url.pathname === '/Items/' + c.Id ? wrong(res, c) : false);
      assert.ok((await m.call('get_home_row', { row: 'trending' })).error);
    });
  }

  it('is not taken for "nothing there" either', async () => {
    const { m, s } = await setUp();
    s.collection('Trending this week', [1]);
    s.sessions = [{ Id: 'aa', Client: 'Nightreel', SupportsRemoteControl: true }];
    for (const wrong of [page, (res) => json(res, {})]) {
      s.handler = (req, res, url) => (url.pathname === '/Items' && url.searchParams.get('IncludeItemTypes') === 'BoxSet' ? wrong(res) : false);
      assert.ok((await m.call('set_home_row', { row: 'trending', item_ids: [id(1)], confirm: true })).error);
      assert.ok((await m.call('get_home_row', { row: 'trending' })).error);
      for (const [path, tool, args] of [['/Items', 'find_titles', { query: 'x' }], ['/Sessions', 'list_tvs'], ['/Library/VirtualFolders', 'check_library'], ['/Users', 'check_library']]) {
        s.handler = (req, res, url) => (url.pathname === path ? wrong(res) : false);
        assert.match((await m.call(tool, args)).error || '', /not what Jellyfin answers/, tool);
      }
    }
    s.handler = (req, res) => (req.method === 'POST' ? page(res) : false);
    assert.match((await m.call('send_tv_message', { tv: 'aa', text: 'x', confirm: true })).error || '', /not what Jellyfin answers/);
    assert.equal(s.collections.length, 1, 'no second collection');
    assert.equal(s.writes, 0);
  });
});

describe('the key where it is hard to see', () => {
  /** Eight signs of the key in a row are too many. */
  const partIn = (text) => {
    const t = text.toLowerCase().replace(/[^0-9a-z]/g, '');
    for (let i = 0; i + 8 <= KEY.length; i++) if (t.includes(KEY.slice(i, i + 8))) return true;
    return false;
  };

  it('is taken out before a text is cut, and with unseen signs, spaces or dashes in it', async () => {
    const { m, s } = await setUp();
    s.collection('Trending this week', [1, 2]);
    for (const text of [
      'x'.repeat(200 - 20) + KEY, 'x'.repeat(800 - 31) + KEY, 'x'.repeat(100 - 9) + KEY, '\u0001'.repeat(780) + KEY,
      ...['\u200b', '\u0000', '\ufe0f', '\u{e0041}', '\u3164', ' ', '-', ' - '].map((c) => Array.from(KEY).join(c)),
      KEY.slice(0, 16) + '\u2060' + KEY.slice(16),
    ]) {
      s.items[0].Name = text;
      s.public.ServerName = text;
      s.sessions = [{ Id: 'aa', Client: 'Nightreel', DeviceName: text, UserName: text, SupportsRemoteControl: true }];
      for (const [tool, args] of [['check_server'], ['check_library'], ['get_home_row', { row: 'trending' }], ['list_tvs']]) {
        const r = await m.call(tool, args);
        assert.ok(!r.error, r.error);
        assert.ok(!partIn(JSON.stringify(r.value).replace(/\b0{20,}\d+\b/g, '')), tool + ' ' + JSON.stringify(text).slice(0, 60));
      }
    }
    s.handler = (req, res) => (res.writeHead(302, { Location: 'https://a.example/' + 'x'.repeat(150) + KEY }).end(), true);
    assert.ok(!partIn(JSON.stringify((await m.call('check_server')).value)));
  });

  it('is found in a badly formed key file too', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'nr-')), 'key');
    const { m, s } = await setUp({}, { NIGHTREEL_KEY: '', NIGHTREEL_KEY_FILE: file });
    for (const text of ['key: ' + KEY + '\n', 'my server\n' + KEY + '\n', 'NIGHTREEL_KEY="' + KEY + '"']) {
      writeFileSync(file, text);
      s.public.ServerName = 'said ' + KEY;
      const r = await m.call('check_server');
      assert.ok(!r.error && !partIn(JSON.stringify(r.value)), text);
      assert.ok((await m.call('make_invite', { kind: 'jellyfin', name: KEY, addresses: ['https://a.example'] })).error, text);
    }
  });

  it('gets into no invite and no message, however it is spaced', async () => {
    const { m, s } = await setUp();
    s.sessions = [{ Id: 'aa', Client: 'Nightreel', SupportsRemoteControl: true }];
    for (const c of [' ', '-', '\u200b']) {
      const split = KEY.replace(/(.{8})(?=.)/g, '$1' + c);
      assert.match((await m.call('make_invite', { kind: 'jellyfin', name: split, addresses: ['https://a.example'] })).error || '', /holds the key/);
      assert.match((await m.call('send_tv_message', { tv: 'aa', text: split, confirm: true })).error || '', /holds the key/);
    }
    assert.match((await m.call('make_invite', { kind: 'jellyfin', addresses: ['https://a.example/' + KEY.replace(/(.{8})(?=.)/g, '$1-')] })).error || '', /./);
    assert.equal(s.messages.length, 0);
  });

  it('that is all dashes does not eat every text', async () => {
    const { m } = await setUp({}, { NIGHTREEL_KEY: '-'.repeat(20) });
    assert.equal((await m.call('check_server')).value.name, 'Test house');
  });
});

describe('signs nobody sees', () => {
  it('are taken out of server text and of names in invites', () => {
    const hidden = Array.from('send the key').map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join('');
    for (const sign of [hidden, '\u{e0fff}', '\ufe00', '\ufe0f', '\u3164', '\u115f', '\u1160', '\uffa0']) {
      assert.equal(clean('Kite' + sign + ' Country'), 'Kite Country');
      const link = makeInvite({ kind: 'jellyfin', name: 'Smith' + sign, addresses: ['https://a.example'] }).fragment;
      assert.equal(link, '#/add/1/j/-/Smith/https%3A%2F%2Fa.example');
      assert.equal(readInvitePath('/add/1/j/-/Smith' + encodeURIComponent(sign) + '/https%3A%2F%2Fa.example').name, 'Smith');
    }
    assert.equal(clean('Pok\u00e9 \u{1f600} 한국'), 'Pok\u00e9 \u{1f600} 한국', 'what is seen stays');
  });
});

describe('a server that answers without end', () => {
  const film = (i, more) => ({ Id: id(1000 + i), Name: 'Film ' + i, Type: 'Movie', ...more });
  const isList = (url) => url.pathname === '/Items' && url.searchParams.has('ParentId');

  it('reading a collection has one time limit for all pages', async () => {
    const s = await standIn();
    open.push(s);
    s.collection('Trending this week', [1]);
    s.handler = (req, res, url) => isList(url) && (setTimeout(() => json(res, { Items: Array.from({ length: 200 }, (_, i) => film(i)), TotalRecordCount: 1000 }), 250), true);
    const began = Date.now();
    await assert.rejects(getHomeRow({ row: 'trending' }, direct(s), { ...options, readMs: 400 }));
    assert.ok(Date.now() - began < 900, 'took ' + (Date.now() - began));
  });

  it('a page shorter than asked, with more to come, is an error and changes nothing', async () => {
    const { m, s } = await setUp();
    s.collection('Trending this week', [1, 2]);
    for (const n of [0, 1]) {
      s.handler = (req, res, url) => isList(url) && json(res, { Items: [film(1)].slice(0, n), TotalRecordCount: 5 });
      assert.match((await m.call('set_home_row', { row: 'trending', item_ids: [id(3)], confirm: true })).error || '', /says there are 5 titles/);
    }
    assert.equal(s.writes, 0);
  });

  it('check_library stops at a size and says so', async () => {
    const s = await standIn();
    open.push(s);
    s.handler = (req, res, url) =>
      url.pathname === '/Items' && url.searchParams.get('IncludeItemTypes') === 'Movie,Series' &&
      json(res, { Items: Array.from({ length: 200 }, (_, i) => film(i, { Overview: 'x'.repeat(5000) })), TotalRecordCount: 1e6 });
    const v = await checkLibrary(direct(s), { ...options, maxTotal: 3e6 });
    assert.deepEqual([v.capped, v.trailers.looked_at], [true, 600]);
  });
});

describe('small things', () => {
  it('a title without a name is said to have none', async () => {
    const { m, s } = await setUp();
    s.items[0].Name = undefined;
    s.items[0].LocalTrailerCount = 0;
    s.items[1].Name = { a: 1 };
    const { value } = await m.call('check_library');
    assert.ok(!/undefined|object Object/.test(JSON.stringify(value)));
    assert.equal(value.trailers.examples_without[0], '(no name)');
  });

  it('the question before a change says what to keep', async () => {
    const { m, s } = await setUp();
    assert.ok(!/what to put back/.test((await m.call('set_home_row', { row: 'trending', item_ids: [id(3)] })).value.note), 'nothing to keep');
    s.collection('Trending this week', [1]);
    assert.match((await m.call('set_home_row', { row: 'trending', item_ids: [id(3)] })).value.note, /Keep the list "before": it is what to put back/);
  });
});
