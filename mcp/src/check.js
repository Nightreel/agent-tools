// check_server and check_library.
import { serverBase } from './address.js';
import { ask, isRedirect } from './http.js';
import { identify, KIND_NAMES, OLDEST } from './identify.js';
import { connect, title } from './jellyfin.js';
import { findCollections, ROWS } from './homerow.js';
import { clean, itemId, list, obj, ToolError, versionAtLeast } from './text.js';

const ok = (what) => ({ level: 'ok', what, fix: '' });
const warning = (what, fix) => ({ level: 'warning', what, fix });
const problem = (what, fix) => ({ level: 'problem', what, fix });

/** Any page that is not the server's own; the name leads nowhere. */
const OTHER_PAGE = 'https://nightreel-check.invalid';

/** May a page from another address ask this server, with the header the app needs? */
async function browserCheck(base, kind, options) {
  const need = kind === 'emby' ? ['x-emby-authorization', 'x-emby-token'] : ['authorization'];
  const allows = (h) => ['*', OTHER_PAGE].includes((h.get('access-control-allow-origin') || '').trim());
  const fix =
    'Only matters for watching in a browser. If a proxy stands in front, let it pass OPTIONS requests on to the server and leave its Access-Control headers as they are.';
  try {
    const plain = await ask(options, { base, path: '/System/Info/Public', headers: { Origin: OTHER_PAGE }, maxBytes: 256 * 1024 });
    const pre = await ask(options, {
      base,
      path: '/System/Info/Public',
      method: 'OPTIONS',
      headers: { Origin: OTHER_PAGE, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': need.join(',') },
      maxBytes: 256 * 1024,
    });
    const headers = (pre.headers.get('access-control-allow-headers') || '').toLowerCase().split(',').map((s) => s.trim());
    // ("*" does not cover authorization: browsers want that one by name.)
    const named = need.every((n) => headers.includes(n) || (n !== 'authorization' && headers.includes('*')));
    if (plain.status === 200 && allows(plain.headers) && pre.status >= 200 && pre.status < 300 && allows(pre.headers) && named) {
      return ok('A page in a browser may ask this server.');
    }
    if (isRedirect(pre.status) || !allows(pre.headers) || !named) {
      return warning('A page in a browser may not sign in to this server: the question a browser asks first is not answered with permission.', fix);
    }
    return warning('A page in a browser may not read what this server answers.', fix);
  } catch {
    return warning('Whether a page in a browser may ask this server could not be found out: that question got no answer.', fix);
  }
}

export async function checkServer({ address }, config, options) {
  const findings = [];
  const out = { address: '', kind: 'unknown', name: '', version: '', server_id: '', redirects_to: '', ready_for_nightreel: false, key_is_set: config.hasKey(), findings };

  let base;
  if (address !== undefined) {
    const r = serverBase(address);
    if (!r.ok) {
      findings.push(problem(r.reason, 'Use https://name.example.org, or at home http:// with the number of the server and its port, for example http://192.168.1.20:8096.'));
      return out;
    }
    base = r.base;
  } else {
    base = config.base();
  }
  out.address = base;

  const { found, trouble, redirectsTo } = await identify(base, options);
  if (!found) {
    out.redirects_to = redirectsTo;
    findings.push(trouble);
    return out;
  }
  Object.assign(out, { kind: found.kind, name: found.name, version: found.version, server_id: found.id });
  const named = KIND_NAMES[found.kind];
  findings.push(ok('The server is ' + named + '.'));

  if (!found.supported) {
    findings.push(problem(named + ' ' + found.version + ' is too old. Nightreel needs ' + OLDEST[found.kind].join('.') + ' or newer.', 'Update the server.'));
  } else {
    findings.push(ok((found.version ? 'Version ' + found.version : 'The version is not said') + (OLDEST[found.kind] ? ' is new enough.' : '. No oldest version is set for ' + named + '.')));
  }
  if (!found.setUp) findings.push(problem('The server has not been set up yet.', 'Open its address in a browser and finish the first steps there.'));

  if (found.kind === 'jellyfin') {
    let state = null;
    try {
      const qc = await ask(options, { base, path: '/QuickConnect/Enabled', maxBytes: 4096 });
      if (qc.status === 200 && typeof qc.data === 'boolean') state = qc.data;
    } catch {
      // Said below.
    }
    if (state === true) findings.push(ok('Quick Connect is on, so people can sign in with a code.'));
    else if (state === false) findings.push(problem('Quick Connect is off. Nightreel signs in to Jellyfin by code only, so nobody can sign in.', 'Turn it on in Jellyfin: Dashboard > General > "Enable Quick Connect on this server".'));
    else findings.push(warning('Whether Quick Connect is on could not be found out.', 'Look in Jellyfin: Dashboard > General. It has to be on for signing in.'));
  } else if (found.kind === 'emby') {
    findings.push(ok('People sign in with their Emby user name and password.'));
  } else {
    findings.push(ok('People sign in with a code at plex.tv/link.'));
  }

  if (base.startsWith('https:')) findings.push(ok('The address uses https, so it can be used at home and away.'));
  else {
    findings.push(
      warning('The address uses plain http. That is fine for TVs at home. It does not work away from home or in a browser page opened over https.', 'Only if that is wanted: put https in front of the server (a reverse proxy with a certificate).'),
    );
  }
  if (found.kind === 'plex') findings.push(ok('In a browser, Plex works through the Plex account, so there is nothing to check here for that.'));
  else findings.push(await browserCheck(base, found.kind, options));

  out.ready_for_nightreel = !findings.some((f) => f.level === 'problem');
  return out;
}

// ----- the library -----

const CAP = 10000;
const SAMPLE = { movies: 10, episodes: 20 };
const EXAMPLES = 5;

/** `n` entries spread evenly over the list. */
function spread(items, n) {
  if (items.length <= n) return items;
  return Array.from({ length: n }, (_, i) => items[Math.floor((i * items.length) / n)]);
}

function tally(items, has) {
  const without = items.filter((i) => !has(i));
  return { with: items.length - without.length, looked_at: items.length, examples_without: without.slice(0, EXAMPLES).map((i) => i.name) };
}

/** What the counts need of a title, and no more. */
function facts(i) {
  const names = [i.SeriesName, i.Name].filter((n) => typeof n === 'string' && n.trim() !== '');
  return {
    id: itemId(i.Id),
    movie: i.Type === 'Movie',
    name: clean(names.join(': '), 200) || '(no name)',
    trailer: i.LocalTrailerCount > 0,
    pictures: Object.values(obj(i.Trickplay)).some((v) => Object.keys(obj(v)).length > 0),
    logo: !!obj(i.ImageTags).Logo,
    backdrop: list(i.BackdropImageTags).length > 0,
  };
}

export async function checkLibrary(config, options) {
  const api = await connect(config, options);
  const userId = await api.userId();
  const cap = options.cap || CAP;
  // Half a minute for reading, so the answer comes before an agent gives up.
  const until = Date.now() + 30000;
  const question = { userId, Recursive: true, Fields: 'LocalTrailerCount,Trickplay', EnableUserData: false, EnableImageTypes: 'Logo,Backdrop', ImageTypeLimit: 1, SortBy: 'SortName', IsMissing: false };
  const titles = await api.all({ ...question, IncludeItemTypes: 'Movie,Series' }, cap, { until, keep: facts });
  const episodes = await api.all({ ...question, IncludeItemTypes: 'Episode' }, cap, { until, keep: facts });
  const movies = titles.items.filter((i) => i.movie);

  // Intro marks can only be asked title by title, so a sample says it.
  const sample = [...spread(movies, SAMPLE.movies), ...spread(episodes.items, SAMPLE.episodes)].filter((i) => i.id);
  const marks = { supported: versionAtLeast(api.version, [10, 10]), looked_at: 0, with_intro: 0, with_recap: 0, with_outro: 0 };
  if (marks.supported) {
    for (let i = 0; i < sample.length && Date.now() < until + 10000; i += 5) {
      const answers = await Promise.all(sample.slice(i, i + 5).map((s) => api.getIfThere('/MediaSegments/' + s.id).catch(() => null)));
      for (const a of answers) {
        if (!Array.isArray(obj(a).Items)) continue;
        const types = list(a.Items, 200).map((s) => obj(s).Type);
        marks.looked_at++;
        if (types.includes('Intro')) marks.with_intro++;
        if (types.includes('Recap')) marks.with_recap++;
        if (types.includes('Outro')) marks.with_outro++;
      }
    }
  }

  const libraries = list(await api.getList('/Library/VirtualFolders'), 100)
    .map(obj)
    .filter((l) => ['movies', 'tvshows', 'mixed', undefined, null, ''].includes(l.CollectionType))
    .map((l) => ({ name: clean(l.Name, 100), seek_pictures_switched_on: obj(l.LibraryOptions).EnableTrickplayImageExtraction === true }));

  const home_rows = [];
  for (const row of Object.keys(ROWS)) {
    const found = await findCollections(api, userId, ROWS[row].name);
    home_rows.push({ row, collection: ROWS[row].name, exists: found.length > 0, how_many_with_this_name: found.length });
  }

  const capped = titles.capped || episodes.capped;
  return {
    totals: { movies_and_shows: titles.total, episodes: episodes.total },
    capped,
    note: capped
      ? 'This library is too big to look at whole: the counts are for the first ' + titles.items.length + ' films and shows and the first ' + episodes.items.length + ' episodes by name.'
      : 'Every film, show and episode was looked at. Intro marks are from a sample.',
    trailers: tally(titles.items, (i) => i.trailer),
    seek_pictures: tally([...movies, ...episodes.items], (i) => i.pictures),
    logos: tally(titles.items, (i) => i.logo),
    backdrops: tally(titles.items, (i) => i.backdrop),
    intro_marks_sample: marks,
    libraries,
    home_rows,
  };
}

export async function findTitles({ query, type, limit }, config, options) {
  const term = clean(query, 100);
  if (!term) throw new ToolError('Say what to look for.');
  const api = await connect(config, options);
  const d = await api.getItems({
    userId: await api.userId(),
    Recursive: true,
    SearchTerm: term,
    IncludeItemTypes: type === 'movie' ? 'Movie' : type === 'show' ? 'Series' : 'Movie,Series',
    Fields: 'Genres',
    EnableUserData: false,
    EnableImages: false,
    Limit: limit,
  });
  const titles = list(d.Items, limit)
    .map((i) => ({ ...title(i), genres: list(obj(i).Genres, 5).map((g) => clean(g, 40)), rating: typeof obj(i).CommunityRating === 'number' ? Math.round(obj(i).CommunityRating * 10) / 10 : null }))
    .filter((t) => t.id && (t.type === 'movie' || t.type === 'show'));
  const total = Math.max(typeof d.TotalRecordCount === 'number' ? d.TotalRecordCount : 0, titles.length);
  return { titles, total_found: total, more: total > titles.length };
}
