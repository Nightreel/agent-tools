// The BUILT file against real servers, through a real MCP client: Jellyfin on 8096, Emby on 8097, Plex on 32400, all throwaway, with
// invented films. Never point it at a server that is in use: the two row collections are thrown away and made anew.
// NIGHTREEL_LAB=1 says that this is such a server; without it nothing here runs. NIGHTREEL_LAB_DIR = a folder with the file `key`, an API key
// of that Jellyfin (otherwise "lab" in the folder for temporary files). The administrator there is called "owner"; NIGHTREEL_LAB_PASSWORD = the
// password. Needs at least five films, one of them "Harbour Lights" with the only trailer file, and one show.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { start } from '../client.mjs';

const LAB = process.env.NIGHTREEL_LAB_DIR || join(tmpdir(), 'lab');
const JELLYFIN = process.env.NIGHTREEL_LAB_JELLYFIN || 'http://127.0.0.1:8096';
const EMBY = 'http://127.0.0.1:8097';
const PLEX = 'http://127.0.0.1:32400';
const USER = { Username: 'owner', Pw: process.env.NIGHTREEL_LAB_PASSWORD || 'lab-owner-1' };
const keyFile = LAB + '/key';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

describe('real servers', { skip: process.env.NIGHTREEL_LAB !== '1' ? 'NIGHTREEL_LAB=1 is not set' : existsSync(keyFile) ? false : 'no lab here' }, () => {
  const key = existsSync(keyFile) ? readFileSync(keyFile, 'utf8').trim() : '';
  let m;
  let admin;
  let films;
  const api = async (method, path, body) => {
    const r = await fetch(JELLYFIN + path, { method, headers: { Authorization: `MediaBrowser Token="${key}"`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const text = await r.text();
    assert.ok(r.ok, method + ' ' + path + ' ' + r.status);
    return text ? JSON.parse(text) : null;
  };
  const collections = async () => (await api('GET', `/Items?userId=${admin}&Recursive=true&IncludeItemTypes=BoxSet`)).Items;
  const dropRows = async () => {
    for (const c of await collections()) if (/^(trending this week|documentaries)$/i.test(c.Name)) await api('DELETE', '/Items/' + c.Id);
  };
  /** As the app asks it: with the token of a signed-in viewer and no sort. */
  const asTheApp = async (id, token) =>
    (await (await fetch(`${JELLYFIN}/Items?ParentId=${id}&IncludeItemTypes=Movie,Series&Limit=20`, { headers: { Authorization: `MediaBrowser Token="${token}"` } })).json()).Items.map((i) => i.Id);
  const noFilmLocked = async () =>
    assert.ok(!(await api('GET', `/Items?userId=${admin}&Recursive=true&IncludeItemTypes=Movie,Series,Episode&Fields=Settings`)).Items.some((i) => i.LockData), 'a film was locked');

  async function openTv(client, device, deviceId) {
    const who = (token) => `MediaBrowser Client="${client}", Device="${device}", DeviceId="${deviceId}", Version="1.0"` + (token ? `, Token="${token}"` : '');
    const signedIn = await (await fetch(JELLYFIN + '/Users/AuthenticateByName', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: who() }, body: JSON.stringify(USER) })).json();
    const token = signedIn.AccessToken;
    await fetch(JELLYFIN + '/Sessions/Capabilities/Full', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: who(token) }, body: JSON.stringify({ PlayableMediaTypes: ['Video'], SupportedCommands: ['DisplayMessage'], SupportsMediaControl: true }) });
    const socket = new WebSocket(`${JELLYFIN.replace('http', 'ws')}/socket?ApiKey=${token}&deviceId=${deviceId}`);
    const got = [];
    socket.onmessage = (e) => {
      const d = JSON.parse(e.data);
      if (d.MessageType === 'GeneralCommand') got.push(d.Data);
    };
    await new Promise((r, no) => ((socket.onopen = r), (socket.onerror = no)));
    return { token, got, close: () => new Promise((r) => ((socket.onclose = r), socket.close())) };
  }

  before(async () => {
    m = await start({ NIGHTREEL_SERVER: JELLYFIN, NIGHTREEL_KEY_FILE: keyFile });
    admin = (await api('GET', '/Users')).find((u) => u.Policy.IsAdministrator).Id;
    await dropRows();
    films = (await api('GET', `/Items?userId=${admin}&Recursive=true&IncludeItemTypes=Movie&SortBy=SortName`)).Items;
    assert.ok(films.length >= 5);
  });
  after(async () => {
    await m.close();
    for (const text of [m.seen.answers, m.seen.stderr]) assert.ok(!text.includes(key), 'the key is in an answer');
  });

  it('check_server knows the three kinds', async () => {
    for (const [address, kind] of [[JELLYFIN, 'jellyfin'], [EMBY, 'emby'], [PLEX, 'plex']]) {
      const { value } = await m.call('check_server', { address });
      console.log(kind, value.version, JSON.stringify(value.findings.map((f) => f.level + ': ' + f.what)));
      assert.deepEqual([value.kind, value.ready_for_nightreel], [kind, true]);
      assert.equal(value.findings.filter((f) => f.level === 'warning').length, 1, 'only the remark about plain http');
    }
  });

  it('Quick Connect switched off is found', async () => {
    const c = await api('GET', '/System/Configuration');
    await api('POST', '/System/Configuration', { ...c, QuickConnectAvailable: false });
    try {
      const { value } = await m.call('check_server');
      assert.equal(value.ready_for_nightreel, false);
      assert.match(JSON.stringify(value.findings), /Quick Connect is off/);
    } finally {
      await api('POST', '/System/Configuration', { ...c, QuickConnectAvailable: true });
    }
  });

  it('the Jellyfin tools say so on Emby and Plex', async () => {
    for (const address of [EMBY, PLEX]) {
      const other = await start({ NIGHTREEL_SERVER: address, NIGHTREEL_KEY_FILE: keyFile });
      assert.match((await other.call('get_home_row', { row: 'trending' })).error, /Jellyfin only/);
      await other.close();
    }
  });

  it('check_library and find_titles read the library', async () => {
    const { value } = await m.call('check_library');
    console.log(JSON.stringify(value));
    assert.equal(value.totals.movies_and_shows, films.length + 1);
    assert.deepEqual([value.trailers.with, value.capped], [1, false]);
    assert.equal(value.intro_marks_sample.looked_at, films.length + value.totals.episodes);
    const found = (await m.call('find_titles', { query: 'harbour' })).value;
    assert.match(found.titles[0].title, /^Harbour Lights/);
  });

  it('a new row keeps its order for a viewer, also after a library scan, and no film gets locked', async () => {
    const want = [films[4].Id, films[0].Id, films[3].Id, films[1].Id];
    assert.equal((await m.call('set_home_row', { row: 'documentaries', item_ids: want })).value.needs_confirm, true);
    assert.equal((await collections()).filter((c) => c.Name === 'Documentaries').length, 0, 'nothing before confirm');
    const { value } = await m.call('set_home_row', { row: 'documentaries', item_ids: want, confirm: true });
    assert.equal(value.finished, true, value.note);
    const id = (await collections()).find((c) => c.Name === 'Documentaries').Id;
    const tv = await openTv('Nightreel', 'Lab phone', 'lab-reader');
    await tv.close();
    assert.deepEqual(await asTheApp(id, tv.token), want);
    const scan = (await api('GET', '/ScheduledTasks')).find((t) => t.Key === 'RefreshLibrary').Id;
    await api('POST', '/ScheduledTasks/Running/' + scan);
    do await wait(500); while ((await api('GET', '/ScheduledTasks/' + scan)).State !== 'Idle');
    await wait(1500);
    assert.deepEqual(await asTheApp(id, tv.token), want, 'after the scan');
    await noFilmLocked();
  });

  it('a row made by hand is taken over, then goes from list to list', async () => {
    await api('POST', `/Collections?name=${encodeURIComponent('Trending This Week')}&ids=${[0, 1, 2].map((i) => films[i].Id)}`);
    const before = (await m.call('get_home_row', { row: 'trending' })).value;
    assert.deepEqual([before.exists, before.order_is_fixed, before.titles.length], [true, false, 3]);
    for (const order of [[2, 1, 0], [3, 4], [4, 2, 3], [1], [0, 1]]) {
      const want = order.map((i) => films[i].Id);
      const { value } = await m.call('set_home_row', { row: 'trending', item_ids: want, confirm: true });
      assert.equal(value.finished, true, value.note);
      const row = (await m.call('get_home_row', { row: 'trending' })).value;
      assert.deepEqual([row.order_is_fixed, row.titles.map((t) => t.id)], [true, want]);
    }
    assert.equal((await collections()).filter((c) => /trending/i.test(c.Name)).length, 1);
    await noFilmLocked();
  });

  it('two collections with the name are not guessed between', async () => {
    await api('POST', `/Collections?name=${encodeURIComponent('trending this week')}&ids=${films[0].Id}`);
    const n = (await collections()).filter((c) => /trending/i.test(c.Name)).length;
    // (Jellyfin may take the same folder for both: then there is still one.)
    const r = await m.call('get_home_row', { row: 'trending' });
    if (n > 1) assert.match(r.error, /collections called/);
    else assert.equal(r.error, null);
    console.log('collections after a second one of that name: ' + n);
    await dropRows();
    // Both rows are left filled.
    for (const [row, order] of [['trending', [3, 1, 4]], ['documentaries', [4, 0, 2, 5]]]) {
      assert.equal((await m.call('set_home_row', { row, item_ids: order.filter((i) => films[i]).map((i) => films[i].Id), confirm: true })).value.finished, true);
    }
  });

  it('a message arrives on the live connection of a TV, and on no other device', async () => {
    const tv = await openTv('Nightreel', 'Living room TV', 'lab-tv-1');
    const other = await openTv('Somebody else', 'Kitchen', 'lab-tv-2');
    const { tvs } = (await m.call('list_tvs')).value;
    assert.deepEqual(tvs.map((t) => t.name), ['Living room TV']);
    const text = 'Movie night is ready ❤ "now"';
    assert.equal((await m.call('send_tv_message', { tv: tvs[0].tv, text })).value.sent, false);
    await wait(500);
    assert.equal(tv.got.length, 0);
    assert.equal((await m.call('send_tv_message', { tv: tvs[0].tv, text, seconds: 12, confirm: true })).value.sent, true);
    await wait(500);
    console.log(JSON.stringify(tv.got));
    assert.deepEqual(tv.got.map((d) => [d.Name, d.Arguments.Text, String(d.Arguments.TimeoutMs)]), [['DisplayMessage', text, '12000']]);
    const kitchen = (await api('GET', '/Sessions')).find((s) => s.DeviceId === 'lab-tv-2').Id;
    assert.match((await m.call('send_tv_message', { tv: kitchen, text, confirm: true })).error, /No TV with Nightreel/);
    assert.equal(other.got.length, 0);
    await tv.close();
    await other.close();
    await wait(300);
    assert.match((await m.call('send_tv_message', { tv: tvs[0].tv, text, confirm: true })).error, /No TV with Nightreel/);
  });
});
