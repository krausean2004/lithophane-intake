import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  getStudioDisplayConfig,
  hexToInt,
  resolveStudioDisplayConfig,
} from '../config/studioDisplayConfig.js';
import { clamp, normalizeAngleDeg } from './cropPhysics.js';
import { createLitTextureEngine, rebuildOpticalLut } from './litTextureEngine.js';

const DEG2RAD = Math.PI / 180;
const MM_TO_UNIT = 0.01; // 100 mm = 1.0 world unit

function rgbToHexInt(rgb) {
  const r = clamp(Math.round(rgb[0] || 0), 0, 255);
  const g = clamp(Math.round(rgb[1] || 0), 0, 255);
  const b = clamp(Math.round(rgb[2] || 0), 0, 255);
  return (r << 16) | (g << 8) | b;
}

function createRadialGlowTexture(innerRgba, midRgba, outerRgba, size = 256) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const r = size / 2;
    const g = ctx.createRadialGradient(r, r, r * 0.06, r, r, r);
    g.addColorStop(0, innerRgba);
    g.addColorStop(0.46, midRgba);
    g.addColorStop(1, outerRgba);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Deterministic 64x64 procedural matte-FDM micro-grain bump texture for dark housings & bases. */
function createMatteGrainBumpTexture() {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(size, size);
    const data = img.data;
    let seed = 1337;
    for (let y = 0; y < size; y += 1) {
      // Subtle horizontal FDM micro-layer cadence blended with fine isotropic matte speckle
      const layerWave = Math.sin((y / size) * Math.PI * 16) * 7;
      for (let x = 0; x < size; x += 1) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        const noise = ((seed >>> 24) / 255 - 0.5) * 34;
        const v = clamp(Math.round(128 + layerWave + noise), 96, 160);
        const idx = (y * size + x) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.needsUpdate = true;
  return tex;
}

function createRoundedRectShape(w, h, r) {
  const hw = w / 2;
  const hh = h / 2;
  const cr = clamp(r, 0, Math.min(hw, hh) * 0.92);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + cr, -hh);
  shape.lineTo(hw - cr, -hh);
  if (cr > 0) shape.absarc(hw - cr, -hh + cr, cr, -Math.PI / 2, 0, false);
  shape.lineTo(hw, hh - cr);
  if (cr > 0) shape.absarc(hw - cr, hh - cr, cr, 0, Math.PI / 2, false);
  shape.lineTo(-hw + cr, hh);
  if (cr > 0) shape.absarc(-hw + cr, hh - cr, cr, Math.PI / 2, Math.PI, false);
  shape.lineTo(-hw, -hh + cr);
  if (cr > 0) shape.absarc(-hw + cr, -hh + cr, cr, Math.PI, Math.PI * 1.5, false);
  return shape;
}

function addSquareHole(shape, w, h) {
  const hw = w / 2;
  const hh = h / 2;
  const hole = new THREE.Path();
  hole.moveTo(-hw, -hh);
  hole.lineTo(-hw, hh);
  hole.lineTo(hw, hh);
  hole.lineTo(hw, -hh);
  hole.closePath();
  shape.holes.push(hole);
}

/** Generate CCW perimeter points around a rounded rectangle for lofted 45° outer chamfers. */
function createRoundedRectPoints(w, h, r, cornerSegs = 6) {
  const hw = w / 2;
  const hh = h / 2;
  const cr = clamp(r, 0, Math.min(hw, hh) * 0.92);
  const corners = [
    { cx: hw - cr, cy: hh - cr, a0: 0, a1: Math.PI / 2 },
    { cx: -hw + cr, cy: hh - cr, a0: Math.PI / 2, a1: Math.PI },
    { cx: -hw + cr, cy: -hh + cr, a0: Math.PI, a1: Math.PI * 1.5 },
    { cx: hw - cr, cy: -hh + cr, a0: Math.PI * 1.5, a1: Math.PI * 2 },
  ];
  const pts = [];
  for (const c of corners) {
    for (let s = 0; s <= cornerSegs; s += 1) {
      const a = c.a0 + ((c.a1 - c.a0) * s) / cornerSegs;
      pts.push({ x: c.cx + Math.cos(a) * cr, y: c.cy + Math.sin(a) * cr });
    }
  }
  return pts;
}

/**
 * Build a smooth lofted strip between two matching CCW closed loops at `zBack` and `zFront`.
 * Uses outward-facing normals when `flipNormals === false`, or inward-facing faceted normals
 * when `flipNormals === true` (for crisp 90° square inner aperture bevels & recess walls).
 */
