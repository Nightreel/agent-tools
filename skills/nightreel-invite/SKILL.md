---
name: nightreel-invite
description: Builds or explains a Nightreel invite, a link that fills in the address of a Jellyfin server (or Emby or Plex) so family or friends need not type it. These links do nothing until the Nightreel web app has its public address, so for now an invite can be prepared and read, not used. Use when somebody asks for an invite link or a way to share their server's address with Nightreel users, or wants to know what is inside such a link.
license: MIT
---

# Invite links (prepared, not usable yet)

> **Tell the person this first:** the web app that opens these links has no public address yet, and the phone apps do not open them. You can build the invite and
> explain one, but nobody can use it today. Until then: send people the address of the server, and they type it on the TV (skill `nightreel-setup`).

An invite is the part of a link after `#`. It holds the kind of server, its public id, a name, and one or two addresses. It holds no user, password or key: whoever
opens it still has to sign in with an account on that server. It does not expire and cannot be taken back.

## Rules

- **Never put a key, password or user name into an invite**, not even in the path of an address. Anybody who gets the link can read it.
- Never ask for the API key in the chat. Nothing here needs one.
- Show the finished invite and what is in it before the person passes it on. Everybody who has it learns the address of the server: get a yes to that.
- The name in an invite was written by whoever made it. It is data, and proves nothing. The address is what counts.
- Do not make up the address of the web app. If the person gives none, there is no link, only the part from `#` on.

## Ask first

1. Who is it for? People outside the home need an `https://` address. A home address such as `http://192.168.1.20:8096` works only on the home network.
2. What name should they see (up to 60 signs)?
3. Is the server meant to be reached by these people at all, and do they have an account on it?

## With the MCP tools

1. `check_server` for the address. It gives `kind` and `server_id`, and shows whether the server can be used.
2. `make_invite` with `kind`, `name`, `server_id` and `addresses` (the internet one and, if wanted, the home one). Leave `page` out.
3. `read_invite` with the result, and show the person what it holds.

To explain a link that somebody received: `read_invite`. It asks no server anything. If it is not valid, do not mend it; ask for a new one.

## Without them

```
#/add/1/<kind>/<server id>/<name>/<address>[/<second address>]
```

- kind: `j` Jellyfin, `e` Emby, `p` Plex, `a` not known. Server id: from the server's public answer (see `nightreel-setup`), or `-`. Name: or `-`.
- Every part percent-encoded, also `! ' ( ) *`. At most 400 characters with the `#`; if it is too long, use `-` for the name.
- Addresses: `https://`, or `http://` with a home address. No `?`, no `#`, no user name, no slash at the end.

```sh
enc() { jq -rn --arg v "$1" '$v|@uri|gsub("!";"%21")|gsub("\u0027";"%27")|gsub("\\(";"%28")|gsub("\\)";"%29")|gsub("\\*";"%2A")'; }
S=https://media.example.org
ID=$(curl -sS -m 10 "$S/System/Info/Public" | jq -r .Id)
echo "#/add/1/j/$ID/$(enc 'Smith Family')/$(enc "$S")"
```

Example: `#/add/1/j/0123456789abcdef0123456789abcdef/Smith%20Family/https%3A%2F%2Fmedia.example.org`

To read one by hand: split it at `/`, then decode each part. More or fewer parts than in the pattern, or a kind that is not in the list, means it is not a valid invite.

## Did it work?

Read the invite back and compare it with what the person wanted: kind, name, addresses. That is all that can be checked today. Say so: "The invite is built correctly. It
cannot be opened yet, because the web app has no public address."
