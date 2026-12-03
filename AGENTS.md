# AGENTS.md — Suno Workbench

## Architecture and scope
React/TypeScript/Vite static app. `src/lib/` contains compiler, fidelity and lyric logic; `src/components/`, `src/pages/`, `src/routes.ts` implement the UI and routes; `src/content/` is guide content. Read `CONTRIBUTING.md`, `SECURITY.md`, `docs/PROMPT_FIDELITY_METHODOLOGY.md`, `docs/LYRICS_STUDIO_OVERHAUL.md` and relevant release notes. Keep source-lyric transformations source-only and distinguish textual fidelity from musical quality.

## Development and validation
Node 22+ and npm: `npm ci`, `npm run lint` (TypeScript), `npm test`, `npm run build`, `npx playwright install --with-deps chromium`, `npm run test:browser`. Unit tests live in `tests/*.test.ts`; browser tests in `e2e/`. Add exact regression cases for compiler constraints, length, source spans, malformed imports, storage and fidelity. Test hosted and offline HTML, CSP, keyboard navigation, and axe. Do not infer actual Suno music quality or current external product behavior from textual tests.

## Security and release
Keep briefs, generated prompts and lyrics on-device by default. Never introduce remote AI calls, analytics, credentials or silent persistence. Optional AI behavior and any external transfer must be clearly disclosed and opt-in. Use synthetic test content. Preserve source fidelity and input limits. Do not weaken CSP, dependency checks or manual-release gates.
`.github/workflows/deploy.yml` builds/tests hosted and offline app; `release.yml` publishes a versioned HTML and checksum. Keep `package.json`, lockfile, README, release notes and guide references consistent. Use a scoped PR and exact head checks; do not move tags or overwrite assets. Manual publication must pass the browser gate. A source merge is not evidence of published artifacts.
## Next work
P1: integrate the pending Lyrics Arranger import hardening, review immutable-release behavior and branch protection, complete v5.8.0 after regression. P2: keyboard and local-draft QA, fidelity benchmarks, user-controlled prompt length and rephrase acceptance.
