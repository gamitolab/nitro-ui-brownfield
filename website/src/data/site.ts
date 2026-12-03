// Single source for where the site lives and whether the packages exist yet.
// astro.config.mjs reads this file; nothing else spells the address.

/** Public address of the site (the static-assets Worker `nuib`). Override at build time with SITE_URL. */
export const DEFAULT_SITE_URL = 'https://nuib.gamitolab.com';

/**
 * Flip to true once the packages are on npm and the native artifacts are downloadable.
 * While false, every page shows the "Preview" notice (src/components/overrides/Banner.astro).
 * When true, no notice is rendered at all.
 */
export const PACKAGES_PUBLISHED = false;
