import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clamp } from './cropPhysics.js';

const DEG2RAD = Math.PI / 180;

export const FLAT_FRAME_MODEL_URLS = Object.freeze({
  portrait: '/models/flat-frame-portrait.gltf',
  landscape: '/models/flat-frame-landscape.gltf',
});

export const FLAT_FRAME_DESIGN_DIMS_MM = Object.freeze({
  portrait: Object.freeze({
    plateWidthMm: 108,
    plateHeightMm: 144,
    apertureWidthMm: 104,
    apertureHeightMm: 140,
    outerWidthMm: 130,
    outerHeightMm: 166,
    depthMm: 30,
  }),
  landscape: Object.freeze({
    plateWidthMm: 144,
    plateHeightMm: 108,
    apertureWidthMm: 140,
    apertureHeightMm: 104,
    outerWidthMm: 166,
    outerHeightMm: 130,
    depthMm: 30,
  }),
});

export const DEFAULT_EASEL_TILT_DEG = 17.0;

/**
 * Normalize an orientation string strictly to `'portrait'` or `'landscape'`.
 *
 * @param {string} orientation
 * @returns {'portrait' | 'landscape'}
 */
export function normalizeFlatOrientation(orientation) {
  return orientation === 'landscape' ? 'landscape' : 'portrait';
}

/**
 * Classify a GLTF node/mesh name inside the CAD frame assembly into its shading role:
 * `'rearPanel'`, `'foot'`, or `'frame'`.
 *
 * @param {string} name
 * @returns {'frame' | 'rearPanel' | 'foot'}
 */
export function classifyFramePartRole(name) {
  const lower = String(name || '').trim().toLowerCase();
  if (!lower) return 'frame';
  if (lower.includes('back_panel') || lower.includes('backpanel') || lower.includes('rear')) {
    return 'rearPanel';
  }
  if (
    lower.includes('foot') ||
    lower.includes('stand') ||
    lower.includes('kickstand') ||
    /^part[\s_-]*7\b/.test(lower)
  ) {
    return 'foot';
  }
  return 'frame';
}

/**
 * Auto-detect CAD export units (meters, centimeters, or millimeters) by comparing the
 * housing's raw planar extent against the expected physical frame dimensions derived from
 * the `108 x 144 mm` Portrait / `144 x 108 mm` Landscape lithophane dimensions.
 *
 * @param {number} rawSizeX
 * @param {number} rawSizeY
 * @param {number} expectedOuterWidthMm
 * @param {number} expectedOuterHeightMm
 * @returns {number} Multiplier converting raw GLTF units into millimeters (`1000`, `10`, or `1`)
 */
export function detectFlatFrameUnitScaleToMm(
  rawSizeX,
  rawSizeY,
  expectedOuterWidthMm = 130,
  expectedOuterHeightMm = 166
) {
  const rawMajor = Math.max(Math.abs(Number(rawSizeX) || 0), Math.abs(Number(rawSizeY) || 0));
  const expectedMajorMm = Math.max(
    1,
    Math.abs(Number(expectedOuterWidthMm) || 130),
    Math.abs(Number(expectedOuterHeightMm) || 166)
  );
  if (!Number.isFinite(rawMajor) || rawMajor <= 0) return 1000;

  // Pick the metric unit scale (m = 1000, cm = 10, mm = 1) whose scaled major extent is closest
  const candidates = [1000, 10, 1];
  let bestScale = 1;
  let bestLogErr = Infinity;
  for (const scale of candidates) {
    const err = Math.abs(Math.log((rawMajor * scale) / expectedMajorMm));
    if (err < bestLogErr) {
      bestLogErr = err;
      bestScale = scale;
    }
  }
  return bestScale;
}

/**
 * Determine whether the CAD housing needs a ±90° Z rotation to match the requested
 * orientation. Onshape exports `flat_frame_landscape.gltf` in the portrait XY frame with
 * the foot pre-oriented toward `+X`, so rotating `-90°` around Z maps `+X -> -Y` (bottom).
 *
 * @param {number} frameRawSizeX
 * @param {number} frameRawSizeY
 * @param {'portrait' | 'landscape'} orientation
 * @param {number | null} [footCenterX]
 * @returns {number} Z rotation in radians (`0`, `-Math.PI / 2`, or `+Math.PI / 2`)
 */
