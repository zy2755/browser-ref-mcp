# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Full release notes — with the background of each fix and upgrade notes — live on the [Releases](https://github.com/zy2755/browser-ref-mcp/releases) page.

## [0.2.1] — 2026-11-29

### Fixed

- **Tabs are no longer lost after a crash or restart.** Three causes: tab structure changes were only coalesced for 600 ms before being written; the persisted session was read *after* the startup blank page had already overwritten it; and a new tab reported `about:blank` at creation time, which is what survived a crash and got filtered out on restore.
- **Orphan-browser cleanup no longer kills the server on macOS/Linux.** It matched the whole command line for `chrome|msedge`, so the server's own `--channels chrome,msedge` argument matched. It now matches the executable name only.
- Two concurrent saves could fight over the same `.tmp` file (single-flight guard added).

### Changed

- Releases are now gated on tests: new `ci.yml` runs build + version check + headless smoke on ubuntu-latest and windows-latest; `publish.yml` reuses it via `workflow_call` and `needs` it.
- Shutdown forces a save while skipping per-tab title lookups, so quitting never lags.
- Smoke suite grew from 40 to 42 checks, including a 3-tab + `SIGKILL` recovery case.

### Added

- Cursor plugin manifest.
- Listings on mcpservers.org and awesome-mcp-servers; CI badge on both READMEs.

## [0.2.0] — 2026-11-16

### Changed

- All 14 `browser_*` tool descriptions and parameter docs rewritten in English — tool descriptions are what the model reads when choosing a tool.

### Added

- Claude Code plugin: `plugin/.claude-plugin/plugin.json`, `plugin/.mcp.json`, and a `browser-control` skill that explains how to drive the browser well.
- Official MCP Registry entry (`server.json`, `io.github.zy2755/browser-ref-mcp`).
- LobeHub marketplace manifest (`lhm.plugin.json`).
- `scripts/sync-version.mjs` — keeps the version in sync across six files; `npm run check-version` verifies it.

### Fixed

- Marketplace icons are served through jsDelivr, since `raw.githubusercontent.com` is unreliable from mainland China.

## [0.1.1] — 2026-11-16

### Added

- First public npm release as `browser-ref-mcp`: 14 `browser_*` tools, semantic snapshots with `[eN]` refs, shadow DOM and cross-origin iframe flattening, stale-ref re-resolution by role + accessible name, self-healing sessions, and a persistent isolated profile at `~/.browser-mcp/profile`.
- OIDC Trusted Publishing with provenance; Apache-2.0 license; bilingual READMEs.
