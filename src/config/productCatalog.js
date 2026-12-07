import { defaultStudioDisplayConfig } from './studioDisplayConfig.js';

const { cylinder, plaque } = defaultStudioDisplayConfig.dimensions;

/**
 * Plain-English keepsake catalog aligned with Krause Kreations physical display geometry.
 */
export const productCatalog = [
  {
    id: 'lamp-1',
    urlKey: 'lamp',
    name: 'Glowing Photo Lamp · 1 Photo',
    titleLine: 'Glowing Photo Lamp',
    subtitleChip: '1 Photo',
    badge: '',
    shortName: '1-Photo Lamp',
    sizeLabel: '90 × 140 mm · USB powered',
    shortDesc: 'One favorite photo wrapped smoothly around a softly glowing tabletop lamp.',
    requiredPhotos: 1,
    geometry: {
      shape: 'cylinder',
      widthMm: cylinder.diameterMm,
      diameterMm: cylinder.diameterMm,
      heightMm: cylinder.heightMm,
      supportsOrientation: false,
      defaultOrientation: 'portrait',
    },
    slots: [{ index: 0, id: 'slot-1', label: 'Photo 1' }],
  },
  {
    id: 'lamp-2',
    urlKey: 'lamp-2',
    name: 'Glowing Photo Lamp · 2 Photos — Requires 2 photos',
    titleLine: 'Glowing Photo Lamp',
    subtitleChip: '2 Photos',
    badge: 'Requires 2 photos',
    shortName: '2-Photo Lamp',
    sizeLabel: '90 × 140 mm · USB powered',
    shortDesc: 'Pair two favorite memories around one glowing lamp, side by side or back to back.',
    requiredPhotos: 2,
    geometry: {
      shape: 'cylinder',
      widthMm: cylinder.diameterMm,
      diameterMm: cylinder.diameterMm,
      heightMm: cylinder.heightMm,
      supportsOrientation: false,
      defaultOrientation: 'portrait',
    },
    slots: [
      { index: 0, id: 'slot-1', label: 'Photo 1' },
      { index: 1, id: 'slot-2', label: 'Photo 2' },
    ],
  },
  {
    id: 'frame-1',
    urlKey: 'frame',
    name: 'Framed Light Plaque · Portrait / Landscape',
    titleLine: 'Framed Light Plaque',
    subtitleChip: 'Portrait / Landscape',
    badge: '',
    shortName: 'Framed Light Plaque',
    sizeLabel: '108 × 144 mm · Tabletop stand',
    shortDesc: 'Glowing standing photo plaque with an integrated stepped ivory border.',
    requiredPhotos: 1,
    geometry: {
      shape: 'flat',
      portrait: {
        widthMm: plaque.portrait.widthMm,
        heightMm: plaque.portrait.heightMm,
        aspectRatio: plaque.portrait.aspectRatio,
      },
      landscape: {
        widthMm: plaque.landscape.widthMm,
        heightMm: plaque.landscape.heightMm,
        aspectRatio: plaque.landscape.aspectRatio,
      },
      supportsOrientation: true,
      defaultOrientation: 'portrait',
    },
    slots: [{ index: 0, id: 'slot-1', label: 'Plaque Photo' }],
  },
];

/**
 * Look up a product by ID, falling back to `lamp-1`.
 * @param {string} productId
 */
export function getProductById(productId) {
  return productCatalog.find((item) => item.id === productId) || productCatalog[0];
}

/**
 * Resolve `?style=` query values to a canonical `productId`.
 * @param {string | null | undefined} styleParam
 * @returns {'lamp-1' | 'lamp-2' | 'frame-1' | null}
 */
export function resolveProductIdFromStyleParam(styleParam) {
  const key = String(styleParam || '')
    .trim()
    .toLowerCase();
  if (key === 'lamp' || key === 'lamp-1' || key === '1') return 'lamp-1';
  if (key === 'lamp-2' || key === 'lamp2' || key === '2') return 'lamp-2';
  if (key === 'frame' || key === 'frame-1' || key === 'plaque') return 'frame-1';
  return null;
}
