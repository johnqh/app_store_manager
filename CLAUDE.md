# CLAUDE.md

## What this is
Local web app to drive the `app_store/` submission flow of **any** project: edit config/store
text, manage screenshots, sync languages, and run the capture/compose/submit scripts. It is a
**thin UI over each project's `app_store/scripts/*.sh` wrappers** (which call
`~/projects/workflows/app_store/*`). Never reimplement those scripts here.

## Stack
React 19 + Vite + TailwindCSS SPA, UI from `@sudobility/components` on the `@sudobility/design`
default theme. Backend is a single **Bun server** (`server.ts`) that does all filesystem work,
spawns scripts, and serves the built SPA. Package manager is **Bun** (not npm/yarn).

## Commands (verified)
- `bun install` — first time; pulls `@sudobility/*` from the npm registry.
- `bun run start` — `vite build` then serve at http://localhost:4317 (override with `PORT`).
- `bun run server` + `bun run dev` (or `bun run dev:all`) — API on :4317, Vite dev on :5319
  (proxies `/api` → :4317).
- `bunx tsc --noEmit` — type-check. **There is no test or lint script.**

## Architecture
- `server.ts` — Bun HTTP server. Routes under `/api/*` (recent, pick, project, devices/options,
  file, screenshots/{upload,copy-raw,delete}, text/invalidate, settings, languages/sync,
  screenshot, run). `run` streams script output over **SSE**. Any non-`/api` GET serves `dist/`.
- `src/App.tsx` — shell: app context (`useApp`), project picker, sidebar, SSE run management.
- `src/tabs/*.tsx` — Overview, Devices, Paths, StoreText, Screenshots, Languages, Run.
- `src/lib.ts` — labels, device/field specs, **store-text validation limits**, platform
  detection. OS→store mapping: iOS/iPadOS/macOS → `apple`, Android → `google`, Windows →
  `microsoft` (these are the `submit.sh --platforms` tokens).
- `src/api.ts` fetch client, `src/types.ts` shared types, `src/ui.tsx` re-exports + token
  components, `src/main.tsx` entry.

## Key conventions & gotchas
- **All validation/business logic runs in the browser** from the loaded project bundle; the
  server only touches the filesystem and spawns scripts. Keep that split.
- **Everything is scoped to `<project>/app_store/`.** The server rejects path escapes — new FS
  endpoints must stay inside that folder.
- **Script allow-list:** `server.ts` `ALLOWED_SCRIPTS` gates what the Run tab can invoke
  (build, prepare, capture, capture_raw, compose, localize, submit, cleanup, status, doctor). Add
  a script name here before the UI can run it.
- **`submit.sh` is real** — it uploads to live App Store Connect / Google Play / Microsoft
  Store. Prefer the dry-run path when exercising it.
- **Theme must be activated in `src/main.tsx`** (`configureTheme(defaultTheme)` + inject
  `generateThemeCSS`), or `@sudobility` components and semantic Tailwind tokens (`bg-primary`,
  `text-foreground`, …) won't resolve.
- Recent projects + per-project settings persist in `~/.app_store_manager/config.json`.
- Language folders are matched **case-insensitively** (repos mix `zh-Hant` / `zh-hant`).
- `dist/` and `bun.lock` are gitignored.
