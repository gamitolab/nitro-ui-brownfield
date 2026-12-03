// Geometry and names shared by the hero markup (IsoDrawing.astro) and its controller.
// Scene units are CSS px before the scene's scale. Phone at (60, 20) 280 x 480; screen at (72, 32) 256 x 456.

export const SCREEN = { x: 72, y: 32, w: 256, h: 456 };

/** Blocks of the native screen, in screen coordinates. Slots are where React surfaces go. */
export const BLOCKS = [
  { kind: 'nav', top: 0, h: 44, label: 'Loyalty' },
  { kind: 'native', top: 52, h: 48, label: 'Balance' },
  { kind: 'slot', top: 108, h: 76, slot: 0 },
  { kind: 'native', top: 192, h: 36, label: 'Offers' },
  { kind: 'slot', top: 236, h: 76, slot: 1 },
  { kind: 'slot', top: 320, h: 76, slot: 2 },
  { kind: 'tabs', top: 404, h: 52, label: 'Tab bar' },
] as const;

/** Top of each slot in screen coordinates, in slot order. */
export const SLOT_TOPS = [108, 236, 320];
export const PLATE_W = 240;
export const PLATE_H = 76;

/** The three React surfaces, in tray order. */
export const SURFACES = ['Profile', 'Rewards', 'Activity'] as const;

/** Length of one x-ray sweep, top to bottom, in ms. */
export const SWEEP_MS = 1200;
