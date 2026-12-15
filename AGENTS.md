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
  Images are served from `www.crunchyroll.com/imgsrv/`, so no separate image host is needed.
- `main.ts`: connects the app to pivi with `defineApp`: the screens, the home cards and the
  events. The `browse` screen has the sidebar and opens series pages in place; `card-0` …
  `card-11` are one series page per home card, so a home card opens its series directly (fixed
  ids, since the host never forgets a screen and caps how many an app may publish). A home
  card's page starts loading when its skeleton row fires `onReachEnd`, since nothing else tells
  the app a screen opened.
- `api.ts`: Crunchyroll's app API (beta-api.crunchyroll.com): an anonymous token from the
  Android TV client's public credentials (`BASIC_AUTH`) gives the catalog: browse (popular, new,
  by genre, by simulcast season), search, genres, seasonal tags, series, seasons, episodes.
  Titles and descriptions come in the user's locale. The parse functions are tested against
  recorded responses in `fixtures/` (`api.spec.ts`); re-record them when the API changes.
- `history.ts`: recent searches and recently viewed series, per profile in `/storage`.
- `i18n.ts`: the app's own text in English and German.

## What is implemented

Popular, newly added, this season's simulcasts and genres, each as an endless grid; search with
results as you type, keyboard suggestions and recent searches; recently viewed series; a series
page with details, a season picker and the episodes of the chosen season (a running simulcast
opens at its newest season); home cards (recently viewed, then simulcasts, then popular) that
open their series page. Everything works anonymously.

Playback is not implemented: every Crunchyroll stream is Widevine-DRM protected and needs a
Premium account, and pivi's player has no DRM license support yet. Episodes and series open on
crunchyroll.com on the paired phone instead (`openOnPhone`). Also not implemented: sign-in,
watchlists and watch progress, which all need an account.

## Testing against the live API

`bun run dev` proxies the app's traffic like the sandbox does. Script a session by piping
commands, for example
`(sleep 10; echo "event browse series:GRDV0019R"; sleep 5; echo "screen browse"; echo problems; echo quit) | bun run dev`.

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
