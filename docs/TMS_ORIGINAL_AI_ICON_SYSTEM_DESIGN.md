# TMS — Original AI Icon System Redesign

Status: DESIGN IN PROGRESS  
Branch: `design/tms-original-ai-icon-system`  
Scope: design and asset architecture only; do not merge, deploy, or change any user's selected icon pack without separate approval.

## 1. Design direction

Create one coherent premium enterprise icon family based on the user's reference board and the approved direction from the in-chat AI concept:
- Modern AI / premium 3D, primarily Iridescent Titanium + Chrome with controlled electric-cyan, deep-blue and violet accents.
- Crisp, high-contrast silhouettes; restrained glow; realistic bevel, edge highlights and contact shadow.
- Transparent genuine alpha; consistent optical size, safe margin, lighting direction, perspective and material response.
- Must remain immediately recognizable at 24, 32, 48, 64 and 128 CSS px.
- Each icon is an original standalone asset. Never crop, extract, trace, or reuse any glyph from the composite reference board.
- Production source asset target: individual 1024×1024 PNG with alpha per semantic icon; optimize delivery derivatives only after visual QA. Do not upscale small artwork.

## 2. Existing implementation findings

- The tenant app already has a 10-pack preference system in `web/src/lib/iconPack.ts`, with account metadata synchronization and local cache fallback.
- `web/src/components/MenuIcon.tsx` routes app-wide icons through `AppIcon` and the selected pack.
- `web/src/components/IconPackSettings.tsx` contains the 10-pack selector and a gallery.
- `web/src/components/IconPackArtwork.tsx` currently maps semantic names to hand-authored SVG silhouettes/material simulations. The five core glyphs (home, ticket, bus, chart, settings) are instead displayed by cropping 50 tiles from `/assets/ai-icon-artwork/investor-reference.png`. This directly conflicts with the standalone-original-artwork requirement and must be removed from the final asset path.
- `web/scripts/check-icons.mjs` currently requires the composite investor sprite and checks the crop coordinates; those checks must be replaced by checks for independent asset completeness, alpha, dimensions and mapping coverage.
- `web/src/screens/SuperAdminControlCenter.tsx` uses Unicode symbols as navigation icons rather than the shared semantic icon component. Super Admin must be brought into the same visual language without importing tenant navigation or changing its authorization/data boundary.
- Tenant navigation mappings live in `web/src/lib/adminMenu.ts`; other app-wide actions use `AppIcon` throughout components and screens.

## 3. Coverage inventory to complete before replacement

Audit every visible icon usage and classify by semantic identity:
1. Tenant navigation: desktop sidebar, mobile bottom tabs, quick-access menu, module groups.
2. Tenant action icons: search, add/edit/delete, save/cancel, print/download, camera/QR, status, lock/unlock, notifications, account/device, support and AI actions.
3. Module-specific icons across all M01–M10 screens and their shared components.
4. AI Center and AI assistant surfaces.
5. Super Admin navigation, header actions, infrastructure/server status, AI models, wallet/SMS, audit and self-healing surfaces.
6. PWA/browser installation and notification icons where they are part of the in-app icon system; keep product logos/brand marks separate unless explicitly included in the inventory.

For every semantic icon record: stable key, Vietnamese label, owning module/surface, current component/call sites, usage sizes, meaning, and acceptance status. Do not infer an icon's meaning from its current glyph alone.

## 4. Asset architecture

- One source asset per semantic icon, not one composite sprite or a crop-based runtime atlas.
- Keep semantic keys stable so module code and permissions are unaffected.
- Add an explicit manifest mapping semantic key → asset path, accessible label/description, and owning category.
- Use the same asset and renderer across tenant Desktop/Tablet/Mobile, Premium/Classic, light/dark, and Super Admin; allow size-aware rendering, not different artwork per screen.
- Keep icon geometry and lighting legible at 24px; remove nonessential micro-detail that collapses at small sizes.
- Do not silently fall back to a font glyph, emoji, generic placeholder, or unrelated symbol when an asset is missing. Missing assets must fail validation.
- Preserve account-level selection and cross-device synchronization behavior until a separately approved migration changes it.

## 5. Safety and compatibility constraints