export function detectFlatFrameOrientationRotationZ(
  frameRawSizeX,
  frameRawSizeY,
  orientation,
  footCenterX = null
) {
  const isLandscape = normalizeFlatOrientation(orientation) === 'landscape';
  if (isLandscape && frameRawSizeX < frameRawSizeY * 0.95) {
    // If foot extends toward -X instead of +X, rotate +90°; default +X -> -90° puts foot at bottom (-Y)
    if (Number.isFinite(footCenterX) && footCenterX < -0.001) {
      return Math.PI / 2;
    }
    return -Math.PI / 2;
  }
  if (!isLandscape && frameRawSizeX > frameRawSizeY * 1.05) {
    return Math.PI / 2;
  }
  return 0;
}

/**
 * Compute the exact backward easel tilt (degrees, positive = leans back around `-X`) so
 * both the bottom-back edge of the frame housing and the bottom sole of the attached foot
 * rest flush on the `y = 0` ground plane simultaneously.
 *
 * Expects vertex coordinates already in millimeters after `rotZ` orientation alignment.
 *
 * @param {Array<[number, number]>} frameYZPairs  Array of `[yMm, zMm]` points for the Frame housing
 * @param {Array<[number, number]>} footYZPairs   Array of `[yMm, zMm]` points for the attached Foot
 * @returns {number} Exact resting tilt in degrees (`[0, 35]`)
 */
