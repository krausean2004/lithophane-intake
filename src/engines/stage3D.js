import * as THREE from 'three';
import { getStudioDisplayConfig } from '../config/studioDisplayConfig.js';
import { clamp, normalizeAngleDeg } from './cropPhysics.js';
import { createLitTextureEngine } from './litTextureEngine.js';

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

function disposeObjectGroup(group) {
  group.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      const mats = Array.isArray(child.material) ? child.material : [child.material];
      mats.forEach((m) => m.dispose());
    }
  });
  group.clear();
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
      const isLand = lastState.orientation === 'landscape';
      const aspect = isLand ? 4 / 3 : 3 / 4;
      const maxH = H * 0.62;
      const maxW = W * 0.64;
      let fw = maxH * aspect;
      let fh = maxH;
      if (fw > maxW) {
        fw = maxW;
        fh = fw / aspect;
      }
      const pad = Math.min(fw, fh) * 0.085;
      const fx = (W - fw) / 2;
      const fy = (H - fh) / 2 - H * 0.02;

      // Stepped ivory frame
      ctx.fillStyle = '#efe2cc';
      ctx.beginPath();
      ctx.roundRect(fx - pad, fy - pad, fw + pad * 2, fh + pad * 2, 10);
      ctx.fill();
      ctx.strokeStyle = 'rgba(90, 72, 52, 0.32)';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Matte charcoal feet
      const footW = fw * 0.14;
      const footH = pad * 0.7;
      ctx.fillStyle = '#25211e';
      ctx.fillRect(fx + fw * 0.16, fy + fh + pad * 0.85, footW, footH);
      ctx.fillRect(fx + fw * 0.7, fy + fh + pad * 0.85, footW, footH);

      ctx.drawImage(texEngine.plaqueCanvas, fx, fy, fw, fh);
    } else {
      const ch = H * 0.6;
      const cw = ch * (90 / 140);
      const cx = (W - cw) / 2;
      const cy = (H - ch) / 2 - H * 0.02;

      // Matte base
      ctx.fillStyle = '#211e1b';
      ctx.beginPath();
      ctx.roundRect(cx - cw * 0.06, cy + ch - 4, cw * 1.12, ch * 0.14, 12);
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
      ctx.strokeStyle = 'rgba(255, 248, 232, 0.9)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.ellipse(cx + cw / 2, cy + 4, cw / 2, 10, 0, 0, Math.PI * 2);
      ctx.stroke();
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

  return {
    isWebGL: false,
    updateFromState(state) {
      lastState = state;
      if (state.productId === 'frame-1') {
        texEngine.updatePlaqueTexture(state);
      } else {
        texEngine.updateCylinderTexture(state);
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
    refreshDisplayConfig(state) {
      if (state) this.updateFromState(state);
    },
    dispose() {
      ro.disconnect();
    },
  };
}

/**
 * Interactive locked-4000K Three.js 3D keepsake stage.
 * - Cylinder lamp: 90×140 mm, `rotation.y = Math.PI` (Front 0°, rear USB cord 180°),
 *   continuous 360° glowing top rim, matte dark puck base, internal 4000K light & tabletop spill.
 * - Framed Light Plaque: 108×144 mm portrait / 144×108 mm landscape, integrated stepped ivory
 *   frame, matte charcoal feet, live mesh rebuild on orientation flip.
 * - Smooth damped drag-to-orbit + gentle wheel zoom & 2-finger pinch zoom on the 3D canvas ONLY.
 * - Automatic 2D fallback canvas if WebGL is unavailable.
 *
 * @param {HTMLElement} hostEl
 * @param {{ onFirstOrbit?: () => void }} [options]
 */
export function createStage3D(hostEl, options = {}) {
  const { onFirstOrbit } = options;
  const config = getStudioDisplayConfig();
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
  renderer.toneMappingExposure = 1.02;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.className = 'stage-canvas';
  hostEl.innerHTML = '';
  hostEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(config.camera.fovDeg, 1, 0.1, 40);

  // Subtle balanced evening gallery lighting complementing the always-lit 4000K keepsake
  const ambientLight = new THREE.AmbientLight(
    config.lighting.ambientLightColor,
    config.lighting.ambientLightIntensity
  );
  scene.add(ambientLight);

  const keyLight = new THREE.DirectionalLight(
    config.lighting.keyLightColor,
    config.lighting.keyLightIntensity
  );
  keyLight.position.set(2.4, 3.6, 3.2);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(
    config.lighting.rimLightColor,
    config.lighting.rimLightIntensity
  );
  rimLight.position.set(-2.6, 2.2, -2.8);
  scene.add(rimLight);

  // Internal 4000K bulb point light casting soft warmth onto base rim & tabletop
  const internalLight = new THREE.PointLight(
    config.lighting.internalLightColor,
    config.lighting.internalLightIntensity,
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

  function rebuildPlaqueTexture() {
    plaqueTexture.dispose();
    plaqueTexture = new THREE.CanvasTexture(texEngine.plaqueCanvas);
    plaqueTexture.colorSpace = THREE.SRGBColorSpace;
    plaqueTexture.wrapS = THREE.ClampToEdgeWrapping;
    plaqueTexture.wrapT = THREE.ClampToEdgeWrapping;
    plaqueTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
  }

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
  // Cylinder Lamp Group (90×140 mm proportions, Front = 0°, Rear USB cord = 180°)
  // ---------------------------------------------------------------------------
  const cylGroup = new THREE.Group();
  const cDim = config.dimensions.cylinder;
  const cylR = cDim.radiusMm * MM_TO_UNIT; // 0.45
  const cylH = cDim.heightMm * MM_TO_UNIT; // 1.40
  const wallT = cDim.wallThicknessMm * MM_TO_UNIT; // 0.034
  const baseR = (cDim.baseDiameterMm / 2) * MM_TO_UNIT; // 0.495
  const baseH = cDim.baseHeightMm * MM_TO_UNIT; // 0.18
  const cylFloorY = -(cylH + baseH) / 2;
  const shellCenterY = cylFloorY + baseH + cylH / 2 - 0.01;

  // Outer backlit cylinder shell (`rotation.y = Math.PI` puts u=0.5 at world +Z Front 0°, u=0/1 at -Z Rear 180°)
  const outerShellMat = new THREE.MeshStandardMaterial({
    map: cylTexture,
    emissiveMap: cylTexture,
    emissive: new THREE.Color(0xffffff),
    emissiveIntensity: config.lighting.emissiveIntensity,
    roughness: 0.56,
    metalness: 0.0,
  });
  const outerShell = new THREE.Mesh(
    new THREE.CylinderGeometry(cylR, cylR, cylH, 112, 1, true),
    outerShellMat
  );
  outerShell.rotation.y = Math.PI;
  outerShell.position.y = shellCenterY;
  cylGroup.add(outerShell);

  // Inner luminous translucent wall visible when orbiting high to look into the open top
  const innerShell = new THREE.Mesh(
    new THREE.CylinderGeometry(cylR - wallT, cylR - wallT, cylH - 0.01, 72, 1, true),
    new THREE.MeshStandardMaterial({
      color: 0xfff0d6,
      emissive: new THREE.Color(0xffe9c4),
      emissiveIntensity: 0.85,
      roughness: 0.65,
      side: THREE.BackSide,
    })
  );
  innerShell.position.y = shellCenterY;
  cylGroup.add(innerShell);

  // Soft warm glowing inner diffuser disc at the bottom of the hollow cylinder
  const innerDiffuser = new THREE.Mesh(
    new THREE.CircleGeometry(cylR - wallT + 0.004, 56),
    new THREE.MeshBasicMaterial({ color: 0xfff4df })
  );
  innerDiffuser.rotation.x = -Math.PI / 2;
  innerDiffuser.position.y = cylFloorY + baseH + 0.02;
  cylGroup.add(innerDiffuser);

  // Continuous 360° glowing top rim (flat ring + smooth rounded bead)
  const topRimY = shellCenterY + cylH / 2;
  const topRimMat = new THREE.MeshStandardMaterial({
    color: config.lighting.topRimColor,
    emissive: new THREE.Color(config.lighting.topRimEmissive),
    emissiveIntensity: config.lighting.topRimEmissiveIntensity,
    roughness: 0.36,
    metalness: 0.0,
  });
  const topRimRing = new THREE.Mesh(
    new THREE.TorusGeometry(cylR - wallT * 0.5, wallT * 0.56, 18, 112),
    topRimMat
  );
  topRimRing.rotation.x = Math.PI / 2;
  topRimRing.position.y = topRimY;
  cylGroup.add(topRimRing);

  // Matte dark chamfered puck base (LatheGeometry)
  const baseProfile = [
    new THREE.Vector2(0.001, 0),
    new THREE.Vector2(baseR - 0.02, 0),
    new THREE.Vector2(baseR, 0.018),
    new THREE.Vector2(baseR, baseH - 0.028),
    new THREE.Vector2(baseR - 0.022, baseH),
    new THREE.Vector2(cylR + 0.01, baseH),
    new THREE.Vector2(cylR + 0.004, baseH - 0.018),
    new THREE.Vector2(0.001, baseH - 0.018),
  ];
  const baseMesh = new THREE.Mesh(
    new THREE.LatheGeometry(baseProfile, 96),
    new THREE.MeshStandardMaterial({
      color: config.lighting.baseColor,
      roughness: config.lighting.baseRoughness,
      metalness: 0.08,
    })
  );
  baseMesh.position.y = cylFloorY;
  cylGroup.add(baseMesh);

  // Subtle warm light catch ring right around the shell-to-base seat
  const seatGlowRing = new THREE.Mesh(
    new THREE.RingGeometry(cylR - 0.002, cylR + 0.024, 96),
    new THREE.MeshBasicMaterial({
      color: 0xffebd0,
      transparent: true,
      opacity: 0.36,
    })
  );
  seatGlowRing.rotation.x = -Math.PI / 2;
  seatGlowRing.position.y = cylFloorY + baseH + 0.002;
  cylGroup.add(seatGlowRing);

  // Rear USB power cord strictly at 180° (world -Z)
  const cordMat = new THREE.MeshStandardMaterial({
    color: config.lighting.cordColor,
    roughness: 0.72,
    metalness: 0.12,
  });
  const grommet = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.065, 16), cordMat);
  grommet.rotation.x = Math.PI / 2;
  grommet.position.set(0, cylFloorY + baseH * 0.42, -(baseR + 0.022));
  cylGroup.add(grommet);

  const cordCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, cylFloorY + baseH * 0.42, -(baseR + 0.045)),
    new THREE.Vector3(0, cylFloorY + 0.038, -(baseR + 0.16)),
    new THREE.Vector3(0.04, cylFloorY + 0.014, -(baseR + 0.44)),
    new THREE.Vector3(0.22, cylFloorY + 0.013, -(baseR + 0.85)),
    new THREE.Vector3(0.56, cylFloorY + 0.013, -(baseR + 1.25)),
  ]);
  const cordMesh = new THREE.Mesh(new THREE.TubeGeometry(cordCurve, 32, 0.013, 10, false), cordMat);
  cylGroup.add(cordMesh);

  scene.add(cylGroup);

  // ---------------------------------------------------------------------------
  // Framed Light Plaque Group (live mesh rebuild on portrait <-> landscape flip)
  // ---------------------------------------------------------------------------
  const plaqueGroup = new THREE.Group();
  plaqueGroup.visible = false;
  scene.add(plaqueGroup);
  let builtPlaqueOrientation = null;
  let plaqueFloorY = -0.82;

  function buildPlaqueMesh(orientation) {
    disposeObjectGroup(plaqueGroup);
    builtPlaqueOrientation = orientation;

    const liveCfg = getStudioDisplayConfig();
    const pDim = liveCfg.dimensions.plaque;
    const face = orientation === 'landscape' ? pDim.landscape : pDim.portrait;
    const ratios = pDim.steppedFrameRatios;

    const faceW = face.widthMm * MM_TO_UNIT;
    const faceH = face.heightMm * MM_TO_UNIT;
    const shortEdge = Math.min(faceW, faceH);
    const outerB = shortEdge * ratios.outerBorder;
    const innerStep = shortEdge * ratios.innerStep;
    const depth = pDim.depthMm * MM_TO_UNIT;
    const outerW = faceW + outerB * 2;
    const outerH = faceH + outerB * 2;
    const footH = pDim.foot.heightMm * MM_TO_UNIT;
    const footW = pDim.foot.widthMm * MM_TO_UNIT;
    const footD = pDim.foot.depthMm * MM_TO_UNIT;

    const frameCenterY = 0.02;
    plaqueFloorY = frameCenterY - outerH / 2 - footH * 0.42;

    const ivoryOuterMat = new THREE.MeshStandardMaterial({
      color: config.lighting.frameIvoryColor,
      emissive: new THREE.Color(config.lighting.frameIvoryEmissive),
      emissiveIntensity: config.lighting.frameIvoryEmissiveIntensity,
      roughness: 0.48,
      metalness: 0.0,
    });

    const ivoryStepMat = new THREE.MeshStandardMaterial({
      color: 0xf7efe0,
      emissive: new THREE.Color(0xfff0d8),
      emissiveIntensity: config.lighting.frameIvoryEmissiveIntensity + 0.14,
      roughness: 0.44,
      metalness: 0.0,
    });

    const backHousingMat = new THREE.MeshStandardMaterial({
      color: 0xe9dec9,
      emissive: new THREE.Color(0xffeacc),
      emissiveIntensity: 0.24,
      roughness: 0.56,
      metalness: 0.0,
    });

    const footMat = new THREE.MeshStandardMaterial({
      color: config.lighting.plaqueFootColor,
      roughness: 0.78,
      metalness: 0.08,
    });

    const addFrameRing = (innerW, innerH, borderW, ringDepth, zFront, mat) => {
      const zCenter = zFront - ringDepth / 2;
      const totalW = innerW + borderW * 2;
      // Top & bottom bars
      const tbGeo = new THREE.BoxGeometry(totalW, borderW, ringDepth);
      const topBar = new THREE.Mesh(tbGeo, mat);
      topBar.position.set(0, frameCenterY + innerH / 2 + borderW / 2, zCenter);
      plaqueGroup.add(topBar);

      const botBar = new THREE.Mesh(tbGeo.clone(), mat);
      botBar.position.set(0, frameCenterY - innerH / 2 - borderW / 2, zCenter);
      plaqueGroup.add(botBar);

      // Left & right bars
      const lrGeo = new THREE.BoxGeometry(borderW, innerH, ringDepth);
      const leftBar = new THREE.Mesh(lrGeo, mat);
      leftBar.position.set(-(innerW / 2 + borderW / 2), frameCenterY, zCenter);
      plaqueGroup.add(leftBar);

      const rightBar = new THREE.Mesh(lrGeo.clone(), mat);
      rightBar.position.set(innerW / 2 + borderW / 2, frameCenterY, zCenter);
      plaqueGroup.add(rightBar);
    };

    const frontZ = depth / 2;
    const outerRingW = outerB - innerStep;

    // Outer stepped gallery border (proud front edge)
    addFrameRing(faceW + innerStep * 2, faceH + innerStep * 2, outerRingW, depth * ratios.outerDepth, frontZ, ivoryOuterMat);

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
    const faceMat = new THREE.MeshStandardMaterial({
      map: plaqueTexture,
      emissiveMap: plaqueTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: liveCfg.lighting.emissiveIntensity,
      roughness: 0.5,
      metalness: 0.0,
    });
    const faceMesh = new THREE.Mesh(new THREE.PlaneGeometry(faceW, faceH), faceMat);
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
      new THREE.MeshBasicMaterial({ color: 0xf7e7cc })
    );
    rearGlow.rotation.y = Math.PI;
    rearGlow.position.set(0, frameCenterY, -frontZ - 0.001);
    plaqueGroup.add(rearGlow);

    // Subtle dark rear USB stub centered near bottom edge of plaque back
    const rearCordMat = new THREE.MeshStandardMaterial({
      color: config.lighting.cordColor,
      roughness: 0.74,
      metalness: 0.1,
    });
    const plaquePlug = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.04, 0.045), rearCordMat);
    plaquePlug.position.set(0, frameCenterY - outerH / 2 + 0.06, -frontZ - 0.02);
    plaqueGroup.add(plaquePlug);

    // Two matte charcoal tabletop stand feet gripping the bottom frame rail
    const footOffsetX = outerW * (0.5 - pDim.foot.insetRatio);
    for (const sign of [-1, 1]) {
      const foot = new THREE.Group();
      const baseFoot = new THREE.Mesh(new THREE.BoxGeometry(footW, footH * 0.52, footD), footMat);
      baseFoot.position.y = plaqueFloorY + footH * 0.26;
      foot.add(baseFoot);

      // Front & back cradle cheeks hugging the stepped frame cleanly
      const cheekH = footH * 0.85;
      const cheekT = 0.028;
      const frontCheek = new THREE.Mesh(new THREE.BoxGeometry(footW, cheekH, cheekT), footMat);
      frontCheek.position.set(0, plaqueFloorY + footH * 0.52 + cheekH * 0.42, depth / 2 + cheekT * 0.46);
      foot.add(frontCheek);

      const backCheek = new THREE.Mesh(new THREE.BoxGeometry(footW, cheekH * 1.15, cheekT), footMat);
      backCheek.position.set(0, plaqueFloorY + footH * 0.52 + cheekH * 0.5, -(depth / 2 + cheekT * 0.46));
      foot.add(backCheek);

      foot.position.x = sign * footOffsetX;
      plaqueGroup.add(foot);
    }
  }

  // ---------------------------------------------------------------------------
  // Damped Spherical Camera Orbit + Wheel Zoom + 2-Finger Pinch (3D canvas ONLY)
  // ---------------------------------------------------------------------------
  const camState = {
    theta: config.camera.cylinder.defaultThetaDeg * DEG2RAD,
    targetTheta: config.camera.cylinder.defaultThetaDeg * DEG2RAD,
    phi: config.camera.cylinder.defaultPhiDeg * DEG2RAD,
    targetPhi: config.camera.cylinder.defaultPhiDeg * DEG2RAD,
    radius: config.camera.cylinder.radius,
    targetRadius: config.camera.cylinder.radius,
    minRadius: config.camera.cylinder.minRadius,
    maxRadius: config.camera.cylinder.maxRadius,
    targetY: config.camera.cylinder.targetY,
    currentTargetY: config.camera.cylinder.targetY,
  };

  let currentProductId = 'lamp-1';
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
    let d = ((toRad - fromRad + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    return d;
  }

  function swingCameraTo(deg, phiDeg) {
    const desiredRad = normalizeAngleDeg(deg) * DEG2RAD;
    const delta = shortestAngleDeltaRad(camState.targetTheta, desiredRad);
    camState.targetTheta += delta;
    if (Number.isFinite(phiDeg)) {
      camState.targetPhi = clamp(phiDeg, config.camera.minPhiDeg, config.camera.maxPhiDeg) * DEG2RAD;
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
    const preset =
      productId === 'frame-1'
        ? orientation === 'landscape'
          ? config.camera.plaqueLandscape
          : config.camera.plaquePortrait
        : config.camera.cylinder;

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
        config.camera.minPhiDeg * DEG2RAD,
        config.camera.maxPhiDeg * DEG2RAD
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

    const k = config.camera.damping;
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
    if (productId === 'frame-1') {
      tableGroup.position.y = plaqueFloorY;
      const sx = orientation === 'landscape' ? 1.32 : 1.04;
      spillDisc.scale.set(sx, 0.72, 1);
      contactShadow.scale.set(sx * 0.96, 0.42, 1);
      internalLight.position.set(0, 0.04, 0.42);
      internalLight.intensity = 1.65;
    } else {
      tableGroup.position.y = cylFloorY;
      spillDisc.scale.set(1, 1, 1);
      contactShadow.scale.set(0.88, 0.88, 1);
      internalLight.position.set(0, 0.1, 0);
      internalLight.intensity = config.lighting.internalLightIntensity;
    }
  }

  return {
    isWebGL: true,

    updateFromState(state) {
      const liveConfig = getStudioDisplayConfig();
      const prevProduct = currentProductId;
      currentProductId = state.productId;

      if (state.productId === 'frame-1') {
        const orientationChanged = builtPlaqueOrientation !== state.orientation;
        texEngine.updatePlaqueTexture(state);
        if (orientationChanged) {
          rebuildPlaqueTexture();
          buildPlaqueMesh(state.orientation);
        }
        plaqueTexture.needsUpdate = true;
        cylGroup.visible = false;
        plaqueGroup.visible = true;
        syncTablePosition('frame-1', state.orientation);
        if (prevProduct !== 'frame-1' || orientationChanged) {
          resetCameraForProduct('frame-1', state.orientation, false);
        }
      } else {
        outerShellMat.emissiveIntensity = liveConfig.lighting.emissiveIntensity;
        texEngine.updateCylinderTexture(state);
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

    /** Re-apply remote `studio_display_config/active` overrides without disrupting camera orbit. */
    refreshDisplayConfig(state) {
      if (!state) return;
      const liveConfig = getStudioDisplayConfig();
      outerShellMat.emissiveIntensity = liveConfig.lighting.emissiveIntensity;
      if (state.productId === 'frame-1') {
        texEngine.updatePlaqueTexture(state);
        rebuildPlaqueTexture();
        buildPlaqueMesh(state.orientation);
        plaqueTexture.needsUpdate = true;
        syncTablePosition('frame-1', state.orientation);
      } else {
        texEngine.updateCylinderTexture(state);
        cylTexture.needsUpdate = true;
      }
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
      disposeObjectGroup(cylGroup);
      disposeObjectGroup(plaqueGroup);
      disposeObjectGroup(tableGroup);
      cylTexture.dispose();
      plaqueTexture.dispose();
      spillTex.dispose();
      shadowTex.dispose();
      renderer.dispose();
    },
  };
}
