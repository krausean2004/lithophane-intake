/**
 * Loads photorealistic sample preview images from `public/samples/sample-1.jpg` and
 * `public/samples/sample-2.jpg`, with a rich high-contrast procedural Canvas fallback
 * so the 3D keepsake stage always renders crisp artwork immediately even offline or
 * if a sample file is replaced/missing.
 */

export const SAMPLE_PATHS = ['/samples/sample-1.jpg', '/samples/sample-2.jpg'];
export const SAMPLE_FILENAMES = ['sample-1.jpg', 'sample-2.jpg'];

const FALLBACK_WIDTH = 1200;
const FALLBACK_HEIGHT = 1500;

/**
 * Procedural high-contrast Banff alpine golden-hour lake scene fallback (1200x1500).
 */
function buildAlpineFallbackCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = FALLBACK_WIDTH;
  canvas.height = FALLBACK_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const W = FALLBACK_WIDTH;
  const H = FALLBACK_HEIGHT;

  // Radiant golden-hour sky
  const sky = ctx.createRadialGradient(W * 0.52, H * 0.34, 40, W * 0.5, H * 0.34, W * 0.85);
  sky.addColorStop(0, '#fffdf5');
  sky.addColorStop(0.28, '#ffe9b8');
  sky.addColorStop(0.62, '#e2b27c');
  sky.addColorStop(1, '#7c655d');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H * 0.62);

  // Soft high clouds
  ctx.save();
  ctx.globalAlpha = 0.45;
  ctx.fillStyle = '#fff9eb';
  for (let i = 0; i < 6; i += 1) {
    ctx.beginPath();
    ctx.ellipse(W * (0.2 + i * 0.14), H * (0.14 + (i % 3) * 0.06), 210, 34, -0.08, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Far sunlit mountain ridge
  ctx.fillStyle = '#4e413b';
  ctx.beginPath();
  ctx.moveTo(0, H * 0.56);
  ctx.lineTo(W * 0.14, H * 0.31);
  ctx.lineTo(W * 0.25, H * 0.4);
  ctx.lineTo(W * 0.39, H * 0.26);
  ctx.lineTo(W * 0.54, H * 0.37);
  ctx.lineTo(W * 0.69, H * 0.28);
  ctx.lineTo(W * 0.84, H * 0.39);
  ctx.lineTo(W, H * 0.3);
  ctx.lineTo(W, H * 0.6);
  ctx.lineTo(0, H * 0.6);
  ctx.closePath();
  ctx.fill();

  // Bright snow-capped faces
  ctx.fillStyle = '#fff4de';
  const snowFaces = [
    [0.14, 0.31, 0.19, 0.42, 0.1, 0.41],
    [0.39, 0.26, 0.47, 0.42, 0.36, 0.39],
    [0.69, 0.28, 0.77, 0.42, 0.66, 0.4],
  ];
  for (const [x1, y1, x2, y2, x3, y3] of snowFaces) {
    ctx.beginPath();
    ctx.moveTo(W * x1, H * y1);
    ctx.lineTo(W * x2, H * y2);
    ctx.lineTo(W * x3, H * y3);
    ctx.closePath();
    ctx.fill();
  }

  // Mirror-like alpine lake with glowing center reflection
  const lake = ctx.createLinearGradient(0, H * 0.56, 0, H);
  lake.addColorStop(0, '#c8d6d8');
  lake.addColorStop(0.28, '#f6e7c8');
  lake.addColorStop(0.65, '#3b6a78');
  lake.addColorStop(1, '#182429');
  ctx.fillStyle = lake;
  ctx.fillRect(0, H * 0.56, W, H * 0.44);

  // Subtle horizontal shimmer bands
  ctx.fillStyle = 'rgba(255, 250, 236, 0.28)';
  for (let y = H * 0.59; y < H * 0.86; y += 18) {
    const span = 260 + Math.sin(y * 0.09) * 140;
    ctx.fillRect(W * 0.5 - span / 2, y, span, 4);
  }

  // Framing pine silhouettes
  const drawPine = (x, baseY, height, width) => {
    ctx.fillStyle = '#121514';
    ctx.beginPath();
    ctx.moveTo(x, baseY - height);
    ctx.lineTo(x + width * 0.5, baseY);
    ctx.lineTo(x - width * 0.5, baseY);
    ctx.closePath();
    ctx.fill();
  };
  drawPine(W * 0.06, H * 0.88, H * 0.72, 260);
  drawPine(W * 0.16, H * 0.82, H * 0.36, 150);
  drawPine(W * 0.94, H * 0.88, H * 0.68, 250);
  drawPine(W * 0.84, H * 0.8, H * 0.3, 140);

  // Lakeshore boulder & couple silhouette
  ctx.fillStyle = '#161412';
  ctx.beginPath();
  ctx.moveTo(W * 0.28, H);
  ctx.quadraticCurveTo(W * 0.5, H * 0.78, W * 0.74, H);
  ctx.closePath();
  ctx.fill();

  // Couple silhouette standing hand-in-hand
  ctx.beginPath();
  ctx.arc(W * 0.47, H * 0.7, 17, 0, Math.PI * 2);
  ctx.arc(W * 0.535, H * 0.715, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(W * 0.453, H * 0.715, 34, 118);
  ctx.fillRect(W * 0.519, H * 0.73, 32, 108);

  return canvas;
}

/**
 * Procedural high-contrast warm rim-lit Golden Retriever portrait fallback (1200x1500).
 */
function buildPortraitFallbackCanvas() {
  const canvas = document.createElement('canvas');
  canvas.width = FALLBACK_WIDTH;
  canvas.height = FALLBACK_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const W = FALLBACK_WIDTH;
  const H = FALLBACK_HEIGHT;

  // Softly blurred dark evergreen backdrop
  const bg = ctx.createRadialGradient(W * 0.5, H * 0.42, 120, W * 0.5, H * 0.5, W * 0.85);
  bg.addColorStop(0, '#333d33');
  bg.addColorStop(0.55, '#1a221b');
  bg.addColorStop(1, '#0e130f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Warm rim-lit backlit fur halo
  const halo = ctx.createRadialGradient(W * 0.5, H * 0.43, 190, W * 0.5, H * 0.43, 355);
  halo.addColorStop(0, 'rgba(255, 245, 215, 0.95)');
  halo.addColorStop(0.65, 'rgba(245, 200, 122, 0.55)');
  halo.addColorStop(1, 'rgba(245, 200, 122, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(W * 0.5, H * 0.43, 355, 0, Math.PI * 2);
  ctx.fill();

  // Shoulders & fluffy chest
  const chest = ctx.createLinearGradient(W * 0.25, H * 0.56, W * 0.78, H);
  chest.addColorStop(0, '#d99e52');
  chest.addColorStop(0.5, '#b8762c');
  chest.addColorStop(0.92, '#ffe9b5');
  ctx.fillStyle = chest;
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.86, 300, 380, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ears
  ctx.fillStyle = '#995c1e';
  ctx.beginPath();
  ctx.ellipse(W * 0.28, H * 0.43, 95, 165, 0.28, 0, Math.PI * 2);
  ctx.ellipse(W * 0.72, H * 0.43, 95, 165, -0.28, 0, Math.PI * 2);
  ctx.fill();

  // Head
  const head = ctx.createRadialGradient(W * 0.48, H * 0.36, 40, W * 0.5, H * 0.43, 270);
  head.addColorStop(0, '#f7d38e');
  head.addColorStop(0.6, '#cf8f42');
  head.addColorStop(1, '#fff2cf');
  ctx.fillStyle = head;
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.42, 225, 230, 0, 0, Math.PI * 2);
  ctx.fill();

  // Expressive eyes with crisp catchlights
  for (const ex of [W * 0.415, W * 0.585]) {
    ctx.fillStyle = '#18110c';
    ctx.beginPath();
    ctx.arc(ex, H * 0.38, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex - 6, H * 0.373, 6.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Nose
  ctx.fillStyle = '#1b1410';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.455, 50, 34, 0, 0, Math.PI * 2);
  ctx.fill();

  // Happy smile + tongue
  ctx.strokeStyle = '#1b1410';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(W * 0.5, H * 0.49, 78, 0.18, Math.PI - 0.18);
  ctx.stroke();
  ctx.fillStyle = '#f2a8b2';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, H * 0.545, 42, 54, 0, 0, Math.PI * 2);
  ctx.fill();

  return canvas;
}

/** Generate the procedural fallback Canvas synchronously for instant first paint. */
export function createFallbackSampleCanvas(slotIndex = 0) {
  return slotIndex === 0 ? buildAlpineFallbackCanvas() : buildPortraitFallbackCanvas();
}

function loadImageUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        resolve(img);
      } else {
        reject(new Error(`Sample image empty: ${url}`));
      }
    };
    img.onerror = () => reject(new Error(`Failed to load sample image: ${url}`));
    img.src = url;
  });
}