export function solveEaselTiltDeg(frameYZPairs, footYZPairs) {
  if (!frameYZPairs?.length || !footYZPairs?.length) {
    return DEFAULT_EASEL_TILT_DEG;
  }

  const evalMinY = (pairs, tiltRad) => {
    const c = Math.cos(tiltRad);
    const s = Math.sin(tiltRad);
    let minY = Infinity;
    for (let i = 0; i < pairs.length; i += 1) {
      // Rotating around X by `-tiltRad`: y' = y * cos(tiltRad) + z * sin(tiltRad)
      const yRot = pairs[i][0] * c + pairs[i][1] * s;
      if (yRot < minY) minY = yRot;
    }
    return minY;
  };

  const diffAt = (deg) => {
    const rad = deg * DEG2RAD;
    return evalMinY(footYZPairs, rad) - evalMinY(frameYZPairs, rad);
  };

  const d0 = diffAt(0);
  if (d0 <= 0.05) return 0; // Foot already sits at or below frame bottom upright

  let lo = 0;
  let hi = 35;
  if (diffAt(hi) > 0) return DEFAULT_EASEL_TILT_DEG;

  for (let iter = 0; iter < 24; iter += 1) {
    const mid = (lo + hi) * 0.5;
    if (diffAt(mid) > 0) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return clamp((lo + hi) * 0.5, 0, 35);
}

/**
 * Compute the safe Z coordinate (in millimeters, in pre-tilt CAD space) for the front
 * surface of the recessed backlit lithophane plane so it sits cleanly behind the inner
 * bezel lip (`Z = maxZ - 1.0 mm`) with zero z-fighting and zero light leak.
 *
 * @param {{ minZMm: number, maxZMm: number }} frameZBoundsMm
 * @param {number} [frontRecessDepthMm=1.0]
 * @returns {number}
 */
export function computeLithophaneSeatZMm(frameZBoundsMm, frontRecessDepthMm = 1.0) {
  const maxZ = Number.isFinite(frameZBoundsMm?.maxZMm) ? frameZBoundsMm.maxZMm : 23.5;
  const minZ = Number.isFinite(frameZBoundsMm?.minZMm) ? frameZBoundsMm.minZMm : -6.5;
  const depthMm = Math.max(4, maxZ - minZ);
  // Real CAD front lip inner wall is 1.0 mm behind maxZ (`Z = 22.5 mm`); seat 0.15 mm behind lip
  const recess = clamp(Math.max(1.15, (Number(frontRecessDepthMm) || 1.0) + 0.15), 0.6, depthMm * 0.35);
  return maxZ - recess;
}

/**
 * Inspect an object's ancestor chain to find its semantic CAD role (`frame`, `rearPanel`, `foot`).
 */
function resolveObjectRole(obj) {
  let cur = obj;
  while (cur) {
    const role = classifyFramePartRole(cur.name);
    if (role !== 'frame') return role;
    if (String(cur.name || '').trim().toLowerCase() === 'frame') return 'frame';
    cur = cur.parent;
  }
  return 'frame';
}

/**
 * Extract pre-computed geometry metrics (unit scale, Z rotation, exact easel tilt,
 * CAD frame bounds, and foot bounds) once per cached GLTF template.
 */
function analyzeLoadedTemplate(root, orientation) {
  const normOrientation = normalizeFlatOrientation(orientation);
  const design = FLAT_FRAME_DESIGN_DIMS_MM[normOrientation];

  root.updateMatrixWorld(true);

  const frameBoxRaw = new THREE.Box3();
  const footBoxRaw = new THREE.Box3();
  const allBoxRaw = new THREE.Box3();
  const tmpBox = new THREE.Box3();

  let meshCount = 0;
  root.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    meshCount += 1;
    // Mark cached geometries so stage rebuilds never dispose shared template buffers
    child.geometry.userData = {
      ...(child.geometry.userData || {}),
      sharedCachedGeometry: true,
    };
    const role = resolveObjectRole(child);
    child.userData = {
      ...(child.userData || {}),
      framePartRole: role,
    };

    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
    tmpBox.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld);
    allBoxRaw.union(tmpBox);
    if (role === 'frame') frameBoxRaw.union(tmpBox);
    if (role === 'foot') footBoxRaw.union(tmpBox);
  });

  if (meshCount === 0 || allBoxRaw.isEmpty()) {
    throw new Error(`Loaded flat frame GLTF (${normOrientation}) contained zero meshes.`);
  }

  const refBoxRaw = frameBoxRaw.isEmpty() ? allBoxRaw : frameBoxRaw;
  const refSizeRaw = refBoxRaw.getSize(new THREE.Vector3());
  const unitScaleToMm = detectFlatFrameUnitScaleToMm(
    refSizeRaw.x,
    refSizeRaw.y,
    design.outerWidthMm,
    design.outerHeightMm
  );

  const footCenterXRaw = footBoxRaw.isEmpty()
    ? null
    : (footBoxRaw.min.x + footBoxRaw.max.x) * 0.5;
  const rotZ = detectFlatFrameOrientationRotationZ(
    refSizeRaw.x,
    refSizeRaw.y,
    normOrientation,
    footCenterXRaw
  );

  // Sample vertices in aligned mm space (after rotZ) to solve exact easel tilt angle
  const cosZ = Math.cos(rotZ);
  const sinZ = Math.sin(rotZ);
  const frameYZ = [];
  const footYZ = [];
  const frameBoundsMm = {
    minX: Infinity,
    maxX: -Infinity,
    minY: Infinity,
    maxY: -Infinity,
    minZ: Infinity,
    maxZ: -Infinity,
  };
  const v = new THREE.Vector3();

  root.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    const role = child.userData?.framePartRole || 'frame';
    if (role !== 'frame' && role !== 'foot') return;
    const pos = child.geometry.attributes?.position;
    if (!pos) return;

    const targetArr = role === 'foot' ? footYZ : frameYZ;
    // Stride large meshes gently while keeping exact bounding extremes
    const stride = pos.count > 4000 ? 2 : 1;
    for (let i = 0; i < pos.count; i += stride) {
      v.fromBufferAttribute(pos, i).applyMatrix4(child.matrixWorld);
      const xMm = (v.x * cosZ - v.y * sinZ) * unitScaleToMm;
      const yMm = (v.x * sinZ + v.y * cosZ) * unitScaleToMm;
      const zMm = v.z * unitScaleToMm;
      targetArr.push([yMm, zMm]);
      if (role === 'frame') {
        if (xMm < frameBoundsMm.minX) frameBoundsMm.minX = xMm;
        if (xMm > frameBoundsMm.maxX) frameBoundsMm.maxX = xMm;
        if (yMm < frameBoundsMm.minY) frameBoundsMm.minY = yMm;
        if (yMm > frameBoundsMm.maxY) frameBoundsMm.maxY = yMm;
        if (zMm < frameBoundsMm.minZ) frameBoundsMm.minZ = zMm;
        if (zMm > frameBoundsMm.maxZ) frameBoundsMm.maxZ = zMm;
      }
    }
  });

  if (!Number.isFinite(frameBoundsMm.minX)) {
    frameBoundsMm.minX = -design.outerWidthMm / 2;
    frameBoundsMm.maxX = design.outerWidthMm / 2;
    frameBoundsMm.minY = -design.outerHeightMm / 2;
    frameBoundsMm.maxY = design.outerHeightMm / 2;
    frameBoundsMm.minZ = -6.5;
    frameBoundsMm.maxZ = 23.5;
  }

  const tiltDeg = solveEaselTiltDeg(frameYZ, footYZ);

  return {
    orientation: normOrientation,
    unitScaleToMm,
    rotZ,
    tiltDeg,
    frameCenterXMm: (frameBoundsMm.minX + frameBoundsMm.maxX) * 0.5,
    frameCenterYMm: (frameBoundsMm.minY + frameBoundsMm.maxY) * 0.5,
    frameWidthMm: frameBoundsMm.maxX - frameBoundsMm.minX,
    frameHeightMm: frameBoundsMm.maxY - frameBoundsMm.minY,
    frameDepthMm: frameBoundsMm.maxZ - frameBoundsMm.minZ,
    frameMinZMm: frameBoundsMm.minZ,
    frameMaxZMm: frameBoundsMm.maxZ,
    meshCount,
  };
}

