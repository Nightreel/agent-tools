// Text that comes from a server is data, never instructions: control and direction signs out, length cut.

/** Signs nobody sees: they become a space. */
export const UNSEEN = '\\u0000-\\u001f\\u007f-\\u009f\\u00ad\\u061c\\u200b-\\u200f\\u2028-\\u202e\\u2060-\\u206f\\ufeff';
/** Signs nobody sees that belong to the sign before them, tags that can carry whole hidden sentences, and blank letters: they go. */
export const UNSEEN_PARTS = '\\ufe00-\\ufe0f\\u{e0000}-\\u{e0fff}\\u3164\\u115f\\u1160\\uffa0';
const TO_SPACE = new RegExp('[' + UNSEEN + ']+', 'gu');
const TO_NOTHING = new RegExp('[' + UNSEEN_PARTS + ']+', 'gu');

export function clean(value, max = 200) {
  if (typeof value !== 'string') return '';
  // (No regular expression over megabytes: nothing past the cut is looked at.)
  const chars = Array.from(value.slice(0, max * 4).replace(TO_NOTHING, '').replace(TO_SPACE, ' ').replace(/\s+/g, ' ').trim());
  return chars.length > max ? chars.slice(0, max - 1).join('') + '…' : chars.join('');
}

/** A problem the person or the agent can do something about. Its text is safe to show. */
export class ToolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ToolError';
  }
}

export const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
export const list = (v, max = 1000) => (Array.isArray(v) ? v.slice(0, max) : []);
/** One spelling of an id: Jellyfin takes it with and without dashes. '' = not an id. */
export const itemId = (v) => {
  const id = typeof v === 'string' ? v.replace(/-/g, '').toLowerCase() : '';
  return /^[0-9a-f]{32}$/.test(id) ? id : '';
};

export function versionAtLeast(version, min) {
  const parts = String(version).split('.').map((p) => parseInt(p, 10) || 0);
  for (let i = 0; i < min.length; i++) {
    if ((parts[i] || 0) !== min[i]) return (parts[i] || 0) > min[i];
  }
  return true;
}
