// Settings come from the environment, the key best from a file. None of these texts repeats a value: people put a key in the wrong
// place, and then it must not come back in an answer.
import { readFileSync } from 'node:fs';
import { serverBase } from './address.js';
import { ToolError, UNSEEN, UNSEEN_PARTS } from './text.js';

const HOW_KEY =
  'The person who owns the server sets it, not you: in Jellyfin, Dashboard > API Keys > New API key; save it as the only line of a text ' +
  'file that only they can read; put the path of that file in NIGHTREEL_KEY_FILE in the settings of this MCP server. ' +
  'Do not ask for the key itself in the chat.';

export function configFrom(env) {
  return {
    /** The one server the key may go to. */
    base() {
      const typed = (env.NIGHTREEL_SERVER || '').trim();
      if (!typed) {
        throw new ToolError(
          'NIGHTREEL_SERVER is not set. Put the address of the media server there (for example http://192.168.1.20:8096) in the settings of this MCP server, then start it again.',
        );
      }
      const r = serverBase(typed);
      if (!r.ok) throw new ToolError('NIGHTREEL_SERVER cannot be used. ' + r.reason);
      return r.base;
    },
    hasServer: () => (env.NIGHTREEL_SERVER || '').trim() !== '',
    hasKey: () => !!((env.NIGHTREEL_KEY_FILE || '').trim() || (env.NIGHTREEL_KEY || '').trim()),
    /** Read at every use, so a new key in the file counts at once. */
    key() {
      const file = (env.NIGHTREEL_KEY_FILE || '').trim();
      let key = (env.NIGHTREEL_KEY || '').trim();
      if (file) {
        try {
          key = readFileSync(file, 'utf8').slice(0, 4096).trim();
        } catch {
          throw new ToolError('The file named in NIGHTREEL_KEY_FILE cannot be read. Check the path and who may read it. ' + HOW_KEY);
        }
      }
      if (!key) throw new ToolError('This needs a Jellyfin API key, and none is set. ' + HOW_KEY);
      if (!/^[A-Za-z0-9._~-]{16,512}$/.test(key)) {
        throw new ToolError('What is set as the key does not look like one (one line, letters and digits, nothing else). ' + HOW_KEY);
      }
      return key;
    },
    /** Every text that must never leave: what is set, and each long word of it (a file with a label or two lines in it). */
    secrets() {
      const found = [(env.NIGHTREEL_KEY || '').trim()];
      const file = (env.NIGHTREEL_KEY_FILE || '').trim();
      if (file) {
        try {
          found.push(readFileSync(file, 'utf8').slice(0, 4096).trim());
        } catch {
          // Then there is nothing to hide.
        }
      }
      // (Not our own setting names: the texts here speak of them.)
      const words = found.flatMap((s) => s.split(/[\s"',:;=<>]+/)).filter((w) => w.length >= 16 && !w.startsWith('NIGHTREEL_'));
      return [...new Set([...found.filter((s) => s.length >= 8), ...words])];
    },
  };
}

const SHOWN = '[key hidden]';
/** What may stand between two signs of a key without making it another key: spaces, dashes and signs nobody sees. */
const BETWEEN = '[-\\s' + UNSEEN + UNSEEN_PARTS + ']*';

/** Takes the secrets out of every text in `value`, in any case, also when spaces, dashes or unseen signs split them. */
export function scrub(value, secrets) {
  const patterns = [];
  // (Long ones first: a word of a badly formed file may stand inside the whole of it.)
  for (const s of [...secrets].sort((a, b) => b.length - a.length)) {
    for (const one of new Set([s, encodeURIComponent(s), Buffer.from(s).toString('base64').replace(/=+$/, '')])) {
      const signs = Array.from(one).filter((c) => !/[-\s]/.test(c));
      // (Next to nothing but dashes: as it stands, or everything would match.)
      patterns.push((signs.length < 8 ? Array.from(one) : signs).map((c) => c.replace(/[.*+?^${}()|[\]\\/]/, '\\$&')).join(signs.length < 8 ? '' : BETWEEN));
    }
  }
  if (patterns.length === 0) return value;
  const all = new RegExp(patterns.join('|'), 'giu');
  const walk = (v) => {
    if (typeof v === 'string') return v.replace(all, SHOWN);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return walk(value);
}

/** Does this text hold a secret, as it is or as an address writes it? */
export function holdsSecret(text, secrets) {
  let plain = text;
  try {
    plain = decodeURIComponent(text);
  } catch {
    // Not written as in an address.
  }
  return [text, plain].some((t) => scrub(t, secrets) !== t);
}
