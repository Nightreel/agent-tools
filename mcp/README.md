# Nightreel MCP server

Works with Jellyfin. It lets an agent (Claude, or any program that speaks MCP) get your Jellyfin server ready for the Nightreel TV app: check the connection, see what the
library lacks, choose two rows of the TV's Home screen, and put a line of text on a TV. It runs on your own computer and speaks to your own server. Nothing goes to Nightreel.
What the tools answer goes to the agent you use: names of films, users and TVs, never the key.

It needs Node.js 20 or newer. An agent can start it straight from GitHub, which also needs Git: `npx -y github:nightreel/agent-tools#v0.1.0`. The number is the version; change it when you want a newer one.
Without Git, take the one file `dist/nightreel-mcp.mjs` and start it with `node /path/to/nightreel-mcp.mjs`.

## Settings

| Name | What |
|---|---|
| `NIGHTREEL_SERVER` | The address of your Jellyfin server, such as `http://192.168.1.20:8096` or `https://media.example.org`. Plain http only on the home network. |
| `NIGHTREEL_KEY_FILE` | Path of a file that holds a Jellyfin API key and nothing else. Best way. |
| `NIGHTREEL_KEY` | The key itself, where a file is not possible. The file counts first. |

The key comes from Jellyfin: Dashboard > API Keys > New API Key. It can do everything on the server, so keep the file readable by you only (`chmod 600`). `check_server`
and the invite tools need no key. The tools never show the key to the agent, but an agent that may read files or run commands on your computer could still open the file.

Emby and Plex: `check_server` and the invite tools work with them too. The other tools need Jellyfin and say so.

## Add it to an agent

Claude Code:

```sh
claude mcp add --env NIGHTREEL_SERVER=http://192.168.1.20:8096 --env NIGHTREEL_KEY_FILE=/home/you/.nightreel-key --transport stdio nightreel -- npx -y github:nightreel/agent-tools#v0.1.0
```

Programs with a settings file for MCP servers, such as Claude Desktop and Cursor:

```json
{
  "mcpServers": {
    "nightreel": {
      "command": "npx",
      "args": ["-y", "github:nightreel/agent-tools#v0.1.0"],
      "env": {
        "NIGHTREEL_SERVER": "http://192.168.1.20:8096",
        "NIGHTREEL_KEY_FILE": "/home/you/.nightreel-key"
      }
    }
  }
}
```

Then ask: "Check my Jellyfin server for Nightreel."

## Tools

| Tool | Changes anything? | What it does |
|---|---|---|
| `check_server` | no | Which server is at an address, and what would keep Nightreel from working. No key |
| `check_library` | no | How many titles have a trailer, seek pictures, a logo, a backdrop; intro marks in a sample; the two row collections |
| `find_titles` | no | Search films and shows; gives their ids |
| `get_home_row` | no | What "trending" or "documentaries" holds |
| `set_home_row` | yes | Makes that row hold exactly these titles in this order |
| `list_tvs` | no | TVs with Nightreel open right now |
| `send_tv_message` | yes | One line of text on one TV |
| `make_invite`, `read_invite` | no | Builds or explains an invite. Not usable yet: the web app has no public address |

The two that change something do nothing without `confirm: true`; they answer with what would happen.

## What it will not do

- Show the key. It is put in no answer, error or log line. If the server sends it back, it is taken out, also with spaces, dashes or invisible signs in it. A server that sends
  it in a disguise, such as backwards, is not caught; that server has the key already.
- Send the key anywhere but to `NIGHTREEL_SERVER`, and only after a Jellyfin server has answered there. Redirects are not followed.
  `check_server` also asks another address if the agent gives it one, always without the key.
- Delete anything. A title taken off a row stays in the library, and a collection is never removed.
- Lock your films. Jellyfin forgets the order of a collection unless the collection is locked, and locking a full one locks the films in it. So the lock is set while the
  collection is empty. For a collection you made by hand that means: it is emptied and filled again once.

## For developers

```sh
npm ci
npm run build      # dist/nightreel-mcp.mjs and THIRD-PARTY.txt
npm test           # against a stand-in server; needs nothing
NIGHTREEL_LAB=1 npm run test:lab   # against real throwaway servers, see test/lab/real.lab.mjs; it deletes collections on the Jellyfin there
```

## Licence

MIT, see LICENSE. The parts by others inside `dist/nightreel-mcp.mjs` and their licences are in THIRD-PARTY.txt. Nightreel is separate from the Jellyfin project, and the Nightreel
app itself is not open source.
