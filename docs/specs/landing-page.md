# Landing page

Approved 2026-12-08 on branch `feature/landing-page`.

## Behavior

- `/` serves a public, minimal landing page for Anatomy without requiring
  authentication or triggering repository analysis, uploads, or model calls.
- The authenticated workspace dashboard moves to `/dashboard`. All workspace
  navigation, organization switcher redirects, `/start` redirects, and
  sign-in/sign-up fallback redirects point to `/dashboard`.
- Protected routes (`/dashboard`, `/analyses/*`, `/start`, `/api/*`) remain
  protected by `proxy.ts` and `WorkspaceLayout` organization checks.
- The landing page reuses the existing theme tokens (`--canvas`, `--surface`,
  `--raised`, `--line`, `--fg`, `--fg-muted`, `--accent`), Geist Sans/Mono
  typography, and `ThemeControl` (`system | light | dark`).
- Four compact sections: quiet navigation bar, hero with primary CTA
  (`Explore a repository` -> `/dashboard`) and anchor link (`See the map` ->
  `#map`), a static example dependency map with a source-cited Q&A snippet and
  three concise benefits, and a closing invitation with a minimal footer.
- All motion is subtle and respects `prefers-reduced-motion`. Mobile layouts
  have no horizontal overflow at 360px.

## Acceptance and verification

- Terminal checks: `pnpm typecheck`, `pnpm lint`, `pnpm build`,
  `pnpm check-links`, and `git diff --check` pass after the final edit; `pnpm test`
  status is recorded separately if pre-existing CRLF fixture mismatches persist.
- Manual browser checks (user): signed-out access to `/`, signed-out redirect
  from `/dashboard` to `/sign-in` and back, signed-in CTA navigation to
  `/dashboard`, 360px mobile layout without horizontal overflow, `light` /
  `dark` / `system` theme switching, and `prefers-reduced-motion`.
