# Crunchyroll, a pivi app

This is an app for pivi, a TV box. It is a small program that the pivi host runs in a sandbox and
talks to over JSON-RPC on stdin/stdout. It sends data (home cards, screens as a tree of nodes)
and answers requests. The host renders everything.

**Read `node_modules/@pivi/sdk/skills/pivi-app/SKILL.md` first.** It is the guide to building a
pivi app, and `node_modules/@pivi/sdk/skills/pivi-app/references/protocol.md` is the exact
protocol. The comments in `node_modules/@pivi/sdk/src/*.ts` are the specification of every field.

## Files

- `manifest.json`: what the app is, which features it implements, and which hosts it may reach
  (`network.domains`). Every host the app contacts must be listed, or it fails silently in pivi.
- `main.ts`: connects the app to pivi with `defineApp`: the browse, search and series screens and
  the home cards.
- `api.ts`: Crunchyroll's app API (beta-api.crunchyroll.com): an anonymous token from the Android
  TV client's public credentials (`BASIC_AUTH`) gives the catalog — browse, search, series,
  seasons, episodes. The endpoints were verified against the live API.

## What is implemented

Browsing (the catalog's popular list), search, and a series page with one shelf of episodes per
season. Everything works anonymously. Playback is deliberately not implemented: every stream
Crunchyroll serves (free episodes included) is Widevine-DRM protected, which pivi's player
cannot decrypt, so the manifest doesn't declare `playback` and episodes are information only.
Also not implemented: sign-in (account tokens), watchlists, simulcast calendars.

## Commands

- `bun install`
- `bun run dev`: run the app against a fake pivi host. Try `status`, `dashboard`, `screen main`,
  `domains`, `problems`. `bun run dev -- --exec "domains"` runs commands once and exits non-zero
  when the host would reject something.
- `bun run validate`: static checks. `bun test`, `bun run typecheck`.
- `bun run image`: bundle the app and build its image from `Containerfile` with buildah (or podman).
- `bun run publish -- <registry>/<repository>`: build and push to any OCI registry, tagged with
  the manifest version and `latest`. Credentials: `PIVI_REGISTRY_USERNAME` and
  `PIVI_REGISTRY_PASSWORD`, or `docker login`.

## Tools for agents

`pivi-app mcp` serves the dev harness as MCP tools (validate, start, status, screen, event,
stream, domains, problems, logs, build), registered for Claude Code in `.mcp.json`.
`bun run dev -- --preview` also shows the screens in a browser.

## Rules

- The app is bundled into one file with tsdown and runs on Node (`Containerfile`), and
  `bun run dev` runs that same bundle on Node. Use web standards and `node:` built-ins: no
  `Bun.*`, no `Deno.*`. Bun is the package manager and test runner, not an API.
- Never write to stdout: it is the protocol channel. Use `app.log` or `console.error`.
- Declare a feature for every handler you add, and add every contacted host to `network.domains`.
- Run `bun run dev` and check `problems` and `domains` after every change that touches the network
  or what the app publishes.
