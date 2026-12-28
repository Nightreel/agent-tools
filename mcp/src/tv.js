// list_tvs and send_tv_message.
import { connect } from './jellyfin.js';
import { holdsSecret } from './config.js';
import { clean, list, obj, ToolError } from './text.js';

/** Nightreel itself, or a test version of it ("Nightreel ..."). */
const isNightreel = (client) => typeof client === 'string' && (client === 'Nightreel' || client.startsWith('Nightreel '));

/** SupportsRemoteControl is true only while the TV's live connection is open; phones, browsers and Roku open none. */
async function openTvs(api) {
  return list(await api.getList('/Sessions'), 1000)
    .map(obj)
    .filter((s) => isNightreel(s.Client) && s.SupportsRemoteControl === true && typeof s.Id === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(s.Id))
    .map((s) => ({ tv: s.Id, name: clean(s.DeviceName, 80) || 'TV', user: clean(s.UserName, 80), playing: !!s.NowPlayingItem, last_active: clean(s.LastActivityDate, 40) }));
}

export async function listTvs(config, options) {
  const tvs = (await openTvs(await connect(config, options))).slice(0, 50);
  return {
    tvs,
    note: tvs.length
      ? 'Two entries can have the same name; the user and the last activity tell them apart.'
      : 'No TV has Nightreel open and signed in right now. If one has, its live connection does not get through: a proxy in front of the server has to pass WebSocket. Roku, phones and browsers never appear here.',
  };
}

export async function sendTvMessage({ tv, text, seconds, confirm }, config, options) {
  const line = clean(text, 300);
  if (!line) throw new ToolError('The message is empty.');
  if (holdsSecret(line, config.secrets())) throw new ToolError('The message holds the key of the server. Nothing was sent.');
  const api = await connect(config, options);
  // Looked up again at the moment of sending: the id must be a TV with Nightreel, not any other device of the household.
  const target = (await openTvs(api)).find((t) => t.tv === tv);
  if (!target) throw new ToolError('No TV with Nightreel open has this id now. Nothing was sent. Run list_tvs again.');
  const out = { sent: false, needs_confirm: !confirm, tv: target, text: line, seconds };
  if (!confirm) return { ...out, note: 'Nothing was sent. Show the person the TV and the text. If they agree, call this again with confirm: true.' + (target.playing ? ' Something is playing there; the line appears over it.' : '') };
  // (undefined = "no such session": Nightreel was closed since the look above.)
  const answer = await api.postIfThere('/Sessions/' + encodeURIComponent(tv) + '/Message', {}, { Header: 'Message', Text: line, TimeoutMs: seconds * 1000 });
  if (answer !== undefined && answer !== null) throw new ToolError('The server answered something else than Jellyfin does here, so it is not known whether the message was taken. Do not send it again by yourself; ask the person.');
  if (answer === undefined) throw new ToolError('Nightreel was closed on that TV just now. The message was not taken.');
  return { ...out, sent: true, note: 'The server took the message for this TV. That does not mean somebody saw it.' };
}
