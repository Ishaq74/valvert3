# AGENTS.md — Val Vert II

French-language narrative open-world sim. React 19 + Vite 8 + TS 7 + Three.js; source city geometry and EZ-Tree vegetation are baked/loaded as runtime world data. Single package; GitHub Actions CI runs lint, tests and build. Tests use `node:test` via `tsx`.

## Commands

- Verify with `pnpm lint` (`tsc --noEmit`) **and** `pnpm test` (`tsx --test tests/*.test.ts` : narrative, sectors, streaming, saves). Both pass on a clean checkout. `pnpm format` / `pnpm format:check` use Prettier. ESLint is intentionally absent: `typescript-eslint` does not support TS 7.0 yet.
- `pnpm dev` serves on port 3000 / 0.0.0.0; `pnpm build` and `pnpm preview` for production. `pnpm clean` uses POSIX `rm -rf dist server.js` — run it in Git Bash or delete `dist` manually on Windows.
- **pnpm is the package manager** (`packageManager: pnpm@10.28.0`, `pnpm-lock.yaml`). Do not reintroduce `bun.lock`. CI uses `pnpm install --frozen-lockfile`.

## Architecture

- `src/App.tsx` is the composition root: loads the world, builds interiors, creates `NarrativeWorldEngine` + `WorldRenderer`, owns UI mode state and global keyboard shortcuts. React draws HUD/overlays over one Three.js canvas; the renderer owns pointer lock and movement input.
- `src/simulation/worldEngine.ts` owns game state, world facts, time, dialogue, phone/calls and scene transitions; `GameState` is in `src/types/game.ts`. Three protagonists (`karim`/`prof`/`pere`) × three scenes (`exterior`/`apartment`/`classroom`). The ringing call is part of `GameState` (`IncomingCallState` uses world time, not `performance.now`) so it survives save/load. React subscribes via engine `subscribe()`/`getRevision()`; there is no tick state.
- `App.tsx` is the sole owner of UI mode and dev controls; it mirrors them into the renderer and engine (`setUiMode`). All keyboard shortcuts live in `App.tsx` — SmartphoneOverlay has no key listener (digits 1/2/3 are handled centrally). The renderer clears held keys on blur/visibility change.
- `src/engine/surveyLoader.ts` fetches `/data/world.json` from `public/data` at runtime and builds the exterior from surveyed geometry plus procedural dressing. `HW` comes from the world JSON (321 for the generated world); `validateSurveyData()` rejects truncated/short payloads with a clear error. `getHeight()` intentionally uses the **same triangle interpolation as the rendered mesh** (2 m steps over the heightmap) — do not switch it to fine bilinear sampling or physics drifts up to 2 m from the visible ground. `groundSynthesizer.ts` produces a 1536×1536 ground texture and adds distance-faded GPU micro-detail; keep its generation cost bounded. Sky and interiors are generated in code.
- Survey building vertices (`B`) are in a different vertical datum: each connected building gets a median ground offset plus a foundation skirt. Facade UVs use world-space **per-facade segments** (`BAY=2.2 m`, `STOREY=3.1 m`, tile = 4 bays), never per-triangle origins — per-triangle tangents sliced windows across diagonals. Window sills/lintels and plinth/cornice are merged relief geometry; doors are snapped to the nearest real facade facing the exit. Keep these alignments.
- Root source models live in `data_sources/oldtown_annecy/` and `data_sources/valvert_loverchy/` (OBJ mm, +Z up, ODbL attributions). `npm run prepare:world` is an offline authoring tool only (`scripts/build-world.mjs`): it reads both OBJ once and regenerates `public/data/world.json` + `public/data/baked/*.bin` with LOD0/1/2, with no sector outputs and no merge step. **The game never loads OBJ and never runs it** — no `predev`/`prebuild`. `src/engine/bakedSector.ts` loads quantized binary chunks (`VVB1` header) at runtime. By default, `BakedStreamer` streams only 320 m overlay tiles around the camera (280 m radius at the best tier, reduced to 130 m by the quality controller, max 4 pending), while detailed buildings are rebuilt from `world.json` triangles `B` with per-facade UVs, roofs and merged architectural relief. `?buildings=baked` enables the older extruded proxy chunks for comparison; they use `MeshStandardMaterial` + derived normal map (roughness 0.92). `WorldRenderer` calls `world.bakedStreamer.update(camera.position)` each frame. `?lod=lod0|lod1|lod2` selects the level; generated assets are shipped, never edited by hand. `world.json` is the single continuous world: 321×321 heightmap, 640×640 collision mask, no artificial road ribbon and no sector files. Its `frame` documents the only measurable real frame (Valvert bbox) and the corrected vertical datum; the old town has no bbox in any primary source, so its placement is an explicit, documented approximation, never a geodetic measurement. The loader always fetches `/data/world.json`; there is no `?sector=` selector. See `DATA.md` and `docs/research/oldtown-georeferencing.md`.
- `surveyLoader.ts` derives `CENTER=(hw-1)/2`, `CEL=(hw-1)/R` and `worldHalf` from the world JSON, so non-161 grids work. `WorldRenderer` swaps distant trees to canvas-baked billboard impostors beyond 32 m (low-end GPU) / 55 m, reduced to 24 m / 45 m by the quality tiers — keep this LOD.
- `src/engine/distantHorizon.ts` builds a single low-poly ring of the eight real summits around Annecy from `docs/research/annecy-massifs.md`. Scene north is explicitly `-Z` (+X east) because the OBJ carries no north axis. Keep the ring inside the sky sphere and within the camera far plane.
- Vegetation is generated at authoring time by EZ-Tree (MIT, vendored in `tools/eztree/`) through `scripts/generate-trees.mjs` and baked into `world.json` as `trees`; tremble, oak and pine each use a separate InstancedMesh pair and species-specific distant billboard silhouettes. The runtime never imports EZ-Tree. `THIRD_PARTY_NOTICES.md` carries the licence.
- Full audit and phased remediation plan: `docs/audit/audit-integral.md` (2026-11-29). Phase P0 is blocking; do not start new feature work before it.
- `WorldRenderer` detects weak/integrated GPUs (Intel/Mali/Adreno/PowerVR) and caps internal resolution to 0.85 DPR regardless of the comfort preset. Software renderers (SwiftShader/llvmpipe, i.e. no GPU) keep 1.0 DPR with a 0.85 floor: their cost is barely pixel-bound and a stretched low-res canvas looks blurry. Don't remove this fallback on the low-end target machine.
- The sky dome (`skyDome.ts`) is drawn first (`renderOrder -1000`, `depthTest: false`) and follows the camera height; never draw it last with depth testing — at Annecy's ~450 m altitude it would cover the terrain and show only the zenith colour.
- Distant trees are hidden by compacting `InstancedMesh.count` in `updateTreeLod`, not by zero-scaling matrices (zero-scaled instances still cost vertex work on CPU renderers).
- The `@/` alias resolves to the **repo root**, not `src/` (tsconfig `paths` + Vite `resolve.alias`).
- Saves/settings are localStorage only: `valvert2-slot-{auto,slot-1,slot-2,slot-3}` and `valvert2-comfort-v1`. Envelopes use `app: 'val-vert-ii', version: SAVE_VERSION (3)`; `isValidSaveEnvelope` enforces the exact version plus `doneEvents`, `npcs`, phones, facts and a valid `incomingCall`. Changing save shape requires a version bump and an update there.
- Narrative events in `worldEngine.ts` set their `doneEvents` flag **after** the effect succeeds (e.g. the 19:15 SMS retries if Claire is outdoors). World time clamps at 23:59 instead of wrapping — a wrap would leave all daily flags latched and kill the story. `rngSeed` is part of `GameState`; NPC randomness uses a xorshift32 PRNG so saves replay identically. Message/call IDs use a monotonic counter, not `Date.now()`. Modals use `useModalA11y` (focus trap + focus restore).

