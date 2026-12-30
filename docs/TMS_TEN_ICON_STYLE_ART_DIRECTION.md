# TMS — Ten-Style Icon Art Direction Matrix

Status: DESIGN BASELINE — all ten styles must be designed and quality-checked before any account-wide replacement.
Reference: user's ten-style concept board and approved crisp modern AI direction.
Shared requirement: one original semantic silhouette per function, independently authored; same geometry and optical proportions across all ten styles. No composite-board crops, emoji, font-glyph fallbacks, watermarks, text, frames or background scenes.

## Shared master geometry and export rules
- Master canvas: 1024×1024, centered optical alignment, consistent 12% safe margin, genuine transparent RGBA alpha.
- Geometry: clean recognizable silhouette, controlled bevels and edge highlights; no micro-details that disappear below 32px.
- Lighting: upper-left key light, restrained lower-right contact shadow; identical camera/perspective and light direction across a pack.
- Legibility: test at 24, 32, 48, 64, 96 and 128px against both light and dark UI surfaces.
- Deliver each semantic icon as an independent file; filenames use stable semantic keys. No sprite sheet as a runtime asset.
- All ten packs share semantic meaning and shape; only material, color, surface response and lighting accents vary.

## The ten styles

### 01 — AI Outline
Material: precision-machined luminous contour with a restrained inner edge.
Palette: electric blue, cyan and cool white.
Depth: shallow engraved rim, minimal extrusion.
Lighting: crisp thin edge highlight; almost no bloom.
Character: technical, light, clean, highest small-size legibility.

### 02 — AI Solid
Material: dense enamel / anodized solid body.
Palette: royal blue, deep indigo and controlled cyan highlights.
Depth: compact single-piece relief with a firm sidewall.
Lighting: strong face-to-side contrast and a short contact shadow.
Character: bold, stable, high contrast.

### 03 — AI 3D Realistic
Material: precision molded alloy with a satin metallic face.
Palette: cyan, azure and deep navy.
Depth: clearly extruded 3D body with bevels and realistic sidewall.
Lighting: physically plausible key/fill balance, fine rim highlight, restrained shadow.
Character: premium enterprise hardware, readable silhouette.

### 04 — AI Glassy Pastel
Material: translucent optical glass with soft pastel internal refraction.
Palette: ice blue, lavender and pearl.
Depth: layered glass volume with visible rim thickness.
Lighting: broad softbox reflection, gentle caustic accents; avoid milky opacity.
Character: approachable, elegant, light.

### 05 — AI Chrome 3D
Material: polished chrome / brushed stainless steel with mirror bands.
Palette: silver, graphite and cool blue reflections.
Depth: substantial extrusion and sharp machined bevel.
Lighting: defined studio strip reflections, dark-to-bright metal transitions.
Character: industrial precision, crisp and authoritative.

### 06 — AI Holographic
Material: iridescent holographic film over a glass-metal substrate.
Palette: cyan, electric blue, violet and magenta.
Depth: medium extrusion; holographic color confined to face and selected edges.
Lighting: directional spectral reflections, glow kept subtle.
Character: futuristic AI, high energy without sacrificing clarity.

### 07 — AI Liquid Glass
Material: fluid transparent glass with a smooth liquid meniscus.
Palette: clear ice, cyan and ocean blue.
Depth: rounded glass volume with visible inner refraction.
Lighting: soft caustics, controlled specular arcs and realistic transparency.
Character: fluid, intelligent, refined.

### 08 — AI Sculpted Ceramic
Material: premium glazed ceramic / porcelain.
Palette: warm ivory, pearl, champagne and muted stone.
Depth: smooth sculpted relief with soft bevels.
Lighting: broad satin highlight, subtle glaze sheen and soft contact shadow.
Character: calm, tactile, understated luxury.

### 09 — AI Iridescent Titanium
Material: anodized titanium with a controlled thin-film interference finish.
Palette: titanium graphite, electric cyan, blue, violet and restrained magenta.
Depth: strong but compact machined extrusion; crisp edge chamfers.
Lighting: metallic directional reflections; color shift follows surface angle, not a flat rainbow fill.
Character: flagship TMS AI identity; modern, premium and unmistakable.

