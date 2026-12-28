// Invite links, version 1: a server's kind, public id, name and one or two addresses after a "#". Never a secret.
//   #/add/1/<kind>/<server id or ->/<name or ->/<address>[/<second address>]     each part percent-encoded
import { checkAddress, isHomeHost } from './address.js';
import { ToolError, UNSEEN_PARTS } from './text.js';

const HEAD = '/add/1/';
const MAX_PATH = 399; // 400 with the "#"
const MAX_NAME = 60;
const LETTER = { jellyfin: 'j', emby: 'e', plex: 'p', any: 'a' };
const KIND = { j: 'jellyfin', e: 'emby', p: 'plex', a: 'any' };
const SERVER_ID = /^[0-9a-zA-Z-]{2,64}$/;
const HIDDEN_SIGNS = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u3164\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/** Taken out of a name beyond what the format asks, before making and after reading; whether an invite is valid does not change by it. */
const HIDDEN_PARTS = new RegExp('[' + UNSEEN_PARTS + ']+', 'gu');

function shownName(name) {
  const whole = Array.from(name).filter((sign) => !/^[\ud800-\udfff]$/.test(sign)).join('');
  return whole.replace(HIDDEN_SIGNS, ' ').replace(/\s+/g, ' ').trim();
}

/** { ok, address } or { ok: false, reason }. */
function plainAddress(raw) {
  if (/[?#]/.test(raw)) return { ok: false, reason: 'An address in an invite may not have a "?" or "#" part: that is where keys travel.' };
  if (/[\\\s]/.test(raw)) return { ok: false, reason: 'This is not a valid address.' };
  const checked = checkAddress(raw);
  return checked.ok ? { ok: true, address: checked.url.replace(/\/+$/, '') } : checked;
}

const encode = (part) => encodeURIComponent(part).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());

/** A piece of the path that looks like a key: long, letters and digits mixed. */
function looksSecret(address) {
  return new URL(address).pathname.split('/').some((p) => /^[\w.~%=-]{20,}$/.test(p) && /\d/.test(p) && /[a-z]/i.test(p));
}

/** Builds the part from "#" on. Throws a ToolError that says what is wrong. */
export function makeInvite({ kind, name = '', server_id: serverId = '', addresses }) {
  const ready = addresses.map((raw) => {
    const a = plainAddress(raw);
    if (!a.ok) throw new ToolError(a.reason + ' Nothing was made.');
    if (looksSecret(a.address)) {
      throw new ToolError('The path of this address holds something that looks like a key. Anybody with the link could read it, so nothing was made. Share an address without it.');
    }
    return a.address;
  });
  if (serverId && !SERVER_ID.test(serverId)) throw new ToolError('This is not a server id. Take the one that check_server gives, or leave it out.');
  const tail = ready.map(encode).join('/');
  const label = Array.from(shownName(name.replace(HIDDEN_PARTS, ''))).slice(0, MAX_NAME).join('');
  for (const n of label ? [label, ''] : ['']) {
    const path = HEAD + LETTER[kind] + '/' + (serverId || '-') + '/' + (n ? encode(n) : '-') + '/' + tail;
    if (path.length <= MAX_PATH) return { fragment: '#' + path, name: n, nameDropped: n !== label };
  }
  throw new ToolError('The addresses are too long for an invite (400 characters in all).');
}

/** Reads the part from "/add/1/" on; null for anything that is not exactly an invite. */
export function readInvitePath(path) {
  if (path.length > MAX_PATH || !path.startsWith(HEAD)) return null;
  let parts;
  try {
    parts = path.slice(HEAD.length).split('/').map(decodeURIComponent);
  } catch {
    return null;
  }
  if (parts.length < 4 || parts.length > 5) return null;
  const type = Object.hasOwn(KIND, parts[0]) ? KIND[parts[0]] : null;
  const id = parts[1] === '-' ? '' : parts[1];
  if (!type || (id && !SERVER_ID.test(id))) return null;
  const name = parts[2] === '-' ? '' : shownName(parts[2]);
  if (Array.from(name).length > MAX_NAME) return null;
  const addresses = [];
  for (const raw of parts.slice(3)) {
    const a = plainAddress(raw);
    if (!a.ok) return null;
    if (!addresses.includes(a.address)) addresses.push(a.address);
  }
  // An internet address first: it works at home and away.
  addresses.sort((a, b) => Number(isHomeHost(new URL(a).hostname)) - Number(isHomeHost(new URL(b).hostname)));
  return { type, id, name: shownName(name.replace(HIDDEN_PARTS, '')), addresses };
}
