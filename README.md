# Crunchyroll

Browse Crunchyroll on the TV: popular, new, this season's simulcasts, genres and search, with
series pages and home cards. An app for [pivi](https://github.com/m1212e/pivi).

Crunchyroll streams are DRM protected, so episodes open on crunchyroll.com on your phone
instead of playing on the TV.

```sh
bun install
bun run dev        # run against a fake pivi host, type "help" for commands
bun run validate   # static checks
bun test
bun run image      # bundle the app and build its image with buildah (or podman)
```

See `AGENTS.md` for what each file does.

Install the published image in pivi with `ghcr.io/m1212e/pivi-crunchyroll`. A version tag (`v*`)
publishes it from CI (`.github/workflows/publish.yml`).

To install your own build, publish it to any OCI registry and enter the printed reference on
pivi's Apps page:

```sh
bun run publish -- ghcr.io/<you>/pivi-crunchyroll
```

The image is described by `Containerfile`: your `main.ts`, bundled with tsdown into one file, on
Node, for linux/amd64 and linux/arm64.
