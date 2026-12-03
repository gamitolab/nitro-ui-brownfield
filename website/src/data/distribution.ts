// Single source for where Nitro UI Brownfield is distributed.

/** The public source repository. */
export const REPOSITORY_URL = 'https://github.com/gamitolab/nitro-ui-brownfield';

/** npm package names. */
export const NPM_PACKAGES = {
  library: 'nitro-ui-brownfield',
  cli: 'nitro-ui-brownfield-cli',
} as const;

/** The first version: a git tag with written notes, no binary assets. */
export const firstVersion = '0.1.0';

/** Link to the NOTICE file of the repository. Works once the repository is public. */
export const NOTICE_URL = `${REPOSITORY_URL}/blob/main/NOTICE`;