// ---------------------------------------------------------------------------
// Module-level GLTF Template Cache (zero duplicate fetches across orientation swaps)
// ---------------------------------------------------------------------------
const sharedLoader = new GLTFLoader();
const templateCache = new Map(); // orientation -> { root, metrics }
const pendingLoads = new Map(); // orientation -> Promise<{ root, metrics } | null>

/**
 * Synchronously retrieve a cached frame-with-foot GLTF template if already loaded.
 *
 * @param {'portrait' | 'landscape'} orientation
 * @returns {{ root: THREE.Object3D, metrics: object } | null}
 */
export function getCachedFlatFrameTemplate(orientation) {
  return templateCache.get(normalizeFlatOrientation(orientation)) || null;
}

/**
 * Load (or return cached) frame-with-foot GLTF template for the requested orientation.
 * Resolves to `null` (never throws) if loading fails so callers can safely retain the
 * procedural fallback housing.
 *
 * @param {'portrait' | 'landscape'} orientation
 * @returns {Promise<{ root: THREE.Object3D, metrics: object } | null>}
 */
export function loadFlatFrameModel(orientation) {
  const key = normalizeFlatOrientation(orientation);
  if (templateCache.has(key)) {
    return Promise.resolve(templateCache.get(key));
  }
  if (pendingLoads.has(key)) {
    return pendingLoads.get(key);
  }

  const url = FLAT_FRAME_MODEL_URLS[key];
  const promise = new Promise((resolve) => {
    sharedLoader.load(
      url,
      (gltf) => {
        try {
          const root = gltf.scene;
          // Dispose unused source GLTF materials right away — calibrated stage materials replace them
          const discardedMats = new Set();
          root.traverse((child) => {
            if (child.isMesh && child.material) {
              const mats = Array.isArray(child.material) ? child.material : [child.material];
              mats.forEach((m) => {
                if (m) discardedMats.add(m);
              });
              child.material = null;
            }
          });
          discardedMats.forEach((m) => {
            if (typeof m.dispose === 'function') m.dispose();
          });

          const metrics = analyzeLoadedTemplate(root, key);
          const entry = { root, metrics };
          templateCache.set(key, entry);
          pendingLoads.delete(key);
          resolve(entry);
        } catch (err) {
          console.warn(`[flatFrameModelLoader] Failed to prepare ${url}:`, err);
          pendingLoads.delete(key);
          resolve(null);
        }
      },
      undefined,
      (err) => {
        console.warn(`[flatFrameModelLoader] Failed to load ${url}:`, err);
        pendingLoads.delete(key);
        resolve(null);
      }
    );
  });

  pendingLoads.set(key, promise);
  return promise;
}