- Icon-only change: no business logic, route, permission, tenant isolation, auth, database schema, or server configuration changes.
- Do not alter the user's active pack or account metadata during design/QA.
- Do not remove the existing 10-pack preference or change its default without explicit approval. The new original 3D family can be introduced as a new candidate pack; final account-wide activation is a separate decision.
- Keep tenant app and Super Admin visual integration isolated at component boundaries; do not couple their runtime/data contexts.
- No PR, merge, main-branch write, or deployment as part of this design stage.

## 6. Quality gates

- Manifest completeness: every audited visible icon has exactly one semantic mapping and a real standalone asset.
- Image integrity: each master asset is 1024×1024 PNG, true RGBA alpha (not a checkerboard or solid-color fake transparency), non-empty bounds, consistent safe margins, no text except symbols that are intrinsically required and approved.
- Visual QA: inspect each icon at 24/32/48/64/128 px against light/dark backgrounds; confirm silhouette, edge sharpness, contrast, consistent material, perspective and optical weight.
- Responsive QA: Desktop, Tablet and Mobile; Classic and Premium; light and dark.
- Functional QA: no missing mappings, broken buttons, altered navigation, or regressions in icon-pack persistence.
- Run icon-specific validation and relevant tenant/SA UI tests only; full regression only if shared dependencies are materially affected.
- PASS is locked; do not rework already-passing assets unless a later change invalidates their evidence.

## 7. Acceptance sequence

A. Finish inventory and semantic manifest.  
B. Establish the single master material/lighting specification and asset naming rules.  
C. Produce independent artwork assets and inspect alpha/dimensions.  
D. Replace crop-based and generic fallback rendering with the standalone asset registry.  
E. Convert remaining legacy/Unicode navigation glyphs, including Super Admin.  
F. Validate responsive sizes, contrast, accessibility and account synchronization.  
G. Report PASS/BLOCKED with exact coverage and evidence. Do not activate the new pack for the user's account or deploy until separately instructed.


## Implementation progress

### Completed in the isolated design branch
- Removed the runtime sprite-cropping path for the five core glyphs. Home, ticket, bus, chart and settings now use their own semantic vector geometry and the same material renderer as the rest of the icon family.
- Removed the check that required the investor composite board as a runtime asset. The icon validation now rejects any future reintroduction of sprite-crop constants or crop markers.
- Replaced Super Admin sidebar Unicode pictograms with the shared semantic icon renderer. Super Admin remains a separate screen and retains its existing authorization and data boundaries.
- Added a dedicated wallet glyph and semantic mapping for the Super Admin wallet navigation.
- Adjusted Super Admin icon alignment for the shared renderer.
- Preserved the ten existing pack IDs, order, account preference persistence and default. No account selection was changed.

### Remaining before acceptance
- Complete a full repository-wide inventory of all visible icon call sites, including dynamic and conditional AppIcon names and any standalone Unicode/emoji icon remnants.
- Refine individual glyph geometry where the current generic silhouette is not sufficiently distinctive for its business meaning.
- Decide and implement the production asset delivery format. Current artwork is authored as scalable inline SVG with material rendering; this is crisp at arbitrary CSS sizes but is not yet a library of standalone 1024×1024 RGBA PNG masters. Do not label the PNG requirement as passed until real alpha-channel PNG assets are generated and inspected.
- Run `npm run check` in `web`, then targeted responsive visual QA at 24–128 px on Desktop/Tablet/Mobile and light/dark themes.
- Verify no visible icon outside the shared renderer remains, including Super Admin header controls and module-specific components.

Current status: **IN PROGRESS — NOT ACCEPTED, NOT MERGED, NOT DEPLOYED.**


### Additional icon coverage pass
- Live AI assistant controls now render through the shared semantic icon component instead of emoji/text pictograms (microphone, mute, camera, screen, play, refresh, keyboard, collapse, close and volume).
- Added standalone keyboard and checkmark vector shapes; notification acknowledgement uses the shared check icon.
- Added the wallet mapping for the Classic/Material pack as well as the AI artwork path, preventing an unknown-glyph fallback.
- Reviewed the tenant shell, mobile menu, camera, AI sheet, document viewer, devices, branch cameras and dispatch board for emoji icon remnants. The live assistant and notification acknowledgement were the visible exceptions found and have been converted.
- Super Admin sidebar entries now use named semantic icons; verified there are no remaining short Unicode pictograms in its navigation item definitions.

Current implementation remains **IN PROGRESS**. The repository-wide inventory, all module-specific action icon call sites, standalone PNG master generation/alpha verification, and executable test/visual QA are still outstanding. No PASS claim is made.
