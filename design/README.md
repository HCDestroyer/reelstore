# ReelStore design system (work in progress)

One source of truth for the look of every front (web player, admin panel, native Android, desktop Rust), so they stay consistent.
This folder is meant to move to its own repository once it is mature; until then it lives on the `claude/design-system` branch.

## Status

The approved design (artifact "ReelStore Design") is implemented in the web settings, the web PIN gate and the native Android settings and PIN dialog. The admin panel uses the same theme (`design/theme.css`), island navigation and alerts. Not yet: the Rust desktop player does not exist.

## Direction of the data

```
HeroUI theme overridden in design/theme.css (the reference)
   └─ design/extract-tokens.cjs   (browser resolves every colour to sRGB, lengths to px)
        └─ design/tokens.json     <- committed, generated; do not edit by hand
             └─ design/generate.cjs
                  ├─ native/app/src/main/res/values{,-night}/tokens_colors.xml, values/tokens_dimens.xml   (Android)
                  └─ design/generated/tokens.rs                                                         (Rust / egui)
```

- Change the look in the web theme, then: `cd app && npm run build && node ../design/extract-tokens.cjs && node ../design/generate.cjs`.
- `node design/generate.cjs --check` fails when the generated files are out of date (CI: `design.yml`).
- Related shared contracts live in `contract/` (playlist and manifest fixtures, `transitions.json`).

## Plan

1. Tokens (done): colours light/dark, radii, spacing, base font.
2. Component catalogue with measurements and states, a gallery page on the web, and the shared component folder for `app/` and `admin/`.
3. `reelstore-ui` crate (egui) implementing the same components, compared against the web gallery with headless screenshots.
4. Android settings with these tokens: plain Views (decided for performance: no Compose runtime on old devices). Done: islands, draft with save/discard, vivid alerts, PIN pad.
5. Move `design/` (and the Rust UI crate) to its own repository.

## Known gaps

- Fonts: HeroUI uses the system UI font stack. Native Android uses Roboto; the desktop player must bundle a font that matches.
- Only colours, radii, spacing and the base font are extracted so far. Component sizes (heights, paddings) come in step 2.
