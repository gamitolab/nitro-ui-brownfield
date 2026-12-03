import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/**
 * A minimal React project on disk for the contract reader: a tsconfig, stand-ins for `react` and
 * `nitro-ui-brownfield` (mapped with `paths`, so nothing is installed), and the given source files.
 */
export async function contractProject(files: Record<string, string>): Promise<string> {
  const project = await mkdtemp(join(tmpdir(), 'nuib-contract-'))
  const all: Record<string, string> = {
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        target: 'ESNext',
        module: 'ESNext',
        moduleResolution: 'Bundler',
        jsx: 'react-jsx',
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        paths: { react: ['./types/react.d.ts'], 'nitro-ui-brownfield': ['./types/nitro-ui-brownfield.d.ts'] },
      },
      include: ['src', 'types'],
    }),
    'types/react.d.ts': 'export type ComponentType<P> = (props: P) => unknown\nexport type ReactElement = unknown\n',
    'types/nitro-ui-brownfield.d.ts':
      "import type { ComponentType } from 'react'\nexport declare function registerSurface<P extends object>(name: string, Component: ComponentType<P>): void\n",
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    await mkdir(dirname(join(project, path)), { recursive: true })
    await writeFile(join(project, path), text)
  }
  return project
}

/** One surface file: `registerSurface` of a component whose props are `propsType`. */
export function surface(name: string, propsType: string, preamble = ''): Record<string, string> {
  return {
    'src/surfaces.ts': `import { registerSurface } from 'nitro-ui-brownfield'
${preamble}
function Component(props: ${propsType}): unknown { return props }
registerSurface('${name}', Component)
`,
  }
}
