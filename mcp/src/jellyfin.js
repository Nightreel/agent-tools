// Talking to the owner's own Jellyfin with their key. The key goes to the address in NIGHTREEL_SERVER and nowhere else.
import { ask, HttpError, isRedirect, query } from './http.js';
import { identify, KIND_NAMES } from './identify.js';
import { clean, itemId, list, obj, ToolError } from './text.js';

const PAGE = 200;
/** Everything one tool call may read from the server together. */
const MAX_TOTAL = 100 * 1024 * 1024;

const NOT_JELLYFIN = 'What came back is not what Jellyfin answers; perhaps a proxy put a page of its own in between. Nothing was done with it. Run check_server.';

export async function connect(config, options) {
  const base = config.base();
  const key = config.key();
  // Who is there is asked without the key first: a key never goes to something that is not Jellyfin.
  const { found, trouble } = await identify(base, options);
  if (!found) throw new ToolError(trouble.what + ' ' + trouble.fix);
  if (found.kind !== 'jellyfin') {
    throw new ToolError('This works with Jellyfin only, and the server at NIGHTREEL_SERVER is ' + KIND_NAMES[found.kind] + '. There is nothing to set for this on ' + KIND_NAMES[found.kind] + '.');
  }
  if (!found.supported) throw new ToolError('This Jellyfin is version ' + found.version + '. Nightreel needs 10.9 or newer: update the server first.');

  let bytes = 0;
  async function send(method, path, body, allow404 = false, timeoutMs = options.timeoutMs) {
    let res;
    try {
      res = await ask({ ...options, timeoutMs }, { base, path, method, key, body });
      bytes += res.size;
    } catch (err) {
      const kind = err instanceof HttpError ? err.kind : 'network';
      if (kind === 'timeout') throw new ToolError('The server did not answer in time.');
      if (kind === 'tooBig') throw new ToolError('The answer of the server was too big.');
      throw new ToolError('The connection to the server broke off.');
    }
    if (res.status >= 200 && res.status < 300) {
      if (res.notJson) throw new ToolError(NOT_JELLYFIN);
      return res.data;
    }
    if (isRedirect(res.status)) throw new ToolError('The server sent this request on to another address. That is not followed, so that the key stays with your server. Run check_server.');
    if (res.status === 401) throw new ToolError('The server did not accept the key. The owner can make a new one in Dashboard > API Keys and save it in the key file. Do not ask for it in the chat.');
    if (res.status === 403) throw new ToolError('The key may not do this. It has to be an API key from Dashboard > API Keys, or belong to an administrator.');
    if (res.status === 404 && allow404) return undefined;
    throw new ToolError('The server refused this (' + res.status + ').');
  }

  let user = '';
  const api = {
    version: found.version,
    get: (path, params = {}) => send('GET', path + query(params)),
    /** Answers that are a list. Anything else is an error, never "nothing there": on "nothing there" a collection would be made. */
    async getList(path) {
      const d = await api.get(path);
      if (!Array.isArray(d)) throw new ToolError(NOT_JELLYFIN);
      return d;
    },
    async getItems(params, timeoutMs) {
      const d = obj(await send('GET', '/Items' + query(params), undefined, false, timeoutMs));
      if (!Array.isArray(d.Items)) throw new ToolError(NOT_JELLYFIN);
      return d;
    },
    getIfThere: (path, params = {}) => send('GET', path + query(params), undefined, true),
    post: (path, params = {}, body) => send('POST', path + query(params), body),
    postIfThere: (path, params = {}, body) => send('POST', path + query(params), body, true),
    del: (path, params = {}) => send('DELETE', path + query(params)),

    /** An administrator to look as: with an API key a collection looks empty unless a user is named. */
    async userId() {
      if (user) return user;
      const all = list(await api.getList('/Users'), 500).map(obj).filter((u) => itemId(u.Id));
      const admins = all.filter((u) => obj(u.Policy).IsAdministrator === true && obj(u.Policy).IsDisabled !== true);
      const best = admins.find((u) => obj(u.Policy).EnableAllFolders !== false) || admins[0];
      if (!best) throw new ToolError('The server names no administrator, so the library cannot be read.');
      user = itemId(best.Id);
      return user;
    },

    /**
     * Every item of a question, page by page: { items, total, capped }. `keep` makes of each item what is needed of it, so a big library
     * does not pile up here. `until` = when to stop, in Date.now() time. `whole` = all or an error, for what gets changed afterwards.
     */
    async all(params, cap, { until = Infinity, keep = (i) => i, whole = false } = {}) {
      const items = [];
      let total = 0;
      for (let start = 0; ; ) {
        const limit = Math.min(PAGE, cap - start);
        const left = Math.max(1, Math.min(options.timeoutMs, until - Date.now()));
        const d = await api.getItems({ ...params, StartIndex: start, Limit: limit, EnableTotalRecordCount: true }, whole ? left : options.timeoutMs);
        const page = list(d.Items, PAGE);
        for (const i of page) items.push(keep(obj(i)));
        start += page.length;
        total = Math.max(typeof d.TotalRecordCount === 'number' ? d.TotalRecordCount : 0, items.length);
        if (start >= total) return { items, total, capped: false };
        if (whole && page.length < limit) throw new ToolError('The server says there are ' + total + ' titles and gives only ' + items.length + '. Nothing was done with a list that is not whole.');
        if (whole && Date.now() > until) throw new ToolError('Reading the collection took too long.');
        if (page.length === 0 || start >= cap || Date.now() > until || bytes > (options.maxTotal || MAX_TOTAL)) return { items, total, capped: true };
      }
    },
  };
  return api;
}

/** A film or show, as every tool gives it. */
export function title(raw) {
  const d = obj(raw);
  const type = { Movie: 'movie', Series: 'show', Episode: 'episode' }[d.Type] || 'other';
  return { id: itemId(d.Id), title: clean(d.Name, 200), type, year: Number.isInteger(d.ProductionYear) ? d.ProductionYear : null };
}