/**
 * Build a grounded `frame-1` assembly from a cached GLTF template:
 * - Uniformly normalizes units (m/cm/mm) to `stage3D` world units (`mm * mmToUnit`).
 * - Applies calibrated matte charcoal/slate materials (`frameOuterMat` for Frame & Foot,
 *   `rearPanelMat` for Back_panel) with shadows enabled.
 * - Seats the backlit lithophane plate cleanly inside the front window recess with an
 *   opaque rear light-baffle behind it (zero z-fighting, zero rear light leak, full
 *   visibility of the optional `15 mm` Glowing Caption Strip).
 * - Tilts to the solved physical easel angle (`17.0°`) and grounds the lowest point of
 *   the attached foot & frame bottom-back edge cleanly at local `y = 0`.
 *
 * @param {{
 *   orientation: 'portrait' | 'landscape',
 *   template: { root: THREE.Object3D, metrics: object },
 *   liveCfg: object,
 *   materials: {
 *     frameOuterMat: THREE.Material,
 *     rearPanelMat: THREE.Material,
 *     plaqueFaceMat: THREE.Material,
 *     lightBaffleMat?: THREE.Material,
 *     footShadowMat?: THREE.Material,
 *   },
 *   mmToUnit?: number,
 * }} params
 * @returns {{
 *   group: THREE.Group,
 *   metrics: {
 *     width: number,
 *     height: number,
 *     depth: number,
 *     minY: number,
 *     maxY: number,
 *     minZ: number,
 *     maxZ: number,
 *     tiltDeg: number,
 *     unitScaleToMm: number,
 *     plateCenterLocal: { x: number, y: number, z: number },
 *     footBoundsLocal: { minX: number, maxX: number, minZ: number, maxZ: number } | null,
 *   },
 * }}
 */
