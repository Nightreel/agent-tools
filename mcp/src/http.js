// The one place that asks a server something. No redirect is followed, every question has a time limit, every answer a size limit.

/** kind: timeout | network | tls | tooBig. `code` is the system's own word for it (never an address). */
export class HttpError extends Error {
  constructor(kind, code = '') {
    super('http ' + kind);
    this.kind = kind;
    this.code = code;
  }
}

const TLS = /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_|EPROTO/i;

function causeCode(err) {
  for (let e = err, i = 0; e && i < 5; e = e.cause || (e.errors && e.errors[0]), i++) {
    if (typeof e.code === 'string') return e.code.slice(0, 60);
  }
  return '';
}

/**
 * { status, location, headers, data (parsed JSON, or null), size, notJson (something came, and it was not JSON) }.
 * `hide` takes the key out of everything that came back, here at the door: later, texts are cut, and half a key would not be found.
 * `key` goes out only as the Authorization header; the caller passes it for its own server and no other.
 */
export async function ask({ hide, timeoutMs }, { base, path = '', method = 'GET', headers = {}, key, body, maxBytes = 8 * 1024 * 1024 }) {
  const url = new URL(base + path);
  if (url.origin !== new URL(base).origin) throw new HttpError('network', 'OTHER_ORIGIN');
  const h = { Accept: 'application/json', 'User-Agent': 'nightreel-mcp', ...headers };
  if (key) h.Authorization = 'MediaBrowser Token="' + key + '"';
  if (body !== undefined) h['Content-Type'] = 'application/json';
  try {
    const res = await fetch(url, {
      method,
      headers: h,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const chunks = [];
    let size = 0;
    if (res.body) {
      for await (const chunk of res.body) {
        size += chunk.length;
        if (size > maxBytes) throw new HttpError('tooBig');
        chunks.push(chunk);
      }
    }
    const text = Buffer.concat(chunks).toString('utf8');
    let data = null;
    let notJson = false;
    try {
      data = hide(JSON.parse(text));
    } catch {
      notJson = text.trim() !== '';
    }
    return { status: res.status, location: hide(res.headers.get('location') || ''), headers: res.headers, data, size, notJson };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) throw new HttpError('timeout');
    const code = causeCode(err);
    throw new HttpError(TLS.test(code) ? 'tls' : 'network', code);
  }
}

export const isRedirect = (status) => status >= 300 && status < 400 && status !== 304;

export function query(params) {
  const parts = [];
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null) parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
  }
  return parts.length ? '?' + parts.join('&') : '';
}
