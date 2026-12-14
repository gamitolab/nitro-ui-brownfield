import { describe, expect, test } from 'bun:test'
import { modulesList, projectModules, stagedModuleFiles } from '../../src/platform/project-modules'

// The two files as nitro-ui prepare (0.6.1) writes them for a project with nitro-links and this library.
const product = (name: string, pkg: string) => `        .product(name: "${name}", package: "${pkg}")`
const appPackage = (products: string[]) =>
  ['let package = Package(', '  name: "NitroUIApp",', '  targets: [', '    .target(', '      name: "NitroUIApp",', '      dependencies: [', products.join(',\n'), '      ]', '    )', '  ]', ')', ''].join('\n')
const appSource = (modules: { header: string; namespace: string }[]) =>
  [
    '#include "NitroUIApp.h"',
    '#include <mutex>',
    ...modules.map((module) => `#include <${module.header}>`),
    '',
    'void nitroUIRegisterAppModules(void) {',
    '  static std::once_flag once;',
    '  std::call_once(once, [] {',
    ...modules.map((module) => `    margelo::nitro::${module.namespace}::registerHybridClasses();`),
    '  });',
    '}',
    '',
  ].join('\n')

const engine = [product('NitroLayoutProvider', 'layout-provider'), product('NitroUIRuntime', 'nitro-ui-runtime')]
const own = { header: 'NitroBrownfieldCore/NitroBrownfieldCoreAutolinking.hpp', namespace: 'brownfield' }
const links = { header: 'NitroLinks/NitroLinksAutolinking.hpp', namespace: 'links' }

describe("the project's Nitro modules in the iOS binary", () => {
  test('links every module of the project but this library, and registers them when the binary loads', () => {
    const modules = projectModules(
      appPackage([...engine, product('NitroLinks', 'app-nitrolinks'), product('NitroBrownfieldCore', 'app-nitrobrownfieldcore')]),
      appSource([links, own]),
    )
    expect(modules.packages).toEqual([{ package: 'app-nitrolinks', product: 'NitroLinks' }])
    expect(modulesList(modules)).toBe('app-nitrolinks NitroLinks\n')
    expect(modules.source).toContain('#include <NitroLinks/NitroLinksAutolinking.hpp>')
    expect(modules.source).toContain('__attribute__((constructor)) static void nuibRegisterProjectModules() {\n  margelo::nitro::links::registerHybridClasses();\n}')
    expect(modules.source).not.toContain('brownfield')
    expect(modules.source).not.toContain('NitroBrownfieldCore')
  })

  test('a project whose only module is this library links nothing and registers nothing', () => {
    const modules = projectModules(appPackage([...engine, product('NitroBrownfieldCore', 'app-nitrobrownfieldcore')]), appSource([own]))
    expect(modules.packages).toEqual([])
    expect(modulesList(modules)).toBe('')
    expect(modules.source).not.toContain('#include')
    expect(modules.source).toContain('  // The project has no Nitro module of its own.')
    // Nothing is staged, so the binary manifest finds no modules directory and adds no target.
    expect(stagedModuleFiles(modules)).toEqual([])
  })

  test('a project with modules stages their list and the file that registers them', () => {
    const modules = projectModules(
      appPackage([...engine, product('NitroLinks', 'app-nitrolinks'), product('NitroBrownfieldCore', 'app-nitrobrownfieldcore')]),
      appSource([links, own]),
    )
    expect(stagedModuleFiles(modules)).toEqual([
      { path: 'modules/modules.txt', text: 'app-nitrolinks NitroLinks\n' },
      { path: 'modules/ProjectModules.cpp', text: modules.source },
    ])
  })

  test('refuses files that do not name the same modules', () => {
    expect(() => projectModules(appPackage([product('NitroLinks', 'app-nitrolinks')]), appSource([own]))).toThrow(
      'names 1 Nitro module(s) of the project, but its NitroUIApp.cpp has 0 autolinking header(s) and 0 registration call(s)',
    )
  })
})