/**
 * Load a photorealistic sample image from `public/samples/` for `slotIndex` (`0` or `1`),
 * automatically falling back to the high-contrast procedural Canvas if missing.
 *
 * @param {0 | 1} slotIndex
 * @returns {Promise<{ image: HTMLImageElement | HTMLCanvasElement, naturalWidth: number, naturalHeight: number, filename: string, source: 'file' | 'procedural' }>}
 */
export async function loadSamplePhoto(slotIndex = 0) {
  const idx = slotIndex === 1 ? 1 : 0;
  const path = SAMPLE_PATHS[idx];
  const filename = SAMPLE_FILENAMES[idx];

  try {
    const img = await loadImageUrl(path);
    return {
      image: img,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      filename,
      source: 'file',
    };
  } catch {
    const canvas = createFallbackSampleCanvas(idx);
    return {
      image: canvas,
      naturalWidth: canvas.width,
      naturalHeight: canvas.height,
      filename,
      source: 'procedural',
    };
  }
}

/**
 * Load both sample photos in parallel, invoking `onSlotLoaded` as soon as each resolves.
 * @param {(slotIdx: 0 | 1, asset: object) => void} [onSlotLoaded]
 */
export async function loadAllSamplePhotos(onSlotLoaded) {
  const results = await Promise.all(
    [0, 1].map(async (idx) => {
      const asset = await loadSamplePhoto(idx);
      if (typeof onSlotLoaded === 'function') {
        onSlotLoaded(idx, asset);
      }
      return asset;
    })
  );
  return results;
}
