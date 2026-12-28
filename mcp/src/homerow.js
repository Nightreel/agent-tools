// get_home_row and set_home_row: the two Jellyfin collections that Nightreel shows as rows on Home.
//
// Keeping an order, as seen on Jellyfin 10.10.7, 10.11.11 and 12.4.0:
// - A collection shows its titles in the order they were added only while its DisplayOrder is "Default". In a collection made by
//   request, a title added or taken off, or a library scan, puts that back to release date, UNLESS the collection is locked (LockData).
// - Switching that lock on also locks every title inside at that moment (the server would stop updating those films). So the lock is
//   only ever switched on while the collection is empty. Titles added afterwards are not touched.
// So a collection this tool made is locked before its first title. One that somebody else made is emptied for a moment, once: Nightreel
// shows its own replacement row for an empty collection, never a gap. After that no change ever leaves the row empty.
import { connect, title } from './jellyfin.js';
import { clean, itemId, list, obj, ToolError } from './text.js';

export const ROWS = {
  trending: { name: 'Trending this week', max: 10, instead: 'Until then the row shows the best rated films of the library, titled "Most watched".' },
  documentaries: { name: 'Documentaries', max: 20, instead: 'Until then the row shows titles of the genre Documentary.' },
};
const MAX_IN_COLLECTION = 1000;
/** How long reading one collection may take. */
const READ_MS = 20000;
const REOPEN = 'Nightreel reads this row once when it starts: close it on the TV and open it again to see the change.';

export async function findCollections(api, userId, name) {
  const d = await api.getItems({ userId, Recursive: true, IncludeItemTypes: 'BoxSet', SearchTerm: name, Limit: 100, EnableUserData: false, EnableImages: false });
  const want = name.toLowerCase();
  return list(d.Items, 100)
    .map(obj)
    .filter((c) => c.Type === 'BoxSet' && itemId(c.Id) && typeof c.Name === 'string' && c.Name.trim().toLowerCase() === want)
    .map((c) => itemId(c.Id));
}

async function theCollection(api, userId, name) {
  const found = await findCollections(api, userId, name);
  if (found.length > 1) {
    throw new ToolError(
      'There are ' + found.length + ' collections called "' + name + '" (' + found.join(', ') + '). Which one Nightreel shows is chance, so nothing was guessed or changed. ' +
        'Ask the owner which one is right and to rename the other one in Jellyfin.',
    );
  }
  return found[0] || null;
}

/** The whole description of the collection. It is sent back changed, and the server saves what it gets, so it has to be the real one. */
async function describe(api, userId, id) {
  const about = obj(await api.get('/Items/' + id, { userId }));
  if (itemId(about.Id) !== id || about.Type !== 'BoxSet' || typeof about.Name !== 'string' || !about.Name.trim()) {
    throw new ToolError('The server did not answer with this collection, so its settings were not saved.');
  }
  return about;
}

async function readCollection(api, userId, id, options) {
  const about = await describe(api, userId, id);
  const { items, capped } = await api.all({ userId, ParentId: id, EnableUserData: false, EnableImages: false }, MAX_IN_COLLECTION, { whole: true, until: Date.now() + (options.readMs || READ_MS), keep: title });
  if (capped) throw new ToolError('This collection holds more than ' + MAX_IN_COLLECTION + ' titles. That is too many for a row on Home; make it smaller in Jellyfin first.');
  const titles = items.filter((t) => t.id);
  return { about, titles, ids: titles.map((t) => t.id), fixed: about.DisplayOrder === 'Default' && about.LockData === true };
}

const shown = (t) => t.type === 'movie' || t.type === 'show';

export async function getHomeRow({ row }, config, options) {
  const { name, max, instead } = ROWS[row];
  const api = await connect(config, options);
  const userId = await api.userId();
  const id = await theCollection(api, userId, name);
  if (!id) return { row, collection: name, exists: false, order_is_fixed: false, titles: [], not_shown: 0, note: 'There is no collection with this name. ' + instead };
  const c = await readCollection(api, userId, id, options);
  const visible = c.titles.filter(shown);
  const notes = [];
  if (visible.length === 0) notes.push('The collection holds no film or show. ' + instead);
  if (visible.length > max) notes.push('Only the first ' + max + ' are shown.');
  if (visible.length > 1 && !c.fixed) notes.push('The order is not fixed: the server can go back to release date after a library scan. set_home_row fixes it.');
  return { row, collection: name, exists: true, order_is_fixed: c.fixed, titles: visible.slice(0, max), not_shown: c.titles.length - Math.min(visible.length, max), note: notes.join(' ') };
}

/**
 * The fewest steps from `now` to `want` that never leave less than one right title: what stands right already stays, titles that are
 * new come in first, then the rest goes, then titles that were in the wrong place come back at the end.
 */
