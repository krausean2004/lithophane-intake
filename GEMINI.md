# Krause Kreations — Custom Photo Keepsakes Intake

Zero-login, mobile-first single-page 3D configurator & Spark-safe Firestore photo intake app.

## Architecture ("The Karpathy Way")
- `src/config/` — `brandConfig.js`, `studioDisplayConfig.js` (`schemaVersion: "1.0"` Beer-Lambert/hardware defaults, sync `localStorage` cache, `hydrateStudioDisplayConfig(db, onUpdate, { force })`), `productCatalog.js`, `firebaseConfig.js` (exports `firebaseConfig`, `db`, `isFirebaseConfigured()`)
- `src/state/` — Single-source-of-truth store (`intakeStore.js`) with URL deep-links (`?style=lamp|lamp-2|frame`, `?name=...`, `?seller=1`, `?local=1`) and `isRevision` tracking across **Edit Order**
- `src/engines/` — Pure wrap math & clarity guard (`cropPhysics.js`), sample loaders (`samplePhotos.js`), dynamic Beer-Lambert 4000K LUT compositor (`litTextureEngine.js`), Three.js 3D stage (`stage3D.js` with `applyStudioDisplayConfig`), full-color 2D cropper (`cropper2D.js`), Spark-safe chunk prep (`photoUploadPrep.js`: `preparePhotoForStaging`, `splitIntoChunks`, `reassembleChunks`)
- `src/services/` — Thin Firestore Lite wrapper (`firebaseClient.js`) & `submissionService.js` (`firebaseStagingAdapter` auto-active when configured; `localPreviewAdapter` fallback)
- `src/ui/` — `headerBar.js`, `stepStyle.js`, `stepPhoto.js`, `customLampDial.js`, `stepFinal.js`, `sellerQuickLinks.js` (staging pill + live calibration status & 1-tap refresh)
- `src/styles.css` & thin `src/main.js`

## Non-Negotiable UX & Preservation Rules
- **Workspace boundary**: Never open or modify `Lithophane_Suite - Nov_2026`.
- **Zero-login**: No Google Sign-In, Firebase Auth, or account walls; photos stay local until explicit submit.
- **Plain-English copy**: Warm, friendly language only (never mention DPI, STL, mesh, Beer-Lambert, or engineering terms).
- **Stationary 3D + Scrolling Options**: `html, body { height: 100dvh; overflow: hidden; }`. Desktop `>= 900px`: 55% fixed left 3D stage / 45% scrolling right options. Mobile: `38dvh` fixed top 3D stage / scrolling bottom stack.
- **Locked 4000K Lighting ONLY**: No color temp pickers, Front/Back buttons, Auto-Spin, Light On/Off toggles, or fit sliders.
- **Zero Mouse-Wheel Zoom on 2D Cropper**: Scrolling over the cropper must scroll the options pane.
- **Touch targets**: `min-height: 48px` on primary interactive controls; warm gallery palette (`#FAF8F5`, `#FFFFFF`, `#E7E2DA`, `#1F2421`, `#D97706`, `#2F7D57`, `#D94F4F`).

## Geometry, Wrap Math & Mandatory 2-Photo Flow
- **Cylinder Lamps (`90×140 mm`)**: Unlocked aspect, **8 handles** (4 corners + 4 amber mid-edge pills). Zero-stretch wrap:
  `wrapDeg = ((cropW_px / cropH_px) * printableHeightMm / (Math.PI * diameterMm)) * 360` (`printableHeightMm = 140 - 2.5 - 5.03 = 132.47 mm` default).
  `lamp-1`: `60°–360°` (`[360 - maxDeadSpaceDeg, 360 - minDeadSpaceDeg]`). `lamp-2`: `50°–155°` per slot with `8°` minimum glowing divider gap.
- **Framed Light Plaque (`108×144 mm` portrait / `144×108 mm` landscape)**: Auto-detected orientation with manual override; strictly locked `3:4` / `4:3`, **4 corner handles only**.
- **Linear `lamp-2` Stages**: `'A'` (0/2) → `'B'` (framing Photo 1) → `'C'` (Photo 2 required prompt + 1-photo escape hatch) → `'D'` (both uploaded; unlocks Front / Opposite / Custom 360° dial).
- **Live Cropped Clarity Guard**: `>= 180` px/in sage (`great`), `120–179` px/in amber (`good`), `< 120` px/in soft coral (`low`) + `Reset Crop`.

