// Which server is at an address: Jellyfin first, then Emby, then Plex, as the app does it. No key is ever sent from here.
import { ask, HttpError, isRedirect } from './http.js';
import { clean, obj, versionAtLeast } from './text.js';

/** A version goes into sentences, so it is one plain word or nothing: no server writes sentences of its own there. */
const versionWord = (v) => (typeof v === 'string' && /^\d+\.\d+[0-9A-Za-z.+_-]{0,34}$/.test(v) ? v : '');

/** The oldest version the app talks to. (Plex: the app has no floor.) */
export const OLDEST = { jellyfin: [10, 9], emby: [4, 7] };
export const KIND_NAMES = { jellyfin: 'Jellyfin', emby: 'Emby', plex: 'Plex' };

const problem = (what, fix, redirectsTo = '') => ({ found: null, trouble: { level: 'problem', what, fix }, redirectsTo });

function unreachable(err, base) {
  const https = base.startsWith('https:');
  const code = err instanceof HttpError ? err.code : '';
  if (err instanceof HttpError && err.kind === 'timeout') {
    return problem('Nothing answered in time.', 'Check that the server is running, that this computer is on the same network, and that no firewall is in between.');
  }
  if (err instanceof HttpError && err.kind === 'tooBig') return problem('What answers there sends far too much for a media server.', 'Check the address and the port.');
  if (err instanceof HttpError && err.kind === 'tls') {
    if (/EXPIRED/.test(code)) return problem('The https certificate has expired.', 'Renew it on the server or on the proxy in front of it.');
    if (/ALTNAME/.test(code)) return problem('The https certificate is for another name than this address.', 'Use the name the certificate is for, or get one for this name.');
    if (/SELF_SIGNED|UNABLE_TO_|CERT_UNTRUSTED/.test(code)) {
      return problem('The https certificate is not from an authority that devices trust, or part of its chain is missing.', 'Use a certificate from a public authority (free ones exist), with its full chain. At home, the plain http address also works.');
    }
    return problem('A secure connection could not be made. This is often plain http on a port that was asked with https.', 'Check the port and whether the address should begin with http or https.');
  }
  if (/ENOTFOUND|EAI_AGAIN/.test(code)) return problem('This name is not known.', 'Check the spelling. At home, try the number of the server instead, for example http://192.168.1.20:8096.');
  if (code === 'ECONNREFUSED') return problem('The computer is there, but nothing answers on this port.', 'Check that the server is running, and the port: Jellyfin and Emby use 8096, Plex 32400, unless changed.');
  if (/EHOSTUNREACH|ENETUNREACH/.test(code)) return problem('There is no way to this address from here.', 'Check that this computer is on the same network as the server.');
  return problem('The connection broke off.', https ? 'Check the port and that it speaks https.' : 'Check the port. If it speaks https, begin the address with https://.');
}

const unavailable = (status) =>
  problem('The server, or the proxy in front of it, answers "not available" (' + status + ').', 'If it was just started, wait a minute and ask again. Otherwise look at the log of the server and at the settings of the proxy.');

/** { found: { kind, name, version, id, setUp, supported } | null, trouble: finding | null, redirectsTo } */
export async function identify(base, options) {
  let res;
  try {
    res = await ask(options, { base, path: '/System/Info/Public', maxBytes: 256 * 1024 });
  } catch (err) {
    return unreachable(err, base);
  }
  if (isRedirect(res.status)) {
    let to = '';
    try {
      const u = new URL(res.location, base + '/');
      to = u.origin + u.pathname.replace(/\/+$/, '').replace(/\/System\/Info\/Public$/i, '');
    } catch {
      // Then the target is left out.
    }
    return problem('The address sends visitors on to another one. That is not followed here.', 'If that other address belongs to the owner of the server, use it as the address of the server, and check it.', clean(to, 200));
  }
  if ([502, 503, 504].includes(res.status)) return unavailable(res.status);

  const info = obj(res.data);
  // For a moment while it starts, Jellyfin answers with its names in small letters (seen on 12.4.0), then with 503.
  if (/jellyfin/i.test(clean(info.productName, 100)) && !info.Id) {
    return problem('Jellyfin is still starting.', 'Wait a minute and ask again.');
  }
  const version = versionWord(info.Version);
  const id = clean(info.Id, 64);
  if (res.status === 200 && id && version) {
    const jellyfin = /jellyfin/i.test(clean(info.ProductName, 100)) || parseInt(version, 10) >= 10;
    const kind = jellyfin ? 'jellyfin' : 'emby';
    return {
      found: { kind, name: clean(info.ServerName, 100), version, id, setUp: info.StartupWizardCompleted !== false, supported: versionAtLeast(version, OLDEST[kind]) },
      trouble: null,
    };
  }

  try {
    const plex = await ask(options, { base, path: '/identity', maxBytes: 256 * 1024 });
    const box = obj(obj(plex.data).MediaContainer);
    const plexId = clean(box.machineIdentifier, 64);
    // (Plex tells its name only to somebody signed in.)
    if (plex.status === 200 && plexId) return { found: { kind: 'plex', name: '', version: versionWord(box.version), id: plexId, setUp: true, supported: true }, trouble: null };
  } catch {
    // Not Plex either.
  }
  if (res.status === 401 || res.status === 403) {
    return problem('Something in front of the server asks for a sign-in of its own (' + res.status + ').', 'Nightreel cannot pass a second sign-in page. Let the address of the media server through without it.');
  }
  return problem('Something answers there, but it is not a Jellyfin, Emby or Plex server.', 'Check the port, and leave out everything after it, such as /web/index.html. If the server sits under a path (like /jellyfin), keep the path.');
}