export function buildGroundedFlatFrameAssembly({
  orientation,
  template,
  liveCfg,
  materials,
  mmToUnit = 0.01,
}) {
  const normOrientation = normalizeFlatOrientation(orientation);
  const { root, metrics: tmpl } = template;

  const frm = liveCfg.flatFrame;
  const pDim = liveCfg.dimensions.plaque;
  const face = normOrientation === 'landscape' ? pDim.landscape : pDim.portrait;

  const plateW = face.widthMm * mmToUnit;
  const plateH = face.heightMm * mmToUnit;
  const overlap = clamp(frm.plateOverlapMm * mmToUnit, 0, Math.min(plateW, plateH) * 0.12);
  const apW = Math.max(0.2, plateW - overlap * 2); // Portrait: 1.04, Landscape: 1.40
  const apH = Math.max(0.2, plateH - overlap * 2); // Portrait: 1.40, Landscape: 1.04
  const bezelW = Math.max(0.03, frm.bezelWidthMm * mmToUnit);
  const targetOuterW = apW + bezelW * 2;
  const targetOuterH = apH + bezelW * 2;

  const cadOuterWUnit = Math.max(0.1, tmpl.frameWidthMm * mmToUnit);
  const cadOuterHUnit = Math.max(0.1, tmpl.frameHeightMm * mmToUnit);
  // Keep uniform aspect-preserving scale matched to the real CAD dimensions (1.0 at default 108x144 / 144x108)
  const scaleFactor = ((targetOuterW / cadOuterWUnit) + (targetOuterH / cadOuterHUnit)) * 0.5;
  const modelScale = tmpl.unitScaleToMm * mmToUnit * scaleFactor;

  const assembly = new THREE.Group();
  assembly.name = `flat-frame-gltf-${normOrientation}`;

  const tiltPivot = new THREE.Group();
  tiltPivot.name = 'flat-frame-tilt-pivot';
  assembly.add(tiltPivot);

  const modelRotPivot = new THREE.Group();
  modelRotPivot.name = 'flat-frame-cad-pivot';
  modelRotPivot.rotation.z = tmpl.rotZ;
  modelRotPivot.scale.setScalar(modelScale);
  tiltPivot.add(modelRotPivot);

  const clonedModel = root.clone(true);
  clonedModel.traverse((child) => {
    if (!child.isMesh) return;
    const role = child.userData?.framePartRole || resolveObjectRole(child);
    child.material = role === 'rearPanel' ? materials.rearPanelMat : materials.frameOuterMat;
    child.castShadow = true;
    child.receiveShadow = true;
  });
  modelRotPivot.add(clonedModel);

  // Align the CAD frame center strictly to (0, 0) in pre-tilt XY before adding the lithophane
  modelRotPivot.position.set(
    -tmpl.frameCenterXMm * mmToUnit * scaleFactor,
    -tmpl.frameCenterYMm * mmToUnit * scaleFactor,
    0
  );

  // Seat backlit lithophane plate cleanly behind the front bezel inner lip (zero z-fighting, zero light leak)
  const seatZMm = computeLithophaneSeatZMm(
    { minZMm: tmpl.frameMinZMm, maxZMm: tmpl.frameMaxZMm },
    frm.frontRecessDepthMm
  );
  const plateZ = seatZMm * mmToUnit * scaleFactor;

  const faceMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(apW + 0.006, apH + 0.006),
    materials.plaqueFaceMat
  );
  faceMesh.name = 'flat-frame-lithophane-face';
  faceMesh.position.set(0, 0, plateZ);
  tiltPivot.add(faceMesh);

  // Opaque dark interior baffle tucked right behind the lithophane prevents any stray rear light leak
  const baffleMat = materials.lightBaffleMat || materials.rearPanelMat;
  const baffleMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(apW + 0.028, apH + 0.028),
    baffleMat
  );
  baffleMesh.name = 'flat-frame-light-baffle';
  baffleMesh.position.set(0, 0, plateZ - 0.0025);
  baffleMesh.rotation.y = Math.PI; // faces -Z toward back panel cavity
  tiltPivot.add(baffleMesh);

  // Apply solved physical easel tilt so the bottom of the foot & frame bottom-back edge sit coplanar
  tiltPivot.rotation.x = -tmpl.tiltDeg * DEG2RAD;
  assembly.updateMatrixWorld(true);

  const tiltedBox = new THREE.Box3().setFromObject(tiltPivot);
  const centerX = (tiltedBox.min.x + tiltedBox.max.x) * 0.5;
  const centerZ = (tiltedBox.min.z + tiltedBox.max.z) * 0.5;
  // Ground bottom of foot & frame cleanly at local y = 0, center X = 0, and balance Z for smooth orbit
  tiltPivot.position.set(-centerX, -tiltedBox.min.y, -centerZ * 0.55);
  assembly.updateMatrixWorld(true);

  const groundedBox = new THREE.Box3().setFromObject(tiltPivot);
  const groundedSize = groundedBox.getSize(new THREE.Vector3());

  // Measure the grounded foot footprint in assembly space for subtle grounded foot contact shadow
  const footBox = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  clonedModel.traverse((child) => {
    if (!child.isMesh || !child.geometry) return;
    if ((child.userData?.framePartRole || resolveObjectRole(child)) !== 'foot') return;
    if (!child.geometry.boundingBox) child.geometry.computeBoundingBox();
    tmpBox.copy(child.geometry.boundingBox).applyMatrix4(child.matrixWorld);
    footBox.union(tmpBox);
  });

  const footBoundsLocal = footBox.isEmpty()
    ? null
    : {
        minX: footBox.min.x,
        maxX: footBox.max.x,
        minZ: footBox.min.z,
        maxZ: footBox.max.z,
      };

  // Subtle local contact shadow directly beneath the foot sole so the foot looks visibly anchored
  if (materials.footShadowMat && footBoundsLocal) {
    const footW = Math.max(0.18, footBoundsLocal.maxX - footBoundsLocal.minX);
    const footD = Math.max(0.28, footBoundsLocal.maxZ - footBoundsLocal.minZ);
    const footShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(footW * 2.3, footD * 1.16),
      materials.footShadowMat
    );
    footShadow.name = 'flat-frame-foot-shadow';
    footShadow.rotation.x = -Math.PI / 2;
    footShadow.position.set(
      (footBoundsLocal.minX + footBoundsLocal.maxX) * 0.5,
      -0.0008,
      (footBoundsLocal.minZ + footBoundsLocal.maxZ) * 0.5
    );
    assembly.add(footShadow);
  }

  const plateCenterWorld = new THREE.Vector3(0, 0, plateZ);
  tiltPivot.localToWorld(plateCenterWorld);

  return {
    group: assembly,
    metrics: {
      width: groundedSize.x,
      height: groundedSize.y,
      depth: groundedSize.z,
      minY: groundedBox.min.y,
      maxY: groundedBox.max.y,
      minZ: groundedBox.min.z,
      maxZ: groundedBox.max.z,
      tiltDeg: tmpl.tiltDeg,
      unitScaleToMm: tmpl.unitScaleToMm,
      plateCenterLocal: {
        x: plateCenterWorld.x,
        y: plateCenterWorld.y,
        z: plateCenterWorld.z,
      },
      footBoundsLocal,
    },
  };
}