function createLoftedRingGeometry(ringBack, zBack, ringFront, zFront, { flipNormals = false, faceted = false } = {}) {
  const n = ringBack.length;
  const positions = [];
  const uvs = [];
  const indices = [];

  if (faceted) {
    let vBase = 0;
    for (let i = 0; i < n; i += 1) {
      const next = (i + 1) % n;
      const a = ringBack[i];
      const b = ringBack[next];
      const c = ringFront[next];
      const d = ringFront[i];

      positions.push(a.x, a.y, zBack, b.x, b.y, zBack, c.x, c.y, zFront, d.x, d.y, zFront);
      uvs.push(0, 0, 1, 0, 1, 1, 0, 1);

      if (flipNormals) {
        indices.push(vBase, vBase + 2, vBase + 1, vBase, vBase + 3, vBase + 2);
      } else {
        indices.push(vBase, vBase + 1, vBase + 2, vBase, vBase + 2, vBase + 3);
      }
      vBase += 4;
    }
  } else {
    for (let i = 0; i <= n; i += 1) {
      const idx = i % n;
      const u = i / n;
      positions.push(ringBack[idx].x, ringBack[idx].y, zBack);
      uvs.push(u * 4, 0);
      positions.push(ringFront[idx].x, ringFront[idx].y, zFront);
      uvs.push(u * 4, 1);
    }
    for (let i = 0; i < n; i += 1) {
      const a = i * 2;
      const d = a + 1;
      const b = a + 2;
      const c = a + 3;
      if (flipNormals) {
        indices.push(a, c, b, a, d, c);
      } else {
        indices.push(a, b, c, a, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Dispose ONLY mesh geometries inside `group` (shared materials remain alive across rebuilds). */
function disposeGroupGeometries(group) {
  const seen = new Set();
  group.traverse((child) => {
    if (child.geometry && !seen.has(child.geometry)) {
      seen.add(child.geometry);
      child.geometry.dispose();
    }
  });
  group.clear();
}

function disposeObjectGroup(group) {
  const seenGeo = new Set();
  const seenMat = new Set();
  group.traverse((child) => {
    if (child.geometry && !seenGeo.has(child.geometry)) {
      seenGeo.add(child.geometry);
      child.geometry.dispose();
    }
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m) => {
        if (m && !seenMat.has(m)) {
          seenMat.add(m);
          m.dispose();
        }
      });
    }
  });
  group.clear();
}

function normalizeStageConfig(config) {
  if (!config) return getStudioDisplayConfig();
  if (config.optics && config.cylinder && config.flatFrame && config.lighting && config.dimensions) {
    return config;
  }
  return resolveStudioDisplayConfig(config);
}

function getCylinderDimKey(cfg) {
  const c = cfg.cylinder;
  return [
    c.diameterMm,
    c.heightMm,
    c.wallThicknessMm,
    c.topRimHeightMm,
    c.bottomSkirtMm,
    c.baseDiameterMm,
    c.baseHeightMm,
    c.baseBevelMm,
  ].join('|');
}

function getPlaqueDimKey(cfg, orientation) {
  const f = cfg.flatFrame;
  const p = cfg.dimensions.plaque;
  const face = orientation === 'landscape' ? p.landscape : p.portrait;
  return [
    orientation,
    face.widthMm,
    face.heightMm,
    f.bezelWidthMm,
    f.plateOverlapMm,
    f.depthMm,
    f.frontRecessDepthMm,
    f.rearPanelDepthMm,
    f.outerCornerRadiusMm,
    f.frontOuterChamferMm,
    f.innerLipBevelMm,
  ].join('|');
}

/**
 * Clean 2D fallback renderer activated automatically if WebGL is unavailable on a device.
 */
function createFallback2DStage(hostEl, texEngine, onFirstOrbit) {
  const canvas = document.createElement('canvas');
  canvas.className = 'stage-canvas stage-canvas-fallback';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  hostEl.innerHTML = '';
  hostEl.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  let viewAngleDeg = 0;
  let dragging = false;
  let lastX = 0;
  let draggedPx = 0;
  let lastState = null;
  let activeStageConfig = getStudioDisplayConfig();

  function resize() {
    const rect = hostEl.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    draw();
  }

  function draw() {
    if (!ctx || !lastState) return;
    const W = canvas.width;
    const H = canvas.height;
    ctx.clearRect(0, 0, W, H);

    // Subtle tabletop spill
    const spill = ctx.createRadialGradient(W * 0.5, H * 0.78, W * 0.03, W * 0.5, H * 0.78, W * 0.36);
    spill.addColorStop(0, 'rgba(255, 226, 184, 0.28)');
    spill.addColorStop(1, 'rgba(255, 226, 184, 0)');
    ctx.fillStyle = spill;
    ctx.fillRect(0, 0, W, H);

    if (lastState.productId === 'frame-1') {
      const f = activeStageConfig.flatFrame;
      const pDim = activeStageConfig.dimensions.plaque;
      const isLand = lastState.orientation === 'landscape';
      const face = isLand ? pDim.landscape : pDim.portrait;
      const apWmm = Math.max(20, face.widthMm - f.plateOverlapMm * 2);
      const apHmm = Math.max(20, face.heightMm - f.plateOverlapMm * 2);
      const outerWmm = apWmm + f.bezelWidthMm * 2;
      const outerHmm = apHmm + f.bezelWidthMm * 2;
      const outerAspect = outerWmm / outerHmm;

      const maxH = H * 0.72;
      const maxW = W * 0.74;
      let ow = maxH * outerAspect;
      let oh = maxH;
      if (ow > maxW) {
        ow = maxW;
        oh = ow / outerAspect;
      }
      const scale = ow / outerWmm;
      const pad = f.bezelWidthMm * scale;
      const ox = (W - ow) / 2;
      const oy = (H - oh) / 2 - H * 0.01;
      const fx = ox + pad;
      const fy = oy + pad;
      const fw = ow - pad * 2;
      const fh = oh - pad * 2;

      // Ground contact shadow beneath flat self-standing lightbox base
      ctx.fillStyle = 'rgba(8, 10, 14, 0.38)';
      ctx.beginPath();
      ctx.ellipse(W / 2, oy + oh + 6, ow * 0.54, 10, 0, 0, Math.PI * 2);
      ctx.fill();

      // Dark matte self-standing lightbox housing (zero protruding feet)
      ctx.fillStyle = f.frameColorHex;
      ctx.beginPath();
      ctx.roundRect(ox, oy, ow, oh, Math.max(3, f.outerCornerRadiusMm * scale));
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Recessed square inner aperture lip + glowing lithophane plate
      ctx.drawImage(texEngine.plaqueCanvas, fx, fy, fw, fh);
      ctx.strokeStyle = 'rgba(10, 12, 16, 0.75)';
      ctx.lineWidth = 2;
      ctx.strokeRect(fx, fy, fw, fh);
    } else {
      const c = activeStageConfig.cylinder;
      const ch = H * 0.6;
      const cw = ch * (c.diameterMm / Math.max(1, c.heightMm));
      const cx = (W - cw) / 2;
      const cy = (H - ch) / 2 - H * 0.02;
      const baseScale = clamp(c.baseDiameterMm / Math.max(1, c.diameterMm), 0.9, 1.35);
      const baseW = cw * baseScale;
      const baseH = ch * clamp(c.baseHeightMm / Math.max(1, c.heightMm), 0.06, 0.28);

      // Matte base
      ctx.fillStyle = c.baseColorHex;
      ctx.beginPath();
      ctx.roundRect(cx + (cw - baseW) / 2, cy + ch - 4, baseW, baseH, 12);
      ctx.fill();

      // Slice visible 180° front arc centered at viewAngleDeg
      const src = texEngine.cylCanvas;
      const uCenter = (normalizeAngleDeg(viewAngleDeg) + 180) / 360;
      const sliceW = src.width * 0.5;
      const sx = uCenter * src.width - sliceW / 2;
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(cx, cy, cw, ch, 12);
      ctx.clip();
      for (const shift of [-src.width, 0, src.width]) {
        const dx = cx - (sx - shift) * (cw / sliceW);
        ctx.drawImage(src, 0, 0, src.width, src.height, dx, cy, src.width * (cw / sliceW), ch);
      }
      // Subtle cylindrical edge shading
      const shade = ctx.createLinearGradient(cx, 0, cx + cw, 0);
      shade.addColorStop(0, 'rgba(14, 12, 10, 0.34)');
      shade.addColorStop(0.16, 'rgba(14, 12, 10, 0)');
      shade.addColorStop(0.84, 'rgba(14, 12, 10, 0)');
      shade.addColorStop(1, 'rgba(14, 12, 10, 0.34)');
      ctx.fillStyle = shade;
      ctx.fillRect(cx, cy, cw, ch);
      ctx.restore();
    }
  }

  canvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    draggedPx = 0;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    lastX = e.clientX;
    draggedPx += Math.abs(dx);
    viewAngleDeg = normalizeAngleDeg(viewAngleDeg - dx * 0.5);
    if (draggedPx > 6 && typeof onFirstOrbit === 'function') onFirstOrbit();
    draw();
  });
  const endDrag = () => {
    dragging = false;
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  const ro = new ResizeObserver(resize);
  ro.observe(hostEl);
  resize();

  function applyStudioDisplayConfig(nextConfig, stateOverride) {
    activeStageConfig = normalizeStageConfig(nextConfig);
    rebuildOpticalLut(activeStageConfig);
    const targetState = stateOverride || lastState;
    if (targetState) {
      lastState = targetState;
      if (targetState.productId === 'frame-1') {
        texEngine.updatePlaqueTexture(targetState, activeStageConfig);
      } else {
        texEngine.updateCylinderTexture(targetState, activeStageConfig);
      }
      draw();
    }
  }

  return {
    isWebGL: false,
    updateFromState(state) {
      lastState = state;
      if (state.productId === 'frame-1') {
        texEngine.updatePlaqueTexture(state, activeStageConfig);
      } else {
        texEngine.updateCylinderTexture(state, activeStageConfig);
      }
      draw();
    },
    swingCameraTo(deg = 0) {
      viewAngleDeg = normalizeAngleDeg(deg);
      draw();
    },
    resetCameraForProduct() {
      viewAngleDeg = 0;
      draw();
    },
    applyStudioDisplayConfig,
    refreshDisplayConfig(state) {
      applyStudioDisplayConfig(getStudioDisplayConfig(), state);
    },
    dispose() {
      ro.disconnect();
    },
  };
}

/**
 * Interactive locked-4000K Three.js 3D keepsake stage aligned 1:1 with Lithophane Suite Pane 02:
 * - Lithophane faces render CPU-baked ACESFilmic Beer-Lambert 4000K textures on unlit
 *   `MeshBasicMaterial({ toneMapped: false })` — eliminating diffuse+emissive double-lighting
 *   and double tone-mapping so highlights never clip flat white.
 * - Framed Light Plaque (`frameGroup`): exact self-standing dark matte `#22252B` 30 mm closed
 *   lightbox housing (Portrait `130×166×30 mm` / `104×140 mm` aperture; Landscape `166×130×30 mm`
 *   / `140×104 mm` aperture), 2 mm rounded outer corners, 1 mm × 45° front outer chamfer,
 *   0.5 mm × 45° inner lip bevel, flush 6.5 mm `#1A1C21` rear back panel, ZERO protruding feet.
 * - Cylinder lamp (`cylGroup`): 90×140 mm, `rotation.y = Math.PI` (Front 0°, rear USB cord 180°),
 *   calibrated Beer-Lambert rear wall (`solid` vs `diffused`), chamfered matte puck base.
 * - Live `applyStudioDisplayConfig(config)` updates exposure, IBL, lights, materials, optical LUT,
 *   and (only when physical dimensions change) mesh geometries without resetting camera orbit.
 *
 * @param {HTMLElement} hostEl
 * @param {{ onFirstOrbit?: () => void }} [options]
 */
export function createStage3D(hostEl, options = {}) {
  const { onFirstOrbit } = options;
  let activeStageConfig = getStudioDisplayConfig();
  const texEngine = createLitTextureEngine();

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
  } catch {
    return createFallback2DStage(hostEl, texEngine, onFirstOrbit);
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = activeStageConfig.optics.toneMappingExposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.className = 'stage-canvas';
  hostEl.innerHTML = '';
  hostEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(activeStageConfig.camera.fovDeg, 1, 0.1, 40);

  // PMREM RoomEnvironment IBL matching Lithophane Suite Pane 02 (sigma = 0.04, intensity = 0.42)
  let envRT = null;
  try {
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    envRT = pmremGenerator.fromScene(roomEnv, 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = activeStageConfig.optics.envIntensity;
    roomEnv.dispose();
    pmremGenerator.dispose();
  } catch {
    // Graceful fallback if PMREM is unavailable
  }

  // Pane 02 studio lighting rig (positions scaled by MM_TO_UNIT = 0.01)
  const hemiLight = new THREE.HemisphereLight(
    hexToInt(activeStageConfig.optics.hemiSkyHex, 0xf8fafc),
    hexToInt(activeStageConfig.optics.hemiGroundHex, 0x181b22),
    activeStageConfig.optics.hemiLightIntensity
  );
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(
    hexToInt(activeStageConfig.optics.keyLightHex, 0xfff7ed),
    activeStageConfig.optics.keyLightIntensity
  );
  keyLight.position.set(1.35, 2.1, 1.75);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 8;
  keyLight.shadow.camera.left = -2.2;
  keyLight.shadow.camera.right = 2.2;
  keyLight.shadow.camera.top = 2.2;
  keyLight.shadow.camera.bottom = -2.2;
  keyLight.shadow.bias = -0.0005;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(
    hexToInt(activeStageConfig.optics.rimLightHex, 0x9bd8ff),
    activeStageConfig.optics.rimLightIntensity
  );
  rimLight.position.set(-1.5, 0.95, -1.65);
  scene.add(rimLight);

  const undersideFillLight = new THREE.DirectionalLight(
    hexToInt(activeStageConfig.optics.undersideFillHex, 0xffdfc4),
    activeStageConfig.optics.undersideFillIntensity
  );
  undersideFillLight.position.set(0.25, -1.55, 0.75);
  scene.add(undersideFillLight);

  // Internal 4000K LED PointLight illuminating housing rim, base bevel & tabletop
  const internalLight = new THREE.PointLight(
    hexToInt(activeStageConfig.optics.internalLightHex, 0xfff1d8),
    activeStageConfig.optics.internalLightIntensity,
    2.6,
    1.4
  );
  internalLight.position.set(0, 0.08, 0);
  scene.add(internalLight);

  // Shared procedural matte-FDM micro-grain bump texture
  const matteGrainTex = createMatteGrainBumpTexture();

  // Shared live CanvasTextures (CPU-baked ACESFilmic sRGB -> rendered unlit with toneMapped: false)
  const cylTexture = new THREE.CanvasTexture(texEngine.cylCanvas);
  cylTexture.colorSpace = THREE.SRGBColorSpace;
  cylTexture.wrapS = THREE.RepeatWrapping;
  cylTexture.wrapT = THREE.ClampToEdgeWrapping;
  cylTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);

  let plaqueTexture = new THREE.CanvasTexture(texEngine.plaqueCanvas);
  plaqueTexture.colorSpace = THREE.SRGBColorSpace;
  plaqueTexture.wrapS = THREE.ClampToEdgeWrapping;
  plaqueTexture.wrapT = THREE.ClampToEdgeWrapping;
  plaqueTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);

  // Subtle tabletop plane & warm 4000K light spill disc
  const tableGroup = new THREE.Group();
  const spillTex = createRadialGlowTexture(
    'rgba(255, 224, 180, 0.38)',
    'rgba(255, 212, 160, 0.12)',
    'rgba(255, 200, 140, 0)',
    256
  );
  const shadowTex = createRadialGlowTexture(
    'rgba(10, 12, 16, 0.62)',
    'rgba(10, 12, 16, 0.24)',
    'rgba(10, 12, 16, 0)',
    256
  );

  const tableSurface = new THREE.Mesh(
    new THREE.CircleGeometry(3.8, 64),
    new THREE.MeshStandardMaterial({
      color: 0x241f1b,
      roughness: 0.92,
      metalness: 0.04,
      transparent: true,
      opacity: 0.5,
    })
  );
  tableSurface.rotation.x = -Math.PI / 2;
  tableSurface.receiveShadow = true;
  tableGroup.add(tableSurface);

  const spillDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(3.1, 3.1),
    new THREE.MeshBasicMaterial({
      map: spillTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.52,
    })
  );
  spillDisc.rotation.x = -Math.PI / 2;
  spillDisc.position.y = 0.002;
  tableGroup.add(spillDisc);

  const contactShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.55, 1.55),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    })
  );
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.004;
  tableGroup.add(contactShadow);
  scene.add(tableGroup);

  // ---------------------------------------------------------------------------
  // Shared Cylinder Lamp Materials (kept alive across geometry-only rebuilds)
  // ---------------------------------------------------------------------------
  // Unlit + toneMapped: false eliminates double-lighting & double ACES tone-mapping
  const outerShellMat = new THREE.MeshBasicMaterial({
    map: cylTexture,
    toneMapped: false,
  });

  const initialOptical = rebuildOpticalLut(activeStageConfig);

  const innerShellMat = new THREE.MeshBasicMaterial({
    color: rgbToHexInt(initialOptical.cavityRgb),
    side: THREE.BackSide,
    toneMapped: false,
  });

  const innerDiffuserMat = new THREE.MeshBasicMaterial({
    color: rgbToHexInt(initialOptical.cavityRgb),
    toneMapped: false,
  });

  const topRimMat = new THREE.MeshStandardMaterial({
    color: rgbToHexInt(initialOptical.topRimRgb),
    emissive: new THREE.Color(hexToInt(activeStageConfig.cylinder.topRimEmissiveHex, 0xfff1d8)),
    emissiveIntensity: activeStageConfig.cylinder.topRimEmissiveIntensity,
    roughness: 0.52,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });

  const bottomSkirtMat = new THREE.MeshBasicMaterial({
    color: rgbToHexInt(initialOptical.topRimRgb),
    toneMapped: false,
  });

  const baseMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.cylinder.baseColorHex, 0x22252b),
    roughness: activeStageConfig.cylinder.baseRoughness,
    metalness: 0.06,
    envMapIntensity: 0.72,
    bumpMap: matteGrainTex,
    bumpScale: 0.00045,
  });

  const seatGlowMat = new THREE.MeshBasicMaterial({
    color: hexToInt(activeStageConfig.optics.backlightHex, 0xfff1d8),
    transparent: true,
    opacity: 0.22,
    toneMapped: false,
  });

  const cordMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.cylinder.cordColorHex, 0x171513),
    roughness: 0.72,
    metalness: 0.08,
  });

  // ---------------------------------------------------------------------------
  // Cylinder Lamp Group (Front = 0°, Rear USB cord = 180°)
  // ---------------------------------------------------------------------------
  const cylGroup = new THREE.Group();
  scene.add(cylGroup);
  let builtCylDimKey = null;
  let cylFloorY = -0.79;
  let cylBaseScale = 1;

  function buildCylinderMesh(liveCfg) {
    disposeGroupGeometries(cylGroup);
    builtCylDimKey = getCylinderDimKey(liveCfg);

    const c = liveCfg.cylinder;
    const cylR = (c.diameterMm / 2) * MM_TO_UNIT;
    const cylH = c.heightMm * MM_TO_UNIT;
    const wallT = clamp(c.wallThicknessMm * MM_TO_UNIT, 0.01, cylR * 0.35);
    const baseR = (c.baseDiameterMm / 2) * MM_TO_UNIT;
    const baseH = c.baseHeightMm * MM_TO_UNIT;
    const bevel = clamp(c.baseBevelMm * MM_TO_UNIT, 0.004, Math.min(baseH * 0.4, baseR * 0.22));
    const seatInset = Math.min(0.018, baseH * 0.28);

    cylFloorY = -(cylH + baseH) / 2;
    const shellCenterY = cylFloorY + baseH + cylH / 2 - Math.min(0.01, baseH * 0.1);
    cylBaseScale = clamp(c.baseDiameterMm / 99, 0.65, 1.8);

    // Outer backlit cylinder shell (`rotation.y = Math.PI` puts u=0.5 at world +Z Front 0°, u=0/1 at -Z Rear 180°)
    const outerShell = new THREE.Mesh(
      new THREE.CylinderGeometry(cylR, cylR, cylH, 112, 1, true),
      outerShellMat
    );
    outerShell.rotation.y = Math.PI;
    outerShell.position.y = shellCenterY;
    outerShell.castShadow = true;
    cylGroup.add(outerShell);

    // Inner luminous translucent wall visible when orbiting high to look into the open top
    const innerR = Math.max(0.05, cylR - wallT);
    const innerShell = new THREE.Mesh(
      new THREE.CylinderGeometry(innerR, innerR, Math.max(0.05, cylH - 0.01), 72, 1, true),
      innerShellMat
    );
    innerShell.position.y = shellCenterY;
    cylGroup.add(innerShell);

    // Soft warm glowing inner diffuser disc at the bottom of the hollow cylinder
    const innerDiffuser = new THREE.Mesh(
      new THREE.CircleGeometry(innerR + 0.004, 56),
      innerDiffuserMat
    );
    innerDiffuser.rotation.x = -Math.PI / 2;
    innerDiffuser.position.y = cylFloorY + baseH + 0.02;
    cylGroup.add(innerDiffuser);

    // Continuous 360° glowing top rim bead reflecting `topRimHeightMm`
    if (c.topRimHeightMm > 0) {
      const topRimY = shellCenterY + cylH / 2;
      const tubeR = Math.max(0.006, wallT * 0.56);
      const topRimRing = new THREE.Mesh(
        new THREE.TorusGeometry(cylR - wallT * 0.5, tubeR, 18, 112),
        topRimMat
      );
      topRimRing.rotation.x = Math.PI / 2;
      topRimRing.scale.z = clamp((c.topRimHeightMm * MM_TO_UNIT) / (tubeR * 2), 0.35, 3.5);
      topRimRing.position.y = topRimY;
      cylGroup.add(topRimRing);
    }

    // Subtle bottom skirt collar band right where the cylinder meets the puck base
    if (c.bottomSkirtMm > 0) {
      const skirtH = clamp(c.bottomSkirtMm * MM_TO_UNIT, 0.006, cylH * 0.16);
      const skirtMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(cylR + 0.002, cylR + 0.003, skirtH, 96, 1, true),
        bottomSkirtMat
      );
      skirtMesh.position.y = cylFloorY + baseH + skirtH / 2 - 0.002;
      cylGroup.add(skirtMesh);
    }

    // Matte chamfered puck base (LatheGeometry with strictly non-overlapping radii)
    const outerTopR = Math.max(0.04, baseR - bevel);
    const seatOuterR = clamp(cylR + 0.01, 0.02, Math.max(0.02, outerTopR - 0.002));
    const seatInnerR = Math.max(0.015, seatOuterR - 0.006);
    const baseProfile = [
      new THREE.Vector2(0.001, 0),
      new THREE.Vector2(Math.max(0.03, baseR - bevel * 0.9), 0),
      new THREE.Vector2(baseR, bevel * 0.85),
      new THREE.Vector2(baseR, Math.max(bevel * 0.9, baseH - bevel * 1.25)),
      new THREE.Vector2(outerTopR, baseH),
      new THREE.Vector2(seatOuterR, baseH),
      new THREE.Vector2(seatInnerR, Math.max(0.004, baseH - seatInset)),
      new THREE.Vector2(0.001, Math.max(0.004, baseH - seatInset)),
    ];
    const baseMesh = new THREE.Mesh(new THREE.LatheGeometry(baseProfile, 96), baseMat);
    baseMesh.position.y = cylFloorY;
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    cylGroup.add(baseMesh);

    // Subtle warm light catch ring right around the shell-to-base seat
    const glowOuterR = Math.max(cylR + 0.006, Math.min(outerTopR, cylR + 0.024));
    const seatGlowRing = new THREE.Mesh(
      new THREE.RingGeometry(Math.max(0.01, cylR - 0.002), glowOuterR, 96),
      seatGlowMat
    );
    seatGlowRing.rotation.x = -Math.PI / 2;
    seatGlowRing.position.y = cylFloorY + baseH + 0.002;
    cylGroup.add(seatGlowRing);

    // Rear USB power cord strictly at 180° (world -Z)
    const cordY = cylFloorY + baseH * 0.42;
    const grommet = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.065, 16), cordMat);
    grommet.rotation.x = Math.PI / 2;
    grommet.position.set(0, cordY, -(baseR + 0.022));
    cylGroup.add(grommet);

    const cordCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, cordY, -(baseR + 0.045)),
      new THREE.Vector3(0, cylFloorY + Math.min(0.038, baseH * 0.35), -(baseR + 0.16)),
      new THREE.Vector3(0.04, cylFloorY + 0.014, -(baseR + 0.44)),
      new THREE.Vector3(0.22, cylFloorY + 0.013, -(baseR + 0.85)),
      new THREE.Vector3(0.56, cylFloorY + 0.013, -(baseR + 1.25)),
    ]);
    const cordMesh = new THREE.Mesh(new THREE.TubeGeometry(cordCurve, 32, 0.013, 10, false), cordMat);
    cylGroup.add(cordMesh);
  }

  // ---------------------------------------------------------------------------
  // Shared Dark Matte Self-Standing Lightbox Frame Materials (Spec B)
  // ---------------------------------------------------------------------------
  const frameOuterMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.flatFrame.frameColorHex, 0x22252b),
    roughness: activeStageConfig.flatFrame.frameRoughness,
    metalness: activeStageConfig.flatFrame.frameMetalness,
    emissive: new THREE.Color(hexToInt(activeStageConfig.flatFrame.frameEmissiveHex, 0x000000)),
    emissiveIntensity: activeStageConfig.flatFrame.frameEmissiveIntensity,
    envMapIntensity: activeStageConfig.flatFrame.frameEnvMapIntensity,
    bumpMap: matteGrainTex,
    bumpScale: 0.0005,
  });

  const rearPanelMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.flatFrame.rearPanelColorHex, 0x1a1c21),
    roughness: activeStageConfig.flatFrame.rearPanelRoughness,
    metalness: activeStageConfig.flatFrame.rearPanelMetalness,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0,
    envMapIntensity: activeStageConfig.flatFrame.rearPanelEnvMapIntensity,
    bumpMap: matteGrainTex,
    bumpScale: 0.0004,
  });

  // Unlit + toneMapped: false preserves exact Pane 02 Beer-Lambert 4000K contrast without double lighting
  const plaqueFaceMat = new THREE.MeshBasicMaterial({
    map: plaqueTexture,
    toneMapped: false,
  });

  const rearCordMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.flatFrame.cordColorHex, 0x171513),
    roughness: 0.74,
    metalness: 0.08,
  });

  function rebuildPlaqueTexture() {
    plaqueTexture.dispose();
    plaqueTexture = new THREE.CanvasTexture(texEngine.plaqueCanvas);
    plaqueTexture.colorSpace = THREE.SRGBColorSpace;
    plaqueTexture.wrapS = THREE.ClampToEdgeWrapping;
    plaqueTexture.wrapT = THREE.ClampToEdgeWrapping;
    plaqueTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
    plaqueFaceMat.map = plaqueTexture;
    plaqueFaceMat.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Dark Matte Self-Standing Lightbox Frame Group (`frameGroup` — ZERO protruding feet)
  // ---------------------------------------------------------------------------
  const frameGroup = new THREE.Group();
  frameGroup.visible = false;
  scene.add(frameGroup);
  let builtPlaqueOrientation = null;
  let builtPlaqueDimKey = null;
  let plaqueFloorY = -0.81;
  let plaqueOuterWidthUnit = 1.3;
  let plaqueOuterDepthUnit = 0.3;

  function buildLightboxFrameMesh(orientation, liveCfg = activeStageConfig) {
    disposeGroupGeometries(frameGroup);
    builtPlaqueOrientation = orientation;
    builtPlaqueDimKey = getPlaqueDimKey(liveCfg, orientation);

    const frm = liveCfg.flatFrame;
    const pDim = liveCfg.dimensions.plaque;
    const face = orientation === 'landscape' ? pDim.landscape : pDim.portrait;

    const plateW = face.widthMm * MM_TO_UNIT;
    const plateH = face.heightMm * MM_TO_UNIT;
    const overlap = clamp(frm.plateOverlapMm * MM_TO_UNIT, 0, Math.min(plateW, plateH) * 0.12);
    const apW = Math.max(0.2, plateW - overlap * 2); // Portrait: 1.04, Landscape: 1.40
    const apH = Math.max(0.2, plateH - overlap * 2); // Portrait: 1.40, Landscape: 1.04
    const bezelW = Math.max(0.03, frm.bezelWidthMm * MM_TO_UNIT); // 0.13 (13.0 mm)
    const outerW = apW + bezelW * 2; // Portrait: 1.30, Landscape: 1.66
    const outerH = apH + bezelW * 2; // Portrait: 1.66, Landscape: 1.30
    const depth = Math.max(0.1, frm.depthMm * MM_TO_UNIT); // 0.30 (30.0 mm)

    const outerR = clamp(frm.outerCornerRadiusMm * MM_TO_UNIT, 0, bezelW * 0.75); // 0.02 (2.0 mm)
    const outerChamfer = clamp(frm.frontOuterChamferMm * MM_TO_UNIT, 0, Math.min(bezelW * 0.4, depth * 0.2)); // 0.01 (1.0 mm)
    const innerBevel = clamp(frm.innerLipBevelMm * MM_TO_UNIT, 0, Math.min(bezelW * 0.35, depth * 0.15)); // 0.005 (0.5 mm)
    const recessDepth = clamp(frm.frontRecessDepthMm * MM_TO_UNIT, 0.005, depth * 0.35); // 0.01 (1.0 mm)
    const rearDepth = clamp(frm.rearPanelDepthMm * MM_TO_UNIT, 0.02, depth * 0.45); // 0.065 (6.5 mm)

    const frameCenterY = 0.02;
    const frontZ = depth / 2;
    const backZ = -depth / 2;

    // Self-standing flat bottom rests directly on studio floor (no protruding feet)
    plaqueFloorY = frameCenterY - outerH / 2;
    plaqueOuterWidthUnit = outerW;
    plaqueOuterDepthUnit = depth;

    const assembly = new THREE.Group();
    assembly.position.y = frameCenterY;
    frameGroup.add(assembly);

    // 1. Main dark matte outer housing body (`backZ` -> `frontZ - outerChamfer`, R = 2.0 mm vertical corners)
    const bodyDepth = Math.max(0.04, depth - outerChamfer);
    const bodyShape = createRoundedRectShape(outerW, outerH, outerR);
    addSquareHole(bodyShape, apW, apH);
    const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
      depth: bodyDepth,
      bevelEnabled: false,
      curveSegments: 10,
    });
    const bodyMesh = new THREE.Mesh(bodyGeo, frameOuterMat);
    bodyMesh.position.z = backZ;
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    assembly.add(bodyMesh);

    // 2. Front outer 1.0 mm x 45° perimeter chamfer catching soft studio key/rim IBL
    const frontFaceW = outerW - outerChamfer * 2;
    const frontFaceH = outerH - outerChamfer * 2;
    const frontFaceR = Math.max(0.002, outerR - outerChamfer);
    if (outerChamfer > 0.0005) {
      const backLoop = createRoundedRectPoints(outerW, outerH, outerR, 6);
      const frontLoop = createRoundedRectPoints(frontFaceW, frontFaceH, frontFaceR, 6);
      const chamferGeo = createLoftedRingGeometry(
        backLoop,
        frontZ - outerChamfer,
        frontLoop,
        frontZ,
        { flipNormals: false, faceted: false }
      );
      const chamferMesh = new THREE.Mesh(chamferGeo, frameOuterMat);
      chamferMesh.castShadow = true;
      chamferMesh.receiveShadow = true;
      assembly.add(chamferMesh);
    }

    // 3. Clean flat front bezel face (`z = frontZ`) with 105x141 mm / 141x105 mm beveled opening
    const frontOpenW = apW + innerBevel * 2;
    const frontOpenH = apH + innerBevel * 2;
    const frontFaceShape = createRoundedRectShape(frontFaceW, frontFaceH, frontFaceR);
    addSquareHole(frontFaceShape, frontOpenW, frontOpenH);
    const frontFaceGeo = new THREE.ShapeGeometry(frontFaceShape, 10);
    const frontFaceMesh = new THREE.Mesh(frontFaceGeo, frameOuterMat);
    frontFaceMesh.position.z = frontZ;
    frontFaceMesh.receiveShadow = true;
    assembly.add(frontFaceMesh);

    // 4. Inner aperture 0.5 mm x 45° front opening lip bevel (`105x141 -> 104x140 mm`, crisp 90° corners)
    const squareLoop = (w, h) => [
      { x: w / 2, y: -h / 2 },
      { x: w / 2, y: h / 2 },
      { x: -w / 2, y: h / 2 },
      { x: -w / 2, y: -h / 2 },
    ];
    if (innerBevel > 0.0002) {
      const innerBevelGeo = createLoftedRingGeometry(
        squareLoop(apW, apH),
        frontZ - innerBevel,
        squareLoop(frontOpenW, frontOpenH),
        frontZ,
        { flipNormals: true, faceted: true }
      );
      const innerBevelMesh = new THREE.Mesh(innerBevelGeo, frameOuterMat);
      innerBevelMesh.receiveShadow = true;
      assembly.add(innerBevelMesh);
    }

    // 5. Recessed inner aperture throat wall (dark matte interior seat lip)
    const plateZ = frontZ - Math.max(recessDepth, innerBevel) - 0.012;
    const throatBackZ = Math.max(backZ + rearDepth, plateZ - 0.01);
    const throatGeo = createLoftedRingGeometry(
      squareLoop(apW, apH),
      throatBackZ,
      squareLoop(apW, apH),
      frontZ - innerBevel,
      { flipNormals: true, faceted: true }
    );
    const throatMesh = new THREE.Mesh(throatGeo, frameOuterMat);
    throatMesh.receiveShadow = true;
    assembly.add(throatMesh);

    // 6. Recessed glowing 4000K Beer-Lambert lithophane plate tucked behind the bezel lip (zero light leak)
    const faceMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(apW + 0.006, apH + 0.006),
      plaqueFaceMat
    );
    faceMesh.position.z = plateZ;
    assembly.add(faceMesh);

    // 7. Flush enclosed 6.5 mm matte dark charcoal rear back panel (`#1A1C21`)
    const backShape = createRoundedRectShape(
      outerW - 0.006,
      outerH - 0.006,
      Math.max(0.002, outerR - 0.003)
    );
    const backPanelGeo = new THREE.ExtrudeGeometry(backShape, {
      depth: rearDepth,
      bevelEnabled: false,
      curveSegments: 8,
    });
    const backPanelMesh = new THREE.Mesh(backPanelGeo, rearPanelMat);
    backPanelMesh.position.z = backZ - 0.001;
    backPanelMesh.castShadow = true;
    backPanelMesh.receiveShadow = true;
    assembly.add(backPanelMesh);

    // 8. Subtle dark rear USB power port stub flush near the bottom center of the back panel
    const plaquePlug = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.036, 0.026), rearCordMat);
    plaquePlug.position.set(0, -outerH / 2 + 0.08, backZ - 0.013);
    assembly.add(plaquePlug);
  }

  function syncLightingAndMaterials(liveCfg) {
    const opt = liveCfg.optics;
    const cyl = liveCfg.cylinder;
    const frm = liveCfg.flatFrame;
    const isSolidRear = cyl.rearWallMode === 'solid';
    const optical = rebuildOpticalLut(liveCfg);

    // Renderer tone mapping exposure (1.04 default) & IBL intensity (0.42 default)
    renderer.toneMappingExposure = opt.toneMappingExposure;
    scene.environmentIntensity = opt.envIntensity;

    // Pane 02 studio light colors & intensities
    hemiLight.color.setHex(hexToInt(opt.hemiSkyHex, 0xf8fafc));
    hemiLight.groundColor.setHex(hexToInt(opt.hemiGroundHex, 0x181b22));
    hemiLight.intensity = opt.hemiLightIntensity;

    keyLight.color.setHex(hexToInt(opt.keyLightHex, 0xfff7ed));
    keyLight.intensity = opt.keyLightIntensity;

    rimLight.color.setHex(hexToInt(opt.rimLightHex, 0x9bd8ff));
    rimLight.intensity = opt.rimLightIntensity;

    undersideFillLight.color.setHex(hexToInt(opt.undersideFillHex, 0xffdfc4));
    internalLight.color.setHex(hexToInt(opt.internalLightHex, 0xfff1d8));

    // Cylinder cavity, rim, skirt & puck base materials
    const cavityHexInt = rgbToHexInt(optical.cavityRgb);
    const topRimBakedInt = rgbToHexInt(optical.topRimRgb);
    innerShellMat.color.setHex(cavityHexInt);
    innerDiffuserMat.color.setHex(cavityHexInt);

    topRimMat.color.setHex(topRimBakedInt);
    topRimMat.emissive.setHex(hexToInt(cyl.topRimEmissiveHex, 0xfff1d8));
    topRimMat.emissiveIntensity = isSolidRear
      ? cyl.topRimEmissiveIntensity * 0.35
      : cyl.topRimEmissiveIntensity;

    bottomSkirtMat.color.setHex(isSolidRear ? rgbToHexInt(optical.rearWallRgb) : topRimBakedInt);

    baseMat.color.setHex(hexToInt(cyl.baseColorHex, 0x22252b));
    baseMat.roughness = cyl.baseRoughness;
    seatGlowMat.color.setHex(hexToInt(opt.backlightHex, 0xfff1d8));
    seatGlowMat.opacity = isSolidRear ? 0.1 : 0.22;
    cordMat.color.setHex(hexToInt(cyl.cordColorHex, 0x171513));

    // Dark matte self-standing lightbox frame materials (Spec B)
    frameOuterMat.color.setHex(hexToInt(frm.frameColorHex, 0x22252b));
    frameOuterMat.roughness = frm.frameRoughness;
    frameOuterMat.metalness = frm.frameMetalness;
    frameOuterMat.emissive.setHex(hexToInt(frm.frameEmissiveHex, 0x000000));
    frameOuterMat.emissiveIntensity = frm.frameEmissiveIntensity;
    frameOuterMat.envMapIntensity = frm.frameEnvMapIntensity;

    rearPanelMat.color.setHex(hexToInt(frm.rearPanelColorHex, 0x1a1c21));
    rearPanelMat.roughness = frm.rearPanelRoughness;
    rearPanelMat.metalness = frm.rearPanelMetalness;
    rearPanelMat.envMapIntensity = frm.rearPanelEnvMapIntensity;

    rearCordMat.color.setHex(hexToInt(frm.cordColorHex, 0x171513));
  }

  // Initial cylinder geometry & calibrated lighting/materials
  buildCylinderMesh(activeStageConfig);
  syncLightingAndMaterials(activeStageConfig);

  // ---------------------------------------------------------------------------
  // Damped Spherical Camera Orbit + Wheel Zoom + 2-Finger Pinch (3D canvas ONLY)
  // ---------------------------------------------------------------------------
  const camCfg = activeStageConfig.camera;
  const camState = {
    theta: camCfg.cylinder.defaultThetaDeg * DEG2RAD,
    targetTheta: camCfg.cylinder.defaultThetaDeg * DEG2RAD,
    phi: camCfg.cylinder.defaultPhiDeg * DEG2RAD,
    targetPhi: camCfg.cylinder.defaultPhiDeg * DEG2RAD,
    radius: camCfg.cylinder.radius,
    targetRadius: camCfg.cylinder.radius,
    minRadius: camCfg.cylinder.minRadius,
    maxRadius: camCfg.cylinder.maxRadius,
    targetY: camCfg.cylinder.targetY,
    currentTargetY: camCfg.cylinder.targetY,
  };

  let currentProductId = 'lamp-1';
  let lastState = null;
  let hasNotifiedOrbit = false;
  const activePointers = new Map();
  let dragStartDist = 0;
  let lastPinchDist = 0;
  let lastSinglePos = null;

  function notifyOrbitIfMoved() {
    if (!hasNotifiedOrbit && dragStartDist > 6) {
      hasNotifiedOrbit = true;
      if (typeof onFirstOrbit === 'function') onFirstOrbit();
    }
  }

  function shortestAngleDeltaRad(fromRad, toRad) {
    return ((((toRad - fromRad + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
  }

  function swingCameraTo(deg, phiDeg) {
    const desiredRad = normalizeAngleDeg(deg) * DEG2RAD;
    const delta = shortestAngleDeltaRad(camState.targetTheta, desiredRad);
    camState.targetTheta += delta;
    if (Number.isFinite(phiDeg)) {
      camState.targetPhi =
        clamp(phiDeg, activeStageConfig.camera.minPhiDeg, activeStageConfig.camera.maxPhiDeg) *
        DEG2RAD;
    }
  }

  function applyResponsiveFraming(preset) {
    const rect = hostEl.getBoundingClientRect();
    let radius = preset.radius;
    let targetY = preset.targetY;
    if (rect.width > 0 && rect.height > 0) {
      const aspect = rect.width / rect.height;
      // On compact mobile top stages, pull back subtly & shift lamp up so the base clears the bottom pill CTA
      if (rect.height < 395) {
        radius *= 1.24;
        targetY -= 0.14;
      } else if (aspect < 0.92) {
        radius *= 1.12;
      } else if (aspect > 1.75) {
        radius *= 0.94;
      }
    }
    return { radius, targetY };
  }

  function resetCameraForProduct(productId, orientation = 'portrait', instant = false) {
    const c = activeStageConfig.camera;
    const preset =
      productId === 'frame-1'
        ? orientation === 'landscape'
          ? c.plaqueLandscape
          : c.plaquePortrait
        : c.cylinder;

    const framing = applyResponsiveFraming(preset);
    camState.minRadius = preset.minRadius;
    camState.maxRadius = preset.maxRadius;
    camState.targetRadius = framing.radius;
    camState.targetY = framing.targetY;
    swingCameraTo(preset.defaultThetaDeg, preset.defaultPhiDeg);

    if (instant) {
      camState.theta = camState.targetTheta;
      camState.phi = camState.targetPhi;
      camState.radius = camState.targetRadius;
      camState.currentTargetY = camState.targetY;
    }
  }

  const dom = renderer.domElement;

  const onPointerDown = (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dom.setPointerCapture(e.pointerId);
    if (activePointers.size === 1) {
      lastSinglePos = { x: e.clientX, y: e.clientY };
      dragStartDist = 0;
    } else if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    }
  };

  const onPointerMove = (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointers.size === 1 && lastSinglePos) {
      const dx = e.clientX - lastSinglePos.x;
      const dy = e.clientY - lastSinglePos.y;
      lastSinglePos = { x: e.clientX, y: e.clientY };
      dragStartDist += Math.hypot(dx, dy);

      camState.targetTheta -= dx * 0.0075;
      camState.targetPhi = clamp(
        camState.targetPhi - dy * 0.0055,
        activeStageConfig.camera.minPhiDeg * DEG2RAD,
        activeStageConfig.camera.maxPhiDeg * DEG2RAD
      );
      notifyOrbitIfMoved();
    } else if (activePointers.size === 2) {
      const pts = [...activePointers.values()];
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      if (lastPinchDist > 4) {
        const scale = lastPinchDist / Math.max(4, dist);
        camState.targetRadius = clamp(
          camState.targetRadius * scale,
          camState.minRadius,
          camState.maxRadius
        );
      }
      lastPinchDist = dist;
    }
  };

  const onPointerUp = (e) => {
    activePointers.delete(e.pointerId);
    if (dom.hasPointerCapture(e.pointerId)) {
      try {
        dom.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    if (activePointers.size === 1) {
      const only = [...activePointers.values()][0];
      lastSinglePos = { x: only.x, y: only.y };
    } else {
      lastSinglePos = null;
      lastPinchDist = 0;
    }
  };

  // Gentle wheel zoom STRICTLY scoped to the 3D WebGL canvas (never on the 2D cropper)
  const onWheel = (e) => {
    e.preventDefault();
    const factor = 1 + clamp(e.deltaY, -120, 120) * 0.0012;
    camState.targetRadius = clamp(
      camState.targetRadius * factor,
      camState.minRadius,
      camState.maxRadius
    );
  };

  dom.addEventListener('pointerdown', onPointerDown);
  dom.addEventListener('pointermove', onPointerMove);
  dom.addEventListener('pointerup', onPointerUp);
  dom.addEventListener('pointercancel', onPointerUp);
  dom.addEventListener('wheel', onWheel, { passive: false });

  function updateSize() {
    const rect = hostEl.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h, false);
  }

  const ro = new ResizeObserver(updateSize);
  ro.observe(hostEl);
  updateSize();
  resetCameraForProduct('lamp-1', 'portrait', true);

  let rafId = 0;
  let disposed = false;

  function renderLoop() {
    if (disposed) return;
    rafId = requestAnimationFrame(renderLoop);

    const k = activeStageConfig.camera.damping;
    camState.theta += (camState.targetTheta - camState.theta) * k;
    camState.phi += (camState.targetPhi - camState.phi) * k;
    camState.radius += (camState.targetRadius - camState.radius) * k;
    camState.currentTargetY += (camState.targetY - camState.currentTargetY) * k;

    const sinPhi = Math.sin(camState.phi);
    camera.position.set(
      camState.radius * sinPhi * Math.sin(camState.theta),
      camState.currentTargetY + camState.radius * Math.cos(camState.phi),
      camState.radius * sinPhi * Math.cos(camState.theta)
    );
    camera.lookAt(0, camState.currentTargetY, 0);

    renderer.render(scene, camera);
  }
  renderLoop();

  function syncTablePosition(productId, orientation) {
    const opt = activeStageConfig.optics;
    if (productId === 'frame-1') {
      tableGroup.position.y = plaqueFloorY;
      const widthScale = clamp(plaqueOuterWidthUnit / 1.3, 0.7, 1.8);
      const depthScale = clamp(plaqueOuterDepthUnit / 0.3, 0.65, 1.8);
      const sx = orientation === 'landscape' ? Math.max(1.24, widthScale * 1.05) : widthScale * 1.05;
      spillDisc.scale.set(sx, 0.78, 1);
      spillDisc.material.opacity = 0.42;
      contactShadow.scale.set(sx * 0.98, 0.44 * depthScale, 1);
      // Flat cavity PointLight(0xfff1d8, 1.85 * backlightIntensity, 220 mm, 1.5)
      internalLight.position.set(0, 0.02, -0.085);
      internalLight.distance = 2.2;
      internalLight.decay = 1.5;
      internalLight.intensity = opt.flatCavityLightIntensity;
      undersideFillLight.intensity = 0;
    } else {
      tableGroup.position.y = cylFloorY;
      spillDisc.scale.set(cylBaseScale, cylBaseScale, 1);
      spillDisc.material.opacity = activeStageConfig.cylinder.rearWallMode === 'solid' ? 0.34 : 0.52;
      contactShadow.scale.set(0.88 * cylBaseScale, 0.88 * cylBaseScale, 1);
      // Cylinder internal PointLight(0xfff1d8, 2.6 * backlightIntensity, 260 mm, 1.4)
      internalLight.position.set(0, 0.1, 0);
      internalLight.distance = 2.6;
      internalLight.decay = 1.4;
      internalLight.intensity = opt.internalLightIntensity;
      undersideFillLight.intensity = opt.undersideFillIntensity;
    }
  }

  /**
   * Apply a live `studio_display_config/active` calibration cleanly without resetting
   * the user's camera angle or uploaded photos. Rebuilds mesh geometries ONLY when
   * physical dimensions change.
   *
   * @param {object} [nextConfig]
   * @param {object} [stateOverride]
   */
  function applyStudioDisplayConfig(nextConfig, stateOverride) {
    const liveCfg = normalizeStageConfig(nextConfig);
    activeStageConfig = liveCfg;

    // 1. Rebuild Beer-Lambert 4000K optical LUT & update lighting / material finishes in place
    syncLightingAndMaterials(liveCfg);

    // 2. Rebuild cylinder geometry ONLY if cylinder/base dimensions changed
    if (getCylinderDimKey(liveCfg) !== builtCylDimKey) {
      buildCylinderMesh(liveCfg);
    }

    // 3. Rebuild dark lightbox frame geometry ONLY if built/active AND dimensions changed
    const targetState = stateOverride || lastState;
    const activeOrientation = targetState?.orientation || builtPlaqueOrientation || 'portrait';
    const shouldCheckPlaque =
      targetState?.productId === 'frame-1' || builtPlaqueOrientation !== null;
    if (shouldCheckPlaque && getPlaqueDimKey(liveCfg, activeOrientation) !== builtPlaqueDimKey) {
      buildLightboxFrameMesh(activeOrientation, liveCfg);
    }

    // 4. Refresh active 3D canvas texture & tabletop grounding WITHOUT touching `camState`
    if (targetState) {
      lastState = targetState;
      if (targetState.productId === 'frame-1') {
        const prevW = texEngine.plaqueCanvas.width;
        const prevH = texEngine.plaqueCanvas.height;
        texEngine.updatePlaqueTexture(targetState, liveCfg);
        if (texEngine.plaqueCanvas.width !== prevW || texEngine.plaqueCanvas.height !== prevH) {
          rebuildPlaqueTexture();
        }
        plaqueTexture.needsUpdate = true;
      } else {
        texEngine.updateCylinderTexture(targetState, liveCfg);
        cylTexture.needsUpdate = true;
      }
      syncTablePosition(targetState.productId, targetState.orientation);
    } else {
      syncTablePosition(currentProductId, activeOrientation);
    }
  }

  return {
    isWebGL: true,

    updateFromState(state) {
      lastState = state;
      const prevProduct = currentProductId;
      currentProductId = state.productId;

      if (state.productId === 'frame-1') {
        const orientationChanged = builtPlaqueOrientation !== state.orientation;
        const dimChanged =
          getPlaqueDimKey(activeStageConfig, state.orientation) !== builtPlaqueDimKey;
        const prevW = texEngine.plaqueCanvas.width;
        const prevH = texEngine.plaqueCanvas.height;
        texEngine.updatePlaqueTexture(state, activeStageConfig);
        if (
          orientationChanged ||
          texEngine.plaqueCanvas.width !== prevW ||
          texEngine.plaqueCanvas.height !== prevH
        ) {
          rebuildPlaqueTexture();
        }
        if (orientationChanged || dimChanged) {
          buildLightboxFrameMesh(state.orientation, activeStageConfig);
        }
        plaqueTexture.needsUpdate = true;
        cylGroup.visible = false;
        frameGroup.visible = true;
        syncTablePosition('frame-1', state.orientation);
        if (prevProduct !== 'frame-1' || orientationChanged) {
          resetCameraForProduct('frame-1', state.orientation, false);
        }
      } else {
        if (getCylinderDimKey(activeStageConfig) !== builtCylDimKey) {
          buildCylinderMesh(activeStageConfig);
        }
        texEngine.updateCylinderTexture(state, activeStageConfig);
        cylTexture.needsUpdate = true;
        cylGroup.visible = true;
        frameGroup.visible = false;
        syncTablePosition(state.productId, state.orientation);
        if (prevProduct === 'frame-1') {
          resetCameraForProduct(state.productId, 'portrait', false);
        }
      }
    },

    swingCameraTo(deg, phiDeg) {
      swingCameraTo(deg, phiDeg);
    },

    resetCameraForProduct(productId, orientation = 'portrait') {
      resetCameraForProduct(productId, orientation, false);
    },

    applyStudioDisplayConfig,

    /** Backwards-compatible wrapper around `applyStudioDisplayConfig`. */
    refreshDisplayConfig(state) {
      applyStudioDisplayConfig(getStudioDisplayConfig(), state);
    },

    dispose() {
      disposed = true;
      cancelAnimationFrame(rafId);
      ro.disconnect();
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerUp);
      dom.removeEventListener('wheel', onWheel);
      disposeGroupGeometries(cylGroup);
      disposeGroupGeometries(frameGroup);
      disposeObjectGroup(tableGroup);
      for (const mat of [
        outerShellMat,
        innerShellMat,
        innerDiffuserMat,
        topRimMat,
        bottomSkirtMat,
        baseMat,
        seatGlowMat,
        cordMat,
        frameOuterMat,
        rearPanelMat,
        plaqueFaceMat,
        rearCordMat,
      ]) {
        mat.dispose();
      }
      cylTexture.dispose();
      plaqueTexture.dispose();
      matteGrainTex.dispose();
      spillTex.dispose();
      shadowTex.dispose();
      if (envRT) envRT.dispose();
      renderer.dispose();
    },
  };
}