### 10 — AI Soft Clay 3D
Material: soft-touch polymer / sculpted clay with a fine matte finish.
Palette: warm amber, coral-orange and soft graphite accents.
Depth: rounded, friendly volume with soft bevels.
Lighting: diffused studio lighting and gentle ambient occlusion.
Character: friendly, approachable, clear at small sizes.

## Pack-wide acceptance matrix
For every semantic key, all ten styles must be present and checked:
- 10/10 style variants exist; no style silently falls back to another style.
- Shape and semantic meaning remain identical across variants.
- 1024×1024 RGBA master has non-empty alpha bounds and no opaque canvas.
- No edge clipping; consistent optical scale and safe margins.
- 24px and 32px recognition test passes on light and dark backgrounds.
- 48–128px detail and material test passes.
- No text, labels, watermark, generic stock appearance or reused composite artwork.
- Manifest contains all ten variants and stable paths for every semantic key.

## Current implementation status
The codebase already contains ten named style IDs and an SVG material renderer. That is a useful interactive prototype, not proof of completed production artwork. The ten visual art directions above are the design contract. The existing SVG renderer must be visually validated against this contract; independent 1024×1024 RGBA masters and their alpha-channel validation remain outstanding. Do not mark the ten-style icon set accepted until every semantic key passes all ten styles.


## Implementation checkpoint — 2026-12-30

- The runtime vector renderer now defines all ten approved material modes: outline, solid, realistic, glass, chrome, holographic, liquid glass, sculpted ceramic, iridescent titanium, and soft clay.
- The ten pack IDs and their exact material-mode mapping are now enforced by `web/scripts/check-icons.mjs`; the checker also validates duplicate semantic keys and standalone vector glyph coverage.
- Removed an unreachable legacy `pastel` renderer branch; the Glassy Pastel pack uses the dedicated glass treatment with its own pale blue/lavender palette.
- The duplicate-key checker regex was corrected so it actually recognizes unquoted object keys instead of silently skipping them.
- Branch comparison at this checkpoint: 26 commits ahead of `main`, 0 behind. No merge or deployment performed.
- Validation status: source-level checks are strengthened, but a CI run for the latest commit has not yet been observed. Do not mark the work PASS until the project checks/build complete.
- Remaining production-grade asset work: independent transparent 1024×1024 PNG masters and per-size raster QA have not been generated or verified. The current output is original vector artwork rendered at runtime, not a completed PNG asset library.


## Follow-up checkpoint — 2026-12-30 (continued)

- Audited the live semantic maps directly: 66 Material Symbols aliases, all 66 have AI artwork mappings, and all 66 mapped glyph names resolve to defined vector shapes. The artwork catalog currently contains 77 standalone vector glyphs (11 additional reusable shapes beyond the mapped set).
- Refined the flagship `ai-iridescent-titanium` face and sidewall gradients: graphite titanium → cyan → electric blue → violet → restrained magenta. Removed the gold/yellow stop from this pack to avoid a rainbow-fill appearance. The separate Holographic pack retains its more spectral treatment.
- All ten pack IDs still map one-to-one to ten distinct material renderer modes.
- CI limitation: the repository CI workflow runs on `main`, PRs, releases, or manual dispatch; feature-branch pushes alone do not start it. No workflow-dispatch action is available in this session, and no PR was opened (per project instruction). Therefore build/typecheck/unit test status remains unverified here.
- No account preference, production runtime, `main`, merge, PR, or deployment was changed.


## Material-rendering refinement — 2026-12-30

- Added clipped, angle-dependent surface reflections to the Iridescent Titanium face: a restrained titanium/cyan/blue/violet sheen and a narrow metallic reflection ribbon, constrained to the icon silhouette.
- Added separate restrained studio highlight accents for chrome, ceramic and soft-clay finishes.
- Extended the icon checker to require the dedicated renderer branches for all ten material modes and the titanium-specific clipped surface treatment.
- This is a source-level implementation update only; it does not certify a visual raster QA pass or production PNG export.
