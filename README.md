# outl plugin registry

The day-zero "store" for [outl](https://github.com/avelino/outl) plugins: a single versioned `registry.json` that the CLI and GUI clients read to **list and search** installable plugins.
No server, no API — just a JSON file, served statically.

Clients fetch it from:

```
https://plugins.outl.app/registry.json
```

## Hosting (Netlify → plugins.outl.app)

The repo stays a **clean index** — the per-plugin bundles are **not committed**.
A Netlify build step (`scripts/build.mjs`) reads `registry.json`, downloads each plugin's `plugin.json` + bundle from its GitHub `repository`, and writes them under `/p/<id>/`, which is then served at `https://plugins.outl.app/p/<id>/…`.
`netlify.toml` serves everything with a JSON content-type and permissive CORS (so the desktop/mobile webviews can fetch cross-origin), plus `index.html` as the landing page.

To deploy: connect this repo to a Netlify site and point the `plugins.outl.app` custom domain at it.
Every push to `main` rebuilds (re-fetching the bundles) and publishes.
Pin the bundles to a tag by setting `OUTL_REF` in the Netlify site env (defaults to `main`).

## What's here

| File | Purpose |
|---|---|
| `registry.json` | The index every client reads (`https://plugins.outl.app/registry.json`). |
| `staged.json` | Entries waiting on an unreleased outl. Validated, but no client or build step reads it. |
| `released-host.json` | Tag, plugin API and capabilities of the latest released outl. Bumped on each outl release. |
| `schema/registry-v1.json` | JSON Schema the index validates against (CI + editor autocomplete). |
| `scripts/build.mjs` | Netlify build: downloads each plugin's bundle into `/p/<id>/` (a build artifact, gitignored). |
| `netlify.toml` | Hosting config — build command, content-type, CORS, cache headers. |
| `index.html` | Landing page at the domain root. |

> **The bundle host:** a client's "tap to install" downloads `https://plugins.outl.app/p/<id>/plugin.json` + the bundle, validates the manifest, freezes the bundle hash, and installs — the same path a local `outl plugin install <dir>` takes.

## Adding a plugin

Open a PR adding an entry to `registry.json`:

```jsonc
{
  "id": "app.outl.examples.todo-archiver",   // reverse-DNS, MUST match the plugin's plugin.json `id`
  "name": "TODO Archiver",
  "description": "One sentence on what it does.",
  "author": "your-handle",
  "repository": "github:user/repo",           // install source; subdir ok: github:user/repo/plugins/foo
  "category": "productivity",
  "keywords": ["todo", "archive"],
  "capabilities": ["op-hook", "slash-command"], // mirror plugin.json — drives discovery filters
  "permissions": ["read-page", "write-page"],   // mirror plugin.json — users see the ask before install
  "api": "^1.0",                                 // optional; mirror plugin.json `api` (host API range)
  "latest": "1.0.0",
  "versions": ["1.0.0"]                          // published tags, newest last
}
```

Rules:

- `id`, `capabilities`, and `permissions` **must** match the plugin's `plugin.json` (the install verifies the manifest anyway).
- `api` is optional; when set it mirrors plugin.json `api` so clients can hide or warn about plugins the installed outl can't run.
- `repository` is what `outl plugin install` resolves: `outl plugin install github:user/repo` clones the repo at the newest semver tag (or `…#v1.2.0` to pin one).
- Every `registry.json` capability must be in `released-host.json`, and `api`, when set, must be satisfied by its `api` (`^1.0` or a plain `1.0`). Otherwise the released app lists the plugin and fails on install.
- Ids are unique across `registry.json` and `staged.json`.
- Keep `versions` newest-last; bump `latest` on a new release.
- `latest` must be the `version` in the plugin's `plugin.json`. The build fails when `latest` is ahead of it, and the previous deploy stays live. When it is behind, the build warns and users see no update.

## Releasing a new version

outl shows an update when `latest` is newer than the installed version, so a fix that ships without a version bump reaches nobody who already has the plugin.

1. In the plugin's repo, bump `version` in `plugin.json`, commit the bundle and push.
2. Here, set `latest` to that version and append it to `versions`. The push to `main` publishes both.

## Staged entries

A plugin that needs a capability or API newer than the released app goes in `staged.json` (same shape as `registry.json`), not in `registry.json`. It is validated but never published: `scripts/build.mjs` reads only `registry.json`, so no `/p/<id>/` bundle is served for it.
In the release PR, bump `released-host.json` and move the entry to `registry.json`, keeping ids sorted.

Entries are validated against `schema/registry-v1.json` in CI (`npm ci && node scripts/validate.mjs` locally). Ids must be unique and sorted, and `latest` must be the last of `versions`.

## Installing from the registry

Today, install directly from a plugin's GitHub source (the `repository` field of its entry):

```sh
outl plugin install github:user/repo          # newest semver tag
outl plugin install github:user/repo#v1.2.0   # pin a tag
```

In-client discovery (`outl plugin search` + a browse/install screen in the desktop & mobile apps that read this `registry.json`) is the next step.
A hosted registry (`registry.outl.app`) with full-text search and install counts comes later, only when volume justifies the infrastructure — the schema here is forward-compatible with it.
