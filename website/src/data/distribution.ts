// Single source for where Nitro UI Brownfield is distributed.

import library from '../../../packages/nitro-ui-brownfield/package.json';

/** The public source repository. */
export const REPOSITORY_URL = 'https://github.com/gamitolab/nitro-ui-brownfield';

/** npm package names. */
export const NPM_PACKAGES = {
  library: 'nitro-ui-brownfield',
  cli: 'nitro-ui-brownfield-cli',
  contract: 'nitro-ui-brownfield-contract',
} as const;

/**
 * The version of Nitro UI Brownfield the documentation installs, read from the library's package.json. Every
 * publishable package has this version, and the release workflow refuses a release where one differs.
 */
export const RELEASE_VERSION: string = library.version;

/** The first version: a git tag with written notes, no binary assets. */
export const firstVersion = '0.1.1';

/** Link to the NOTICE file of the repository. Works once the repository is public. */
export const NOTICE_URL = `${REPOSITORY_URL}/blob/main/NOTICE`;
