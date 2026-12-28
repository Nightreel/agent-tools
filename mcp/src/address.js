// Nightreel's address rule: https anywhere, plain http only inside the home. The reasons are the app's own words.

/** 10/8, 172.16/12, 192.168/16, 127/8, localhost, *.local, IPv6 loopback, unique-local and link-local. */
export function isHomeHost(hostname) {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.local')) return true;
  if (host.startsWith('[')) {
    const v6 = host.slice(1, -1);
    return v6 === '::1' || /^f[cd][0-9a-f]{2}:/.test(v6) || /^fe[89ab][0-9a-f]:/.test(v6);
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n > 255)) return false;
  return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** What was typed, as an address: a home one gets http, any other https. */
export function withScheme(typed) {
  const t = String(typed || '').replace(/\s+/g, '');
  if (t === '' || /^[a-z][a-z0-9+.-]*:\/\//i.test(t)) return t;
  let host = '';
  try {
    host = new URL('http://' + t).hostname;
  } catch {
    // Not an address: the check below says so.
  }
  return (host !== '' && isHomeHost(host) ? 'http://' : 'https://') + t;
}

/** The rule itself: { ok: true, url } or { ok: false, reason }. A reason never repeats the address (it may hold a secret). */
export function checkAddress(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return { ok: false, reason: 'The address is empty.' };
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'This is not a valid address.' };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return { ok: false, reason: 'This kind of address is not allowed here.' };
  if (url.username !== '' || url.password !== '') {
    return { ok: false, reason: 'Addresses with a user name or password in them are not allowed.' };
  }
  if (url.protocol === 'http:' && !isHomeHost(url.hostname)) {
    return { ok: false, reason: 'This address uses plain http on the internet. Use an https address, or a local network address.' };
  }
  return { ok: true, url: url.href };
}

/** A server address as it is used: no "?", "#" or closing "/". Same answer as checkAddress, `base` in place of `url`. */
export function serverBase(typed) {
  const checked = checkAddress(withScheme(typed));
  if (!checked.ok) return checked;
  const url = new URL(checked.url);
  return { ok: true, base: url.origin + url.pathname.replace(/\/+$/, '') };
}
