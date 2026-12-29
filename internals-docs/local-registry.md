# Local Registry (Verdaccio)

The GWEN ecosystem is split across multiple repositories (`gwenjs/gwen`, `gwenjs/cli`, and future plugin repos). During local development, these repos need to consume `@gwenjs/*` packages from each other without waiting for a real npm publish.

Verdaccio acts as a local npm registry proxy. It serves `@gwenjs/*` packages from local builds while forwarding everything else to the real npm registry.

---

## One-time Setup

**Install Verdaccio globally:**

```bash
npm install -g verdaccio
```

**Create a local `.npmrc`** at the root of each repo that consumes `@gwenjs/*` packages (this file is gitignored):

```ini
@gwenjs:registry=http://localhost:4873
//localhost:4873/:_authToken=local-dev
```

The token value is arbitrary — Verdaccio is configured to allow anonymous publishing for `@gwenjs/*`.

---

## Daily Workflow

**Start the registry** (once per dev session, from the `gwen` repo root):

```bash
pnpm verdaccio:start
```

This starts Verdaccio on `http://localhost:4873` using the project config in `verdaccio.yaml`.

**Publish packages after making changes:**

```bash
pnpm verdaccio:publish
```

This command:
1. Builds the `@gwenjs/*` packages (`pnpm build:ts`)
2. Packs them into `stack/` (`node scripts/stack/pack.mjs --out stack`)
3. Publishes that directory to the local registry (`node scripts/stack/registry.mjs publish --out stack`)

Each `pnpm verdaccio:publish` registers one throw-away user in the registry's htpasswd (`./.verdaccio/htpasswd`, `auth.htpasswd.file` in `verdaccio.yaml`). Delete that file to reset.

**Install in a consumer repo** (cli, plugin, etc.):

Install the exact stamp from `stack/stack-manifest.json`, or the dist-tag `integration`. Other packages still come from npm.

---

## Cross-repo Development

When you are working on `gwen` and a consumer repo at the same time:

```bash
# In gwenjs/gwen — after changing a package
pnpm verdaccio:publish
```

Read the stamp from `stack/stack-manifest.json` (`version`). It is `1.0.0-integration.<UTC yyyymmddHHMMSS>.g<sha7>`. Publish sets the dist-tag `integration`.

In the consumer repo, install that exact stamp or the tag:

```bash
pnpm add @gwenjs/core@integration
```

A `0.x` range does not select this stamp.

---

## Configuration

**`verdaccio.yaml`** (project root) configures the local registry:

- `@gwenjs/*` packages: anonymous publish and access, no proxy to npm
- All other packages: proxy to npm, publish requires auth

**`scripts/stack/pack.mjs`** writes `stack/stack-manifest.json` and the tarballs. **`scripts/stack/registry.mjs`** `publish` sends those tarballs to the local registry. This command does not clear registry storage.

**Storage** defaults to `~/.local/share/verdaccio/storage`. Override with the `VERDACCIO_STORAGE_PATH` environment variable if needed.

---

## Setting Up a New Consumer Repo

Any new repo that depends on `@gwenjs/*` (plugin, tool, etc.) needs:

1. A `.npmrc` file at its root (gitignored):
   ```ini
   @gwenjs:registry=http://localhost:4873
   //localhost:4873/:_authToken=local-dev
   ```
2. Add `.npmrc` to `.gitignore`

That's it. Once Verdaccio is running and `pnpm verdaccio:publish` has been run, install the stamp from `stack/stack-manifest.json` or the dist-tag `integration`. A `0.x` range does not select that stamp.

---

## CI

The job `stack-pack` of `ci.yml` packs the framework into the `stack-tarballs` artifact (kept 7 days). It runs only when the change is under `packages/**`, `crates/**`, `scripts/stack/**`, `scripts/fix-dts-extensions.mjs`, `scripts/build-wasm.sh`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `package.json`, `.github/workflows/ci.yml` or `.github/actions/**`, and the path is not `**/*.md` and not under `docs/**`.

Each satellite repository installs its `@gwenjs/*` dependencies from that artifact through `node scripts/stack/registry.mjs run --satellite <dir>`. To test the satellites together, add `--publish <repository-url>` once per satellite: the harness clones the `integration/hooks` branch (`--publish-branch` changes it), builds it against the stack, packs it and publishes the tarball into the same throw-away registry before the target runs, so `pnpm install` of the target and `npm view @gwenjs/<name>@integration` resolve it. The workflow `.github/workflows/stack-all.yml` does this for the seven satellites; it is not part of `ci.yml`. Nothing is published to npm.

Each run has its own pnpm metadata cache in its temporary folder (the store stays shared). Before its install it takes the `@gwenjs/*` packages out of the lockfile and of `node_modules/.pnpm` of the satellite folder. Older runs left `127.0.0.1+<port>` folders in your own cache; to remove them by hand: `rm -rf ~/Library/Caches/pnpm/metadata*/127.0.0.1+*` (on Linux, `~/.cache/pnpm`).