export function steps(now, want) {
  let keep = 0;
  for (const id of now) if (id === want[keep]) keep++;
  const kept = new Set(want.slice(0, keep));
  const rest = want.slice(keep);
  const firstOld = rest.findIndex((id) => now.includes(id));
  const lead = firstOld < 0 ? rest : rest.slice(0, firstOld);
  return { addFirst: lead, remove: now.filter((id) => !kept.has(id)), addLast: rest.slice(lead.length) };
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

export async function setHomeRow({ row, item_ids, confirm }, config, options) {
  const { name, max } = ROWS[row];
  const want = item_ids.map(itemId);
  if (want.includes('')) throw new ToolError('One of the ids is not an id of this server. Take them from find_titles.');
  if (new Set(want).size !== want.length) throw new ToolError('One title is in the list twice.');
  if (want.length > max) throw new ToolError('This row shows at most ' + max + ' titles, and the list has ' + want.length + '.');

  const api = await connect(config, options);
  const userId = await api.userId();
  const known = new Map(list((await api.getItems({ userId, ids: want.join(','), EnableUserData: false, EnableImages: false })).Items, 100).map((i) => [itemId(obj(i).Id), title(i)]));
  const strange = want.filter((id) => !known.has(id) || !shown(known.get(id)));
  if (strange.length) throw new ToolError('Not a film or show on this server: ' + strange.join(', ') + '. Nothing was changed. Take the ids from find_titles.');

  let id = await theCollection(api, userId, name);
  const start = id ? await readCollection(api, userId, id, options) : null;
  const before = start ? start.titles : [];
  const out = {
    row,
    collection: name,
    changed: false,
    needs_confirm: false,
    finished: false,
    creates_collection: !id,
    before,
    after: want.map((i) => known.get(i)),
    taken_off: before.filter((t) => !want.includes(t.id)).map((t) => t.title),
    server_holds: before,
    note: '',
  };
  if (start && start.fixed && same(start.ids, want)) return { ...out, finished: true, note: 'The row is like this already. Nothing had to be done.' };
  if (!confirm) {
    return {
      ...out,
      needs_confirm: true,
      note:
        'Nothing was changed. Show the person the list before and after. If they agree, call this again with confirm: true. ' +
        'Titles taken off the row stay in the library. The collection is locked in Jellyfin ("Lock this item to prevent future metadata changes"), because the server can forget the order otherwise; ' +
        'its films are not locked.' + (start && !start.about.LockData && start.ids.length ? ' For that it is emptied and filled again once, which takes a moment.' : '') +
        (before.length ? ' Keep the list "before": it is what to put back if this stops half way.' : ''),
    };
  }

  const add = (ids) => (ids.length ? api.post('/Collections/' + id + '/Items', { ids: ids.join(',') }) : null);
  const takeOff = async (ids) => {
    for (let i = 0; i < ids.length; i += 50) await api.del('/Collections/' + id + '/Items', { ids: ids.slice(i, i + 50).join(',') });
  };

  // Every round looks at what is there and goes on from that, so a second round also mends a first one that broke off.
  let trouble = '';
  let now = null;
  for (let round = 0; round < 2; round++) {
    try {
      if (!id) {
        // (Asked again in the second round: the first answer may have been lost on the way.)
        id = await theCollection(api, userId, name);
        if (!id) id = itemId(obj(await api.post('/Collections', { name })).Id) || null;
        if (!id) throw new ToolError('The server made no collection.');
      }
      now = await readCollection(api, userId, id, options);
      if (!now.fixed) {
        if (now.about.LockData !== true && now.ids.length) await takeOff(now.ids);
        // The server takes the whole description back, so it is read again right before.
        const about = await describe(api, userId, id);
        await api.post('/Items/' + id, {}, { ...about, DisplayOrder: 'Default', LockData: true });
        now = await readCollection(api, userId, id, options);
      }
      const plan = steps(now.ids, want);
      await add(plan.addFirst);
      await takeOff(plan.remove);
      await add(plan.addLast);
      now = await readCollection(api, userId, id, options);
      trouble = '';
      if (same(now.ids, want)) break;
    } catch (err) {
      if (!(err instanceof ToolError)) throw err;
      trouble = err.message;
      now = null;
    }
  }

  // What is really there now, and never an empty row if one more request can help it.
  if (!now && id) {
    try {
      now = await readCollection(api, userId, id, options);
      if (now.ids.length === 0) {
        await add(want);
        now = await readCollection(api, userId, id, options);
      }
    } catch {
      // Then the last reading stands, or none.
    }
  }

  const done = !!now && now.fixed && same(now.ids, want);
  let note;
  if (done) note = 'Done, and read back from the server. ' + REOPEN;
  else if (!now) note = 'It broke off and the server cannot be read, so what the row holds now is NOT known. ' + trouble + ' Run get_home_row when the server answers again, then this tool with the same list: it goes on from what is there.';
  else if (now.ids.length === 0) note = 'It broke off, and the row is empty now. Nightreel shows its own replacement row meanwhile. ' + trouble + ' Run this again with the same list; "before" has what was there.';
  else if (same(now.ids, want)) note = 'The titles are right, but the order could not be fixed for good: the server can go back to release date after a library scan. ' + trouble + ' Run this again.';
  else if (now.fixed && now.ids.length === want.length && want.every((i) => now.ids.includes(i))) {
    note = 'The right titles are there, but this version of Jellyfin (' + api.version + ') does not keep the order. It was seen on 10.11.0; 10.11.11 and 12.4 keep it. Update the server, then run this again.';
  } else note = 'It is not finished: "server_holds" is what the row holds now. ' + trouble + ' Run this again with the same list: it goes on from what is there.';
  return { ...out, changed: !now || !same(now.ids, before.map((t) => t.id)) || !(start && start.fixed), finished: done, server_holds: now ? now.titles : null, note: clean(note, 1000) };
}
