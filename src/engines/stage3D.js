import * as THREE from 'three';
import {
  getStudioDisplayConfig,
  hexToInt,
  resolveStudioDisplayConfig,
} from '../config/studioDisplayConfig.js';
import { clamp, normalizeAngleDeg } from './cropPhysics.js';
import { createLitTextureEngine, rebuildOpticalLut } from './litTextureEngine.js';

const DEG2RAD = Math.PI / 180;
const MM_TO_UNIT = 0.01; // 100 mm = 1.0 world unit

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
  const p = cfg.dimensions.plaque;
  const face = orientation === 'landscape' ? p.landscape : p.portrait;
  const r = p.steppedFrameRatios;
  const f = p.foot;
  return [
    orientation,
    face.widthMm,
    face.heightMm,
    p.depthMm,
    r.outerBorder,
    r.innerStep,
    r.outerDepth,
    r.midStepDepth,
    r.faceRecessOffset,
    f.widthMm,
    f.heightMm,
    f.depthMm,
    f.insetRatio,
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
    spill.addColorStop(0, 'rgba(255, 226, 184, 0.32)');
    spill.addColorStop(1, 'rgba(255, 226, 184, 0)');
    ctx.fillStyle = spill;
    ctx.fillRect(0, 0, W, H);

    if (lastState.productId === 'frame-1') {
      const f = activeStageConfig.flatFrame;
      const pDim = activeStageConfig.dimensions.plaque;
      const isLand = lastState.orientation === 'landscape';
      const face = isLand ? pDim.landscape : pDim.portrait;
      const aspect = face.widthMm / Math.max(1, face.heightMm);
      const maxH = H * 0.62;
      const maxW = W * 0.64;
      let fw = maxH * aspect;
      let fh = maxH;
      if (fw > maxW) {
        fw = maxW;
        fh = fw / aspect;
      }
      const pad = Math.min(fw, fh) * f.outerBorderRatio;
      const fx = (W - fw) / 2;
      const fy = (H - fh) / 2 - H * 0.02;

      // Stepped ivory frame
      ctx.fillStyle = f.frameColorHex;
      ctx.beginPath();
      ctx.roundRect(fx - pad, fy - pad, fw + pad * 2, fh + pad * 2, 10);
      ctx.fill();
      ctx.strokeStyle = 'rgba(90, 72, 52, 0.32)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Matte tabletop feet
      const footW = fw * 0.14;
      const footH = pad * 0.7;
      ctx.fillStyle = f.footColorHex;
      ctx.fillRect(fx + fw * 0.16, fy + fh + pad * 0.85, footW, footH);
      ctx.fillRect(fx + fw * 0.7, fy + fh + pad * 0.85, footW, footH);

      ctx.drawImage(texEngine.plaqueCanvas, fx, fy, fw, fh);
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
      shade.addColorStop(0, 'rgba(20, 14, 10, 0.38)');
      shade.addColorStop(0.18, 'rgba(20, 14, 10, 0)');
      shade.addColorStop(0.82, 'rgba(20, 14, 10, 0)');
      shade.addColorStop(1, 'rgba(20, 14, 10, 0.38)');
      ctx.fillStyle = shade;
      ctx.fillRect(cx, cy, cw, ch);
      ctx.restore();

      // Top glowing rim
      if (c.topRimHeightMm > 0) {
        ctx.strokeStyle = c.topRimColorHex;
        ctx.lineWidth = clamp(c.topRimHeightMm * 1.1, 2, 7);
        ctx.beginPath();
        ctx.ellipse(cx + cw / 2, cy + 4, cw / 2, 10, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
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
 * Interactive locked-4000K Three.js 3D keepsake stage.
 * - Cylinder lamp: default 90×140 mm, `rotation.y = Math.PI` (Front 0°, rear USB cord 180°),
 *   continuous 360° glowing top rim, bottom skirt band, matte puck base, internal 4000K light & tabletop spill.
 * - Framed Light Plaque: default 108×144 mm portrait / 144×108 mm landscape, integrated stepped ivory
 *   frame, matte tabletop feet, live mesh rebuild on orientation flip or dimension calibration change.
 * - Smooth damped drag-to-orbit + gentle wheel zoom & 2-finger pinch zoom on the 3D canvas ONLY.
 * - Live `applyStudioDisplayConfig(config)` updates exposure, lighting, materials, optical LUT,
 *   and (only when dimensions change) mesh geometries without disturbing user camera orbit or photos.
 * - Automatic 2D fallback canvas if WebGL is unavailable.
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
  renderer.domElement.className = 'stage-canvas';
  hostEl.innerHTML = '';
  hostEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(activeStageConfig.camera.fovDeg, 1, 0.1, 40);

  // Subtle balanced evening gallery lighting complementing the always-lit 4000K keepsake
  const ambientLight = new THREE.AmbientLight(
    activeStageConfig.lighting.ambientLightColor,
    activeStageConfig.optics.ambientLightIntensity
  );
  scene.add(ambientLight);

  const keyLight = new THREE.DirectionalLight(
    activeStageConfig.lighting.keyLightColor,
    activeStageConfig.optics.keyLightIntensity
  );
  keyLight.position.set(2.4, 3.6, 3.2);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(
    activeStageConfig.lighting.rimLightColor,
    activeStageConfig.optics.rimLightIntensity
  );
  rimLight.position.set(-2.6, 2.2, -2.8);
  scene.add(rimLight);

  // Internal 4000K bulb point light casting soft warmth onto base rim & tabletop
  const internalLight = new THREE.PointLight(
    activeStageConfig.lighting.internalLightColor,
    activeStageConfig.optics.internalLightIntensity,
    5.5,
    1.7
  );
  internalLight.position.set(0, 0.08, 0);
  scene.add(internalLight);

  // Shared live CanvasTextures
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
    'rgba(255, 224, 180, 0.42)',
    'rgba(255, 212, 160, 0.14)',
    'rgba(255, 200, 140, 0)',
    256
  );
  const shadowTex = createRadialGlowTexture(
    'rgba(10, 8, 6, 0.62)',
    'rgba(10, 8, 6, 0.25)',
    'rgba(10, 8, 6, 0)',
    256
  );

  const tableSurface = new THREE.Mesh(
    new THREE.CircleGeometry(3.8, 64),
    new THREE.MeshStandardMaterial({
      color: 0x241f1b,
      roughness: 0.92,
      metalness: 0.04,
      transparent: true,
      opacity: 0.52,
    })
  );
  tableSurface.rotation.x = -Math.PI / 2;
  tableGroup.add(tableSurface);

  const spillDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(3.1, 3.1),
    new THREE.MeshBasicMaterial({
      map: spillTex,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      opacity: 0.62,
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
  const outerShellMat = new THREE.MeshStandardMaterial({
    map: cylTexture,
    emissiveMap: cylTexture,
    emissive: new THREE.Color(hexToInt(activeStageConfig.optics.emissiveHex, 0xffffff)),
    emissiveIntensity: activeStageConfig.optics.emissiveIntensity,
    roughness: 0.56,
    metalness: 0.0,
  });

  const innerShellMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.optics.filamentHex, 0xfff0d6),
    emissive: new THREE.Color(hexToInt(activeStageConfig.optics.backlightHex, 0xffe9c4)),
    emissiveIntensity: 0.85,
    roughness: 0.65,
    side: THREE.BackSide,
  });

  const innerDiffuserMat = new THREE.MeshBasicMaterial({
    color: hexToInt(activeStageConfig.optics.backlightHex, 0xfff4df),
  });

  const topRimMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.cylinder.topRimColorHex, 0xfff5e4),
    emissive: new THREE.Color(hexToInt(activeStageConfig.cylinder.topRimEmissiveHex, 0xffefd6)),
    emissiveIntensity: activeStageConfig.cylinder.topRimEmissiveIntensity,
    roughness: 0.36,
    metalness: 0.0,
  });

  const bottomSkirtMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.cylinder.topRimColorHex, 0xf2e4cd),
    emissive: new THREE.Color(hexToInt(activeStageConfig.cylinder.topRimEmissiveHex, 0xffefd6)),
    emissiveIntensity: activeStageConfig.cylinder.topRimEmissiveIntensity * 0.72,
    roughness: 0.44,
    metalness: 0.0,
  });

  const baseMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.cylinder.baseColorHex, 0x221f1c),
    roughness: activeStageConfig.cylinder.baseRoughness,
    metalness: 0.08,
  });

  const seatGlowMat = new THREE.MeshBasicMaterial({
    color: hexToInt(activeStageConfig.optics.backlightHex, 0xffebd0),
    transparent: true,
    opacity: 0.36,
  });

  const cordMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.cylinder.cordColorHex, 0x171513),
    roughness: 0.72,
    metalness: 0.12,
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
        new THREE.CylinderGeometry(cylR + 0.0025, cylR + 0.0035, skirtH, 96, 1, true),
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
  // Shared Framed Light Plaque Materials (kept alive across geometry-only rebuilds)
  // ---------------------------------------------------------------------------
  const ivoryOuterMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.flatFrame.frameColorHex, 0xf4ead9),
    emissive: new THREE.Color(hexToInt(activeStageConfig.flatFrame.frameEmissiveHex, 0xffeed3)),
    emissiveIntensity: activeStageConfig.flatFrame.frameEmissiveIntensity,
    roughness: activeStageConfig.flatFrame.frameRoughness,
    metalness: 0.0,
  });

  const ivoryStepMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.flatFrame.frameStepColorHex, 0xf7efe0),
    emissive: new THREE.Color(hexToInt(activeStageConfig.flatFrame.frameEmissiveHex, 0xfff0d8)),
    emissiveIntensity: clamp(activeStageConfig.flatFrame.frameEmissiveIntensity + 0.14, 0, 2.2),
    roughness: clamp(activeStageConfig.flatFrame.frameRoughness - 0.04, 0.05, 1),
    metalness: 0.0,
  });

  const backHousingMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.flatFrame.frameBackColorHex, 0xe9dec9),
    emissive: new THREE.Color(hexToInt(activeStageConfig.flatFrame.frameEmissiveHex, 0xffeacc)),
    emissiveIntensity: clamp(activeStageConfig.flatFrame.frameEmissiveIntensity * 0.86, 0, 1.8),
    roughness: clamp(activeStageConfig.flatFrame.frameRoughness + 0.08, 0.05, 1),
    metalness: 0.0,
  });

  const rearGlowMat = new THREE.MeshBasicMaterial({
    color: hexToInt(activeStageConfig.flatFrame.frameStepColorHex, 0xf7e7cc),
  });

  const plaqueFaceMat = new THREE.MeshStandardMaterial({
    map: plaqueTexture,
    emissiveMap: plaqueTexture,
    emissive: new THREE.Color(hexToInt(activeStageConfig.optics.emissiveHex, 0xffffff)),
    emissiveIntensity: activeStageConfig.optics.emissiveIntensity,
    roughness: 0.5,
    metalness: 0.0,
  });

  const footMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.flatFrame.footColorHex, 0x2a2623),
    roughness: activeStageConfig.flatFrame.footRoughness,
    metalness: 0.08,
  });

  const rearCordMat = new THREE.MeshStandardMaterial({
    color: hexToInt(activeStageConfig.flatFrame.cordColorHex, 0x171513),
    roughness: 0.74,
    metalness: 0.1,
  });

  function rebuildPlaqueTexture() {
    plaqueTexture.dispose();
    plaqueTexture = new THREE.CanvasTexture(texEngine.plaqueCanvas);
    plaqueTexture.colorSpace = THREE.SRGBColorSpace;
    plaqueTexture.wrapS = THREE.ClampToEdgeWrapping;
    plaqueTexture.wrapT = THREE.ClampToEdgeWrapping;
    plaqueTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
    plaqueFaceMat.map = plaqueTexture;
    plaqueFaceMat.emissiveMap = plaqueTexture;
    plaqueFaceMat.needsUpdate = true;
  }

  // ---------------------------------------------------------------------------
  // Framed Light Plaque Group (live geometry rebuild only on flip / dim change)
  // ---------------------------------------------------------------------------
  const plaqueGroup = new THREE.Group();
  plaqueGroup.visible = false;
  scene.add(plaqueGroup);
  let builtPlaqueOrientation = null;
  let builtPlaqueDimKey = null;
  let plaqueFloorY = -0.82;
  let plaqueOuterWidthUnit = 1.27;

  function buildPlaqueMesh(orientation, liveCfg = activeStageConfig) {
    disposeGroupGeometries(plaqueGroup);
    builtPlaqueOrientation = orientation;
    builtPlaqueDimKey = getPlaqueDimKey(liveCfg, orientation);

    const pDim = liveCfg.dimensions.plaque;
    const face = orientation === 'landscape' ? pDim.landscape : pDim.portrait;
    const ratios = pDim.steppedFrameRatios;

    const faceW = face.widthMm * MM_TO_UNIT;
    const faceH = face.heightMm * MM_TO_UNIT;
    const shortEdge = Math.min(faceW, faceH);
    const outerB = shortEdge * ratios.outerBorder;
    const innerStep = Math.min(outerB * 0.85, shortEdge * ratios.innerStep);
    const depth = pDim.depthMm * MM_TO_UNIT;
    const outerW = faceW + outerB * 2;
    const outerH = faceH + outerB * 2;
    const footH = pDim.foot.heightMm * MM_TO_UNIT;
    const footW = pDim.foot.widthMm * MM_TO_UNIT;
    const footD = pDim.foot.depthMm * MM_TO_UNIT;

    const frameCenterY = 0.02;
    plaqueFloorY = frameCenterY - outerH / 2 - footH * 0.42;
    plaqueOuterWidthUnit = outerW;

    const addFrameRing = (innerW, innerH, borderW, ringDepth, zFront, mat) => {
      const safeBorder = Math.max(0.004, borderW);
      const safeDepth = Math.max(0.01, ringDepth);
      const zCenter = zFront - safeDepth / 2;
      const totalW = innerW + safeBorder * 2;
      // Top & bottom bars
      const tbGeo = new THREE.BoxGeometry(totalW, safeBorder, safeDepth);
      const topBar = new THREE.Mesh(tbGeo, mat);
      topBar.position.set(0, frameCenterY + innerH / 2 + safeBorder / 2, zCenter);
      plaqueGroup.add(topBar);

      const botBar = new THREE.Mesh(tbGeo, mat);
      botBar.position.set(0, frameCenterY - innerH / 2 - safeBorder / 2, zCenter);
      plaqueGroup.add(botBar);

      // Left & right bars
      const lrGeo = new THREE.BoxGeometry(safeBorder, innerH, safeDepth);
      const leftBar = new THREE.Mesh(lrGeo, mat);
      leftBar.position.set(-(innerW / 2 + safeBorder / 2), frameCenterY, zCenter);
      plaqueGroup.add(leftBar);

      const rightBar = new THREE.Mesh(lrGeo, mat);
      rightBar.position.set(innerW / 2 + safeBorder / 2, frameCenterY, zCenter);
      plaqueGroup.add(rightBar);
    };

    const frontZ = depth / 2;
    const outerRingW = outerB - innerStep;

    // Outer stepped gallery border (proud front edge)
    addFrameRing(
      faceW + innerStep * 2,
      faceH + innerStep * 2,
      outerRingW,
      depth * ratios.outerDepth,
      frontZ,
      ivoryOuterMat
    );

    // Inner recessed bevel step surrounding the glowing photo panel
    addFrameRing(
      faceW,
      faceH,
      innerStep + 0.002,
      depth * ratios.midStepDepth,
      frontZ - depth * 0.24,
      ivoryStepMat
    );

    // Glowing translucent 4000K photo face
    const faceZ = frontZ - depth * ratios.faceRecessOffset;
    const faceMesh = new THREE.Mesh(new THREE.PlaneGeometry(faceW, faceH), plaqueFaceMat);
    faceMesh.position.set(0, frameCenterY, faceZ);
    plaqueGroup.add(faceMesh);

    // Glowing enclosed backlight box behind the photo face (clean soft ivory back when orbited 180°)
    const backBoxDepth = depth * 0.55;
    const backBox = new THREE.Mesh(
      new THREE.BoxGeometry(outerW - 0.006, outerH - 0.006, backBoxDepth),
      backHousingMat
    );
    backBox.position.set(0, frameCenterY, -frontZ + backBoxDepth / 2);
    plaqueGroup.add(backBox);

    // Soft warm rear ambient panel inset on the back
    const rearGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(faceW * 0.88, faceH * 0.88),
      rearGlowMat
    );
    rearGlow.rotation.y = Math.PI;
    rearGlow.position.set(0, frameCenterY, -frontZ - 0.001);
    plaqueGroup.add(rearGlow);

    // Subtle dark rear USB stub centered near bottom edge of plaque back
    const plaquePlug = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.045), rearCordMat);
    plaquePlug.position.set(0, frameCenterY - outerH / 2 + 0.06, -frontZ - 0.02);
    plaqueGroup.add(plaquePlug);

    // Two matte tabletop stand feet gripping the bottom frame rail
    const footOffsetX = outerW * (0.5 - pDim.foot.insetRatio);
    const baseFootGeo = new THREE.BoxGeometry(footW, footH * 0.52, footD);
    const cheekH = footH * 0.85;
    const cheekT = 0.028;
    const frontCheekGeo = new THREE.BoxGeometry(footW, cheekH, cheekT);
    const backCheekGeo = new THREE.BoxGeometry(footW, cheekH * 1.15, cheekT);

    for (const sign of [-1, 1]) {
      const foot = new THREE.Group();
      const baseFoot = new THREE.Mesh(baseFootGeo, footMat);
      baseFoot.position.y = plaqueFloorY + footH * 0.26;
      foot.add(baseFoot);

      const frontCheek = new THREE.Mesh(frontCheekGeo, footMat);
      frontCheek.position.set(0, plaqueFloorY + footH * 0.52 + cheekH * 0.42, depth / 2 + cheekT * 0.46);
      foot.add(frontCheek);

      const backCheek = new THREE.Mesh(backCheekGeo, footMat);
      backCheek.position.set(0, plaqueFloorY + footH * 0.52 + cheekH * 0.5, -(depth / 2 + cheekT * 0.46));
      foot.add(backCheek);

      foot.position.x = sign * footOffsetX;
      plaqueGroup.add(foot);
    }
  }

  function syncLightingAndMaterials(liveCfg) {
    const opt = liveCfg.optics;
    const cyl = liveCfg.cylinder;
    const frm = liveCfg.flatFrame;
    const isSolidRear = cyl.rearWallMode === 'solid';

    // Renderer tone mapping exposure
    renderer.toneMappingExposure = opt.toneMappingExposure;

    // Scene & internal 4000K lights
    ambientLight.color.setHex(hexToInt(opt.ambientLightHex, 0xeadfce));
    ambientLight.intensity = opt.ambientLightIntensity;
    keyLight.color.setHex(hexToInt(opt.keyLightHex, 0xfff6e9));
    keyLight.intensity = opt.keyLightIntensity;
    rimLight.color.setHex(hexToInt(opt.rimLightHex, 0xd9e0eb));
    rimLight.intensity = opt.rimLightIntensity;
    internalLight.color.setHex(hexToInt(opt.internalLightHex, 0xfff1dc));

    // Cylinder shell, rim, skirt & puck base materials
    const emissiveHexInt = hexToInt(opt.emissiveHex, 0xffffff);
    outerShellMat.emissive.setHex(emissiveHexInt);
    outerShellMat.emissiveIntensity = opt.emissiveIntensity;

    innerShellMat.color.setHex(hexToInt(opt.filamentHex, 0xfff0d6));
    innerShellMat.emissive.setHex(hexToInt(opt.backlightHex, 0xffe9c4));
    innerShellMat.emissiveIntensity = isSolidRear ? 0.52 : 0.85;
    innerDiffuserMat.color.setHex(hexToInt(opt.backlightHex, 0xfff4df));

    const topRimColorInt = hexToInt(cyl.topRimColorHex, 0xfff5e4);
    const topRimEmissiveInt = hexToInt(cyl.topRimEmissiveHex, 0xffefd6);
    topRimMat.color.setHex(topRimColorInt);
    topRimMat.emissive.setHex(topRimEmissiveInt);
    topRimMat.emissiveIntensity = isSolidRear
      ? cyl.topRimEmissiveIntensity * 0.45
      : cyl.topRimEmissiveIntensity;

    bottomSkirtMat.color.setHex(isSolidRear ? 0x2e2822 : topRimColorInt);
    bottomSkirtMat.emissive.setHex(topRimEmissiveInt);
    bottomSkirtMat.emissiveIntensity = isSolidRear
      ? 0.08
      : cyl.topRimEmissiveIntensity * 0.72;

    baseMat.color.setHex(hexToInt(cyl.baseColorHex, 0x221f1c));
    baseMat.roughness = cyl.baseRoughness;
    seatGlowMat.color.setHex(hexToInt(opt.backlightHex, 0xffebd0));
    seatGlowMat.opacity = isSolidRear ? 0.14 : 0.36;
    cordMat.color.setHex(hexToInt(cyl.cordColorHex, 0x171513));

    // Plaque face, stepped ivory frame & tabletop feet materials
    plaqueFaceMat.emissive.setHex(emissiveHexInt);
    plaqueFaceMat.emissiveIntensity = opt.emissiveIntensity;

    const frameEmissiveInt = hexToInt(frm.frameEmissiveHex, 0xffeed3);
    ivoryOuterMat.color.setHex(hexToInt(frm.frameColorHex, 0xf4ead9));
    ivoryOuterMat.emissive.setHex(frameEmissiveInt);
    ivoryOuterMat.emissiveIntensity = frm.frameEmissiveIntensity;
    ivoryOuterMat.roughness = frm.frameRoughness;

    ivoryStepMat.color.setHex(hexToInt(frm.frameStepColorHex, 0xf7efe0));
    ivoryStepMat.emissive.setHex(frameEmissiveInt);
    ivoryStepMat.emissiveIntensity = clamp(frm.frameEmissiveIntensity + 0.14, 0, 2.2);
    ivoryStepMat.roughness = clamp(frm.frameRoughness - 0.04, 0.05, 1);

    backHousingMat.color.setHex(hexToInt(frm.frameBackColorHex, 0xe9dec9));
    backHousingMat.emissive.setHex(frameEmissiveInt);
    backHousingMat.emissiveIntensity = clamp(frm.frameEmissiveIntensity * 0.86, 0, 1.8);
    backHousingMat.roughness = clamp(frm.frameRoughness + 0.08, 0.05, 1);

    rearGlowMat.color.setHex(hexToInt(frm.frameStepColorHex, 0xf7e7cc));

    footMat.color.setHex(hexToInt(frm.footColorHex, 0x2a2623));
    footMat.roughness = frm.footRoughness;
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
      // On compact mobile top stages, pull back subtly & shift lamp up so the puck base clears the bottom pill CTA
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
    const baseIntensity = activeStageConfig.optics.internalLightIntensity;
    if (productId === 'frame-1') {
      tableGroup.position.y = plaqueFloorY;
      const widthScale = clamp(plaqueOuterWidthUnit / 1.27, 0.7, 1.8);
      const sx = orientation === 'landscape' ? Math.max(1.18, widthScale * 1.04) : widthScale * 1.04;
      spillDisc.scale.set(sx, 0.72, 1);
      spillDisc.material.opacity = 0.62;
      contactShadow.scale.set(sx * 0.96, 0.42, 1);
      internalLight.position.set(0, 0.04, 0.42);
      internalLight.intensity = baseIntensity * 0.6875; // 1.65 when default 2.4
    } else {
      tableGroup.position.y = cylFloorY;
      spillDisc.scale.set(cylBaseScale, cylBaseScale, 1);
      spillDisc.material.opacity = activeStageConfig.cylinder.rearWallMode === 'solid' ? 0.44 : 0.62;
      contactShadow.scale.set(0.88 * cylBaseScale, 0.88 * cylBaseScale, 1);
      internalLight.position.set(0, 0.1, 0);
      internalLight.intensity = baseIntensity;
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

    // 1. Rebuild Beer-Lambert 4000K optical LUT
    rebuildOpticalLut(liveCfg);

    // 2. Update exposure, 4000K lights, and all cylinder/plaque materials in place
    syncLightingAndMaterials(liveCfg);

    // 3. Rebuild cylinder geometry ONLY if cylinder/base dimensions changed
    if (getCylinderDimKey(liveCfg) !== builtCylDimKey) {
      buildCylinderMesh(liveCfg);
    }

    // 4. Rebuild plaque geometry ONLY if already built (or active) AND dimensions changed
    const targetState = stateOverride || lastState;
    const activeOrientation = targetState?.orientation || builtPlaqueOrientation || 'portrait';
    const shouldCheckPlaque =
      targetState?.productId === 'frame-1' || builtPlaqueOrientation !== null;
    if (shouldCheckPlaque && getPlaqueDimKey(liveCfg, activeOrientation) !== builtPlaqueDimKey) {
      buildPlaqueMesh(activeOrientation, liveCfg);
    }

    // 5. Re-anchor tabletop & internal light WITHOUT touching `camState`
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
          buildPlaqueMesh(state.orientation, activeStageConfig);
        }
        plaqueTexture.needsUpdate = true;
        cylGroup.visible = false;
        plaqueGroup.visible = true;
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
        plaqueGroup.visible = false;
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
      disposeGroupGeometries(plaqueGroup);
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
        ivoryOuterMat,
        ivoryStepMat,
        backHousingMat,
        rearGlowMat,
        plaqueFaceMat,
        footMat,
        rearCordMat,
      ]) {
        mat.dispose();
      }
      cylTexture.dispose();
      plaqueTexture.dispose();
      spillTex.dispose();
      shadowTex.dispose();
      renderer.dispose();
    },
  };
}