## Do not break

- `vite.config.ts` uses `import.meta.dirname` (Vite's native config loader no longer supports `__dirname`) and Rolldown `build.rolldownOptions.output.codeSplitting.groups` to keep chunks under 500 kB. `App.tsx` dynamically imports `WorldRenderer`/`surveyLoader`/`interiors` so the loading screen paints before Three.js downloads — keep those imports lazy.
- The `copy-unbundled-src-assets` plugin in `vite.config.ts` copies `src/assets` into `dist/src/assets` at build time so root-relative generated-image URLs still resolve. `src/assets` does not exist yet, but keep the plugin.
- `DISABLE_HMR=true` deliberately disables HMR and file watching for AI Studio agent edits. Do not "fix" it.
- UI strings and narrative content are in French; keep new content in French.
- `metadata.json` declares a server-side Gemini capability and `.env.example` lists `GEMINI_API_KEY` / `APP_URL` as AI Studio-injected runtime secrets, but no backend or `genai` usage exists in `src`. Do not assume an `/api` layer exists, and do not put the key in client code.

## Manual QA shortcuts

`F3` dev panel (`F` free-fly), `F4` frame-budget HUD (mean + p95, draw calls, triangles, pending tiles, active tier), `[`/`]` manual quality tier (`M` back to auto), `Tab` phone, `P` protagonist switcher, `V` third-person, `E` interact, `1`–`3` dialogue/call choices, `Escape` autosaves and returns to menu.

## Agent skills

### Issue tracker

Issues and specs for this repo live in GitHub Issues (Ishaq74/valvert3), using the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five canonical triage roles map to same-named GitHub labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