## Phase 2 Live Hosting & Spark-Safe Firestore Staging (`schemaVersion: "1.0"`)
- **Dedicated secondary hosting site**: `lithophane-suite` → target `intake` → site `krause-kreations` (**`https://krause-kreations.web.app`**). NEVER deploy over `lithophane-suite.web.app`. Deploy with `firebase deploy --only hosting:intake` (`firebase.json` omits `firestore` rules and sets immutable cache headers on `/assets/**`).
- **Write-only dropbox**: `photo_chunks/{slotIndex}_{chunkIndex}` (`{ slotIndex, chunkIndex, data }`, `500,000`-char chunks of full uncropped `<= 2400px` JPEG 0.90) are written **before** parent `intake_submissions/{submissionId}` using a client-generated unique doc ID. **Edit Order** resubmits a new doc with `isRevision: true` and the same `orderRef`.
- **Parent payload**: `{ schemaVersion: "1.0", status: "new", orderRef: "KK-XXXX", isRevision, createdAt, brand: "Krause Kreations", productId, orientation, orientationAutoDetected, warmthTone: "4000K", cyl2Mode, notes, customer: { firstName, contactChannel, contactValue }, photoSpecs[] }`.
- **`photoSpecs[]`**: `{ slotIndex, slotLabel, filename, naturalWidth, naturalHeight, preparedWidth, preparedHeight, crop: { x, y, w, h }, wrapDeg, angleDeg, clarityLevel, thumbnailDataUrl, chunkCount }` (`thumbnailDataUrl` cropped via `slot.crop`, `<= 360px` JPEG 0.75).
- **Local receipts**: Compact summary (omitting raw base64 thumbnails) saved to `localStorage["krause_kreations_submissions_v1"]`.
- **Security rules**: Strict write-only snippet lives in `firestore.intake.rules` (`andreaskrause1985@gmail.com` owner-only read/update/delete; public read on `studio_display_config/{docId}`) — merge safely with Lithophane Suite's rules; never overwrite standalone.

## Live Optical & Hardware Calibration Sync (`studio_display_config/active`)
- **Contract (`schemaVersion: "1.0"`)**: `{ schemaVersion, publishedAt, optics, cylinder, flatFrame }`. All numeric ranges, `#RRGGBB` hex colors, `rearWallMode` (`"solid" | "diffused"`), and 256-entry `optics.toneCurveLut` (`0..255` or `0..1`) are validated before merge, falling back cleanly per-field to local defaults.
- **Zero-pop cache & hydrator**: `studioDisplayConfig.js` loads `localStorage["kk_studio_display_config_v1"]` synchronously at startup (`source: "cache"`), then silently calls `hydrateStudioDisplayConfig(db, onUpdate, { force })` (`source: "live" | "cache" | "default"`). Legacy `lighting`/`dimensions` views remain synced.
- **Beer-Lambert LUT (`litTextureEngine.js`)**: `rebuildOpticalLut(config)` matches Lithophane Suite Pane 02 1:1 — Rec.601 luma → `brightnessOffset` → 256-entry `toneCurveLut` → raw unnormalized `T = exp(-absorptionCoeff * t)` (`k = 1.62` Jade White default, `48.8:1` contrast) → 4000K `#FFF1D8` LED radiance (`3.25`), warm-scatter (`0.42`), front-surface fill (`0.01`) → Stephen Hill ACESFilmic (`1.04`) → sRGB `LUT_R/G/B`. Honors `cylinder.rearWallMode` (`"solid"` `>= 3.8 mm` vs `"diffused"` `2.4 mm`), adapts `"Photo 2 · Add Yours"` contrast, and adds recessed inner-bezel contact shadow on flat plaques.
- **Live 3D sync & dark lightbox (`stage3D.js`)**: Lithophane surfaces render unlit (`MeshBasicMaterial`, `toneMapped: false`) to eliminate diffuse+emissive double-lighting and double ACES tone-mapping. Framed Light Plaque uses the dark matte `#22252B` self-standing `30 mm` closed lightbox (`130×166×30 mm` portrait / `166×130×30 mm` landscape, `13 mm` bezel, `2 mm` overlap, `R=2 mm` corners, `1 mm` outer chamfer, `0.5 mm` inner lip bevel, `6.5 mm` `#1A1C21` back panel, zero feet) under `RoomEnvironment` IBL (`0.42`) + Pane 02 lights. `applyStudioDisplayConfig(config)` updates live without resetting camera orbit or photos.
- **Seller bar (`?seller=1` only)**: Displays `Calibration: Live Synced · <date/time>` (or `Cached` / `Local Defaults`), thickness range + rear-wall readout, and a 1-tap **Refresh Calibration** button (`force: true`).
