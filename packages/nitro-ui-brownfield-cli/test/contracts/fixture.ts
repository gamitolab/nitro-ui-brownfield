import { existsSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const packages = join(import.meta.dir, '../../..')
const library = join(packages, 'nitro-ui-brownfield-contract')
const surfaces = join(packages, '../examples/surfaces')

/** A contract with one member of each kind and the named types it reaches. */
export const SHOP_CONTRACT = `import type { Contract, Value } from 'nitro-ui-brownfield-contract'

export type Order = { id: string; total: number; items: string[] }
export type Session = { userId: string; signedIn: boolean }

export interface Shop extends Contract {
  translate(key: string): string
  openCheckout(order: Order): Promise<boolean>
  session: Value<Session>
}
`

export const ORDERS_CONTRACT = `import type { Contract } from 'nitro-ui-brownfield-contract'

export interface Orders extends Contract {
  showOrder(id: string): boolean
}
`

/**
 * A copy of the contract library as a registry install has it (package.json and every path its `files` lists that
 * exists in the repository: the built `dist`, `nitro.json`, `Package.swift`, the native sources and the `generated`
 * placeholder it ships), in a temporary directory: the generator and nitro-ui prepare write into the installed
 * library, and a test must never write into the repository's package. Its own dependencies resolve through a link to
 * the package's `node_modules`.
 */
export async function installedLibraryCopy(directory: string): Promise<string> {
  await mkdir(directory, { recursive: true })
  const files = (JSON.parse(await readFile(join(library, 'package.json'), 'utf8')) as { files: string[] }).files
  for (const path of ['package.json', ...files.filter((entry) => !entry.startsWith('!') && existsSync(join(library, entry)))]) {
    await mkdir(dirname(join(directory, path)), { recursive: true })
    await cp(join(library, path), join(directory, path), { recursive: true, filter: (source) => !source.includes('/android/library/build') })
  }
  await symlink(join(library, 'node_modules'), join(directory, 'node_modules'))
  return directory
}

export interface ContractsProjectOptions {
  /**
   * `installed`: the library is a directory in the project's node_modules. `linked`: a link to a package elsewhere, as
   * in a workspace. Both declare it in the project's `dependencies`. `undeclared`: installed, but not declared.
   */
  install?: 'installed' | 'linked' | 'undeclared' | 'none'
  brownfield?: Record<string, unknown>
  surfaces?: string
}

/**
 * A React project with the given files (contract files among them) whose Nitro UI packages resolve from the example
 * project's install and whose contract library is a copy made for this project.
 */
export async function contractsProject(files: Record<string, string>, options: ContractsProjectOptions = {}): Promise<{ project: string; library: string | undefined }> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'nuib-contracts-')))
  const project = join(root, 'app')
  const install = options.install ?? 'installed'
  const all: Record<string, string> = {
    'package.json': JSON.stringify({
      name: 'shop',
      ...(install === 'installed' || install === 'linked' ? { dependencies: { 'nitro-ui-brownfield-contract': '0.1.1' } } : {}),
      brownfield: { name: 'ShopReact', version: '1.0.0', ios: { minimum: '16.0' }, android: { minSdk: 26, group: 'dev.example', artifact: 'shop-react' }, ...options.brownfield },
    }),
    'tsconfig.json': JSON.stringify({
      compilerOptions: { target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', jsx: 'react-jsx', strict: true, noEmit: true, skipLibCheck: true, paths: { react: ['./types/react.d.ts'], 'nitro-ui-brownfield': ['./types/nitro-ui-brownfield.d.ts'] } },
      include: ['src/surfaces.ts', 'types'],
    }),
    'types/react.d.ts': 'export type ComponentType<P> = (props: P) => unknown\n',
    'types/nitro-ui-brownfield.d.ts': "import type { ComponentType } from 'react'\nexport declare function registerSurface<P extends object>(name: string, Component: ComponentType<P>): void\n",
    'src/surfaces.ts': options.surfaces ?? "import { registerSurface } from 'nitro-ui-brownfield'\nregisterSurface('Profile', (props: { userName: string }) => props)\n",
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(project, path)), { recursive: true })
    await writeFile(join(project, path), text)
  }
  await mkdir(join(project, 'node_modules'))
  for (const name of await readdir(join(surfaces, 'node_modules'))) {
    // The contract library is installed below as a copy of its own (examples/surfaces declares it too, as a link
    // into the workspace package, which a test must never write into).
    if (!name.startsWith('.') && name !== 'nitro-ui-brownfield-contract') await symlink(join(surfaces, 'node_modules', name), join(project, 'node_modules', name))
  }
  if (install === 'none') return { project, library: undefined }
  const target = join(project, 'node_modules/nitro-ui-brownfield-contract')
  if (install === 'installed' || install === 'undeclared') return { project, library: await installedLibraryCopy(target) }
  const linked = await installedLibraryCopy(join(root, 'workspace/packages/nitro-ui-brownfield-contract'))
  await symlink(linked, target)
  return { project, library: linked }
}
