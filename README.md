# Nightreel agent tools

Works with Jellyfin. Skills and an MCP server that let your own agent get your Jellyfin server ready for [Nightreel](https://nightreel.dev), a TV app: from no server at all
to a checked connection, home rows you chose yourself, trailers, Skip intro and seek pictures, and a line of text on the TV.

- **`mcp/`**: the MCP server. Nine tools, for the exact steps. It runs on your own computer and talks to your own server.
- **`skills/`**: written instructions in the [Agent Skills](https://agentskills.io) format. They say when to do what, what to ask you first, and what to look at afterwards. They also work without
  the MCP server.

Take both if your agent can use both. The guides for people are at [nightreel.dev](https://nightreel.dev).

Emby and Plex: the check of the server and the invites cover them too. Everything else here needs Jellyfin.

## Install the MCP server

You need [Node.js](https://nodejs.org) 20 or newer and Git.

1. In Jellyfin, make a key under Dashboard > API Keys, and save it as the only line of the file `.nightreel-key` in your home folder, readable by you only. (Checking a server needs no key.)
2. Tell your agent. Many take a block like this in their MCP settings:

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

Without Git: take `mcp/dist/nightreel-mcp.mjs`, put it where it can stay, and use `node` with its full path instead. It is the whole program.

Then say: "Check my Jellyfin server for Nightreel." More in [mcp/README.md](mcp/README.md).

## Install the skills

```sh
npx skills add nightreel/agent-tools
```

`skills` is a tool by Vercel; `DISABLE_TELEMETRY=1` in front turns off the usage numbers it sends them. Or copy the folders you want from `skills/` to where your agent looks for skills, each with its own name. Start with `nightreel-setup`, or with `nightreel-new-server` if you have no server yet.

- `nightreel-extras`
- `nightreel-home-rows`
- `nightreel-invite`
- `nightreel-new-server`
- `nightreel-setup`
- `nightreel-tv-message`

## Safety

- A Jellyfin API key can do everything on your server. Keep it in the file. Never paste it into a chat, not even with your agent. An agent that may read files on your computer could still open that file.
- The MCP server sends the key only to the address you set and follows no redirects. The key is in no answer, error or log line.
- What changes a row or sends a message happens only after a second call with `confirm: true`; before that you see what would happen. That second call is made by your agent, so keep its question
  before tool calls switched on.
- Nothing is deleted. A title that comes off a row stays in the library.
- Your agent sees the names of your films, users and TVs. If it runs on somebody else's computers, they go there.

## Report a problem

Open an issue here. Say which version of Jellyfin you have, which tool or skill it was, and what you saw. Leave out keys, the address of your server and names of people.
If what you found puts other people's servers at risk, do not write the details in a public issue. Look for "Report a vulnerability" on the Security page of this repository; if it is not there, open
an issue that only says that you have something to report.

## Whose is what

Nightreel is separate from the Jellyfin project and is not made or approved by it. "Jellyfin" is a trademark of its owner; so are Emby and Plex.

What is in this repository is open source under the MIT licence, see [LICENSE](LICENSE). The parts by others inside the built file are listed in [mcp/THIRD-PARTY.txt](mcp/THIRD-PARTY.txt).
**The Nightreel app itself is not open source.**
