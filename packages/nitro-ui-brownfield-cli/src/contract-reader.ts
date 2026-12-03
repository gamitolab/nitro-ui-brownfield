import { existsSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { getLibFiles, ts } from '@ts-morph/common'
import { CONTRACT_SCHEMA, type Contract, type Prop, type PropType, type Surface } from './contract'
import { hasLoneSurrogate, isIdentifier, kotlinCaseName, reservedPropName, reservedTypeName, swiftCaseName, typeName } from './names'

/**
 * Step 1 of the pipeline (read the contract): every `registerSurface` call of the project, its surface
 * name and the TypeScript type of its props, resolved with the TypeScript compiler API.
 *
 * The props come from the call's type argument (`registerSurface<Props>(…)`) when there is one, otherwise from
 * the component's first parameter. Only what fits in JSON is admitted: strings, numbers, booleans, unions
 * of string literals, objects and arrays of those, optional properties. Anything else stops packaging with a
 * ContractError whose lines name the file, line and column, the surface and the property.
 *
 * The compiler is TypeScript 6.0 from @ts-morph/common (the one Nitrogen uses): TypeScript 7, which the example
 * projects type-check with, ships no stable compiler API.
 */
export class ContractError extends Error {
  override name = 'ContractError'
  /** The problems as lines: `<file>:<line>:<column>: surface "<name>", property "<path>": <message>`. */
  readonly problems: string[]
  /** The same problems as fields, for tools (`nuib check --json`). */
  readonly located: ContractProblem[]
  constructor(problems: ContractProblem[]) {
    const lines = problems.map(formatContractProblem)
    super(`The TypeScript contract cannot be packaged (${lines.length} problem${lines.length === 1 ? '' : 's'}):\n${lines.map((line) => `  ${line}`).join('\n')}`)
    this.problems = lines
    this.located = problems.map(({ text: _text, ...fields }) => fields)
  }
}

/** One contract problem. `file`, `line` and `column` are absent for a problem with no source location. */
export interface ContractProblem {
  file?: string
  line?: number
  column?: number
  surface?: string
  property?: string
  message: string
  /** The line as printed when it does not follow the usual shape; not part of `located`. */
  text?: string
}

export function formatContractProblem(problem: ContractProblem): string {
  const where = problem.file === undefined ? '' : `${problem.file}:${problem.line}:${problem.column}: `
  if (problem.text !== undefined) return `${where}${problem.text}`
  const subject = problem.surface === undefined ? '' : problem.property === undefined ? `surface "${problem.surface}": ` : `surface "${problem.surface}", property "${problem.property}": `
  return `${where}${subject}${problem.message}`
}

interface Location {
  file: string
  line: number
  column: number
}

const showLocation = (location: Location) => `${location.file}:${location.line}:${location.column}`

const ADMITTED = 'props must fit in JSON: strings, numbers, booleans, unions of string literals, objects and arrays of those'

/** The standard library .d.ts files ship inside @ts-morph/common, not as files: serve them from memory. */
const LIB_DIRECTORY = '/__nuib_typescript_lib__'
let libFiles: Map<string, string> | undefined

function createHost(options: ts.CompilerOptions): ts.CompilerHost {
  libFiles ??= new Map(getLibFiles().map((file) => [`${LIB_DIRECTORY}/${file.fileName}`, file.text]))
  const host = ts.createCompilerHost(options)
  const readFile = host.readFile.bind(host)
  const fileExists = host.fileExists.bind(host)
  const getSourceFile = host.getSourceFile.bind(host)
  host.getDefaultLibLocation = () => LIB_DIRECTORY
  host.getDefaultLibFileName = (compilerOptions) => `${LIB_DIRECTORY}/${ts.getDefaultLibFileName(compilerOptions)}`
  host.fileExists = (file) => libFiles!.has(file) || fileExists(file)
  host.readFile = (file) => libFiles!.get(file) ?? readFile(file)
  host.getSourceFile = (file, language, onError, create) => {
    const text = libFiles!.get(file)
    return text === undefined ? getSourceFile(file, language, onError, create) : ts.createSourceFile(file, text, language)
  }
  return host
}

function createProgram(files: string[], options: ts.CompilerOptions): ts.Program {
  return ts.createProgram({ rootNames: files, options, host: createHost(options) })
}

function loadProgram(project: string): ts.Program {
  const configPath = join(project, 'tsconfig.json')
  if (existsSync(configPath)) {
    const diagnostics: string[] = []
    const host: ts.ParseConfigFileHost = {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => diagnostics.push(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')),
    }
    const parsed = ts.getParsedCommandLineOfConfigFile(configPath, {}, host)
    if (parsed === undefined) throw new ContractError([{ message: `${configPath}: ${diagnostics.join('; ') || 'cannot be read'}` }])
    return createProgram(parsed.fileNames, { ...parsed.options, noEmit: true })
  }
  const files = ts.sys.readDirectory(join(project, 'src'), ['.ts', '.tsx'], ['**/node_modules'])
  return createProgram(files, {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  })
}

interface Found {
  surface: Surface
  location: string
}

/**
 * `artifact` is `brownfield.name`: a surface may not take the entry type's name. `nuib check`, `nuib package` and
 * `nuib publish` all pass it, so the three refuse the same contracts.
 */
export async function readContract(project: string, artifact?: string): Promise<Contract> {
  const root = resolve(project)
  const program = loadProgram(root)
  const checker = program.getTypeChecker()
  const problems: ContractProblem[] = []
  const found = new Map<string, Found>()
  const typeNames = new Map<string, string>()

  const own = program
    .getSourceFiles()
    .filter((file) => !file.isDeclarationFile && resolve(file.fileName).startsWith(root + sep) && !file.fileName.includes(`${sep}node_modules${sep}`))
  const locate = (node: ts.Node): Location => {
    const file = node.getSourceFile()
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file))
    return { file: relative(root, file.fileName), line: line + 1, column: character + 1 }
  }

  const isLibraryRegister = (callee: ts.Expression): boolean => {
    const name = ts.isIdentifier(callee) ? callee : ts.isPropertyAccessExpression(callee) ? callee.name : undefined
    if (name === undefined || name.text !== 'registerSurface') return false
    let symbol = checker.getSymbolAtLocation(name)
    if (symbol !== undefined && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol)
    const declaration = symbol?.declarations?.[0]
    if (declaration === undefined) return false
    const file = resolve(declaration.getSourceFile().fileName)
    return !own.some((source) => resolve(source.fileName) === file) && file.split(sep).some((part) => part.startsWith('nitro-ui-brownfield'))
  }

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && isLibraryRegister(node.expression)) readCall(node)
    ts.forEachChild(node, visit)
  }

  const readCall = (call: ts.CallExpression) => {
    const nameNode = call.arguments[0]
    if (nameNode === undefined || !(ts.isStringLiteral(nameNode) || ts.isNoSubstitutionTemplateLiteral(nameNode))) {
      problems.push({ ...locate(nameNode ?? call), message: 'the surface name must be a string literal, so the contract can be read without running the app' })
      return
    }
    const name = nameNode.text
    const where = locate(call)
    const earlier = found.get(name)
    if (earlier !== undefined) {
      const message = `is registered twice (first at ${earlier.location})`
      problems.push({ ...where, surface: name, message, text: `surface "${name}" ${message}` })
      return
    }
    if (hasLoneSurrogate(name)) {
      problems.push({ ...where, surface: JSON.stringify(name).slice(1, -1), message: 'the name is not valid Unicode text (a lone surrogate), which Swift and Kotlin cannot write' })
      return
    }
    const generated = typeName(name)
    const reserved = generated === undefined ? 'the name has no identifier' : reservedTypeName(generated, artifact)
    if (reserved !== undefined) {
      problems.push({ ...where, surface: name, message: reserved })
      return
    }
    const other = typeNames.get(generated!)
    if (other !== undefined) {
      problems.push({ ...where, surface: name, message: `its generated type name ${generated} is also that of surface "${other}"` })
      return
    }
    typeNames.set(generated!, name)

    const propsType = readPropsType(call)
    const surface: Surface = { name, props: [] }
    found.set(name, { surface, location: showLocation(where) })
    if (propsType === undefined) return
    if (typeof propsType === 'string') {
      problems.push({ ...where, surface: name, message: propsType })
      return
    }
    const reader = new PropsReader(checker, program, locate, name, problems)
    const rootProblem = reader.rootProblem(propsType)
    if (rootProblem !== undefined) {
      problems.push({ ...where, surface: name, message: `its props must be an object type, got ${rootProblem}` })
      return
    }
    surface.props = reader.properties(propsType, '', call, true)
  }

  /** The props type, undefined for a component without parameters, or a problem. */
  const readPropsType = (call: ts.CallExpression): ts.Type | string | undefined => {
    const argument = call.typeArguments?.[0]
    if (argument !== undefined) return checker.getTypeFromTypeNode(argument)
    const component = call.arguments[1]
    if (component === undefined) return 'no component is registered'
    const type = checker.getTypeAtLocation(component)
    const signature = type.getCallSignatures()[0] ?? type.getConstructSignatures()[0]
    if (signature === undefined) return "the component's props could not be resolved; pass them as registerSurface<Props>(…)"
    const parameter = signature.getParameters()[0]
    if (parameter === undefined) return undefined
    return checker.getTypeOfSymbolAtLocation(parameter, component)
  }

  for (const file of own) visit(file)
  if (problems.length > 0) throw new ContractError(problems)
  const surfaces = [...found.values()].map((entry) => entry.surface).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  return { schema: CONTRACT_SCHEMA, surfaces, channels: [] }
}

/** Converts one surface's props type, collecting problems instead of stopping at the first. */
class PropsReader {
  /** Named types of this surface: name → canonical JSON, to refuse two different types with one name. */
  private readonly named = new Map<string, string>()
  private readonly stack: ts.Type[] = []

  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly program: ts.Program,
    private readonly locate: (node: ts.Node) => Location,
    private readonly surface: string,
    private readonly problems: ContractProblem[],
  ) {}

  private problem(node: ts.Node, path: string, message: string) {
    this.problems.push({ ...this.locate(node), surface: this.surface, property: path, message })
  }

  /** Why a props type is not an object, or undefined when it is one. */
  rootProblem(type: ts.Type): string | undefined {
    if (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return this.checker.typeToString(type)
    if (!(type.flags & ts.TypeFlags.Object) && !(type.flags & ts.TypeFlags.Intersection)) return this.checker.typeToString(type)
    if (type.getCallSignatures().length > 0 || this.checker.isArrayType(type) || this.checker.isTupleType(type)) return this.checker.typeToString(type)
    return undefined
  }

  properties(type: ts.Type, prefix: string, fallback: ts.Node, topLevel: boolean): Prop[] {
    const props: Prop[] = []
    if (this.checker.getIndexInfosOfType(type).length > 0) {
      this.problem(fallback, prefix || '(props)', `an object with an index signature (a map); ${ADMITTED}`)
      return props
    }
    for (const symbol of this.checker.getPropertiesOfType(type)) {
      const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0] ?? fallback
      const path = prefix === '' ? symbol.name : `${prefix}.${symbol.name}`
      if (!isIdentifier(symbol.name)) {
        this.problem(declaration, path, 'not an identifier; prop names become Swift and Kotlin parameter names')
        continue
      }
      const reserved = reservedPropName(symbol.name, topLevel)
      if (reserved !== undefined) {
        this.problem(declaration, path, reserved)
        continue
      }
      let optional = (symbol.flags & ts.SymbolFlags.Optional) !== 0
      // The declared type keeps its alias (`mode: Mode`); the symbol's type of an optional property is a new union.
      const typeNode = declaration !== fallback && (ts.isPropertySignature(declaration) || ts.isPropertyDeclaration(declaration)) ? declaration.type : undefined
      let propType = typeNode !== undefined ? this.checker.getTypeFromTypeNode(typeNode) : this.checker.getTypeOfSymbolAtLocation(symbol, declaration)
      if (propType.isUnion() && propType.types.some((member) => member.flags & ts.TypeFlags.Undefined)) {
        optional = true
        const rest = propType.types.filter((member) => !(member.flags & ts.TypeFlags.Undefined))
        propType = rest.length === 1 ? rest[0]! : propType
      }
      const converted = this.convert(propType, path, symbol.name, declaration)
      if (converted !== undefined) props.push({ name: symbol.name, optional, type: converted })
    }
    return props
  }

  private convert(type: ts.Type, path: string, nameHint: string, node: ts.Node): PropType | undefined {
    const { checker } = this
    const flags = type.flags
    if (flags & ts.TypeFlags.Any) return this.reject(node, path, 'the type could not be resolved (any)')
    if (flags & ts.TypeFlags.Unknown) return this.reject(node, path, 'the type could not be resolved (unknown)')
    if (flags & ts.TypeFlags.Null) return this.reject(node, path, 'null is not admitted; make the property optional instead')
    if (flags & ts.TypeFlags.Union) {
      const members = (type as ts.UnionType).types.filter((member) => !(member.flags & ts.TypeFlags.Undefined))
      if (members.some((member) => member.flags & ts.TypeFlags.Null)) return this.reject(node, path, 'null is not admitted; make the property optional instead')
      if (members.every((member) => member.flags & ts.TypeFlags.BooleanLiteral)) return { kind: 'boolean' }
      if (members.every((member) => member.flags & ts.TypeFlags.StringLiteral)) {
        return this.enumType(type, members.map((member) => (member as ts.StringLiteralType).value), path, nameHint, node)
      }
      return this.reject(node, path, `a union that is not only string literals (${checker.typeToString(type)}); ${ADMITTED}`)
    }
    if (flags & ts.TypeFlags.StringLiteral) return this.enumType(type, [(type as ts.StringLiteralType).value], path, nameHint, node)
    if (flags & ts.TypeFlags.String) return { kind: 'string' }
    if (flags & ts.TypeFlags.Number) return { kind: 'number' }
    if (flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) return { kind: 'boolean' }
    if (flags & ts.TypeFlags.NumberLiteral) return this.reject(node, path, `a number literal (${checker.typeToString(type)}); use number or a union of string literals`)
    if (flags & (ts.TypeFlags.BigInt | ts.TypeFlags.BigIntLiteral)) return this.reject(node, path, 'bigint is not admitted')
    if (flags & (ts.TypeFlags.ESSymbol | ts.TypeFlags.UniqueESSymbol)) return this.reject(node, path, 'symbol is not admitted')
    if (flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never)) return this.reject(node, path, `${checker.typeToString(type)} is not admitted`)
    if (!(flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection))) return this.reject(node, path, `${checker.typeToString(type)} is not admitted; ${ADMITTED}`)

    if (type.getCallSignatures().length > 0 || type.getConstructSignatures().length > 0) return this.reject(node, path, `a function; ${ADMITTED}`)
    if (checker.isTupleType(type)) return this.reject(node, path, `a tuple; use an array or an object`)
    if (checker.isArrayType(type)) {
      const element = checker.getTypeArguments(type as ts.TypeReference)[0]
      if (element === undefined) return this.reject(node, path, 'the array element type could not be resolved')
      const converted = this.convert(element, `${path}[]`, nameHint, node)
      return converted === undefined ? undefined : { kind: 'array', element: converted }
    }
    if (checker.getIndexInfosOfType(type).length > 0) return this.reject(node, path, `an object with an index signature (a map); ${ADMITTED}`)
    const symbol = type.aliasSymbol ?? type.getSymbol()
    const declarationFile = symbol?.declarations?.[0]?.getSourceFile()
    if (symbol !== undefined && declarationFile !== undefined && this.program.isSourceFileDefaultLibrary(declarationFile)) {
      return this.reject(node, path, `${symbol.name} is a built-in type; ${ADMITTED}`)
    }
    if (symbol !== undefined && symbol.flags & ts.SymbolFlags.Class) return this.reject(node, path, `a class instance (${symbol.name}); ${ADMITTED}`)
    if (this.stack.includes(type)) return this.reject(node, path, `a recursive type (${symbol?.name ?? checker.typeToString(type)})`)

    const declaredName = symbol !== undefined && !symbol.name.startsWith('__') ? symbol.name : undefined
    const name = declaredName ?? typeName(nameHint)
    if (name === undefined) return this.reject(node, path, `no type name can be made for the nested object`)
    this.stack.push(type)
    const errorsBefore = this.problems.length
    const properties = this.properties(type, path, node, false)
    this.stack.pop()
    if (this.problems.length > errorsBefore) return undefined
    return this.register(node, path, { kind: 'object', name, properties })
  }

  private enumType(type: ts.Type, values: string[], path: string, nameHint: string, node: ts.Node): PropType | undefined {
    const name = type.aliasSymbol?.name ?? typeName(nameHint)
    if (name === undefined) return this.reject(node, path, 'no type name can be made for the union')
    const invalid = values.find(hasLoneSurrogate)
    if (invalid !== undefined) return this.reject(node, path, `the literal ${JSON.stringify(invalid)} is not valid Unicode text (a lone surrogate), which Swift and Kotlin cannot write`)
    for (const caseName of [swiftCaseName, kotlinCaseName]) {
      const seen = new Map<string, string>()
      for (const value of values) {
        const generated = caseName(value)
        if (generated === undefined) return this.reject(node, path, `the literal ${JSON.stringify(value)} has no identifier`)
        const other = seen.get(generated)
        if (other !== undefined) return this.reject(node, path, `the literals ${JSON.stringify(other)} and ${JSON.stringify(value)} give the same case name ${generated}`)
        seen.set(generated, value)
      }
    }
    return this.register(node, path, { kind: 'enum', name, values })
  }

  private register(node: ts.Node, path: string, type: Extract<PropType, { name: string }>): PropType | undefined {
    const reserved = reservedTypeName(type.name)
    if (reserved !== undefined) return this.reject(node, path, `the type name "${type.name}": ${reserved}`)
    const canonical = JSON.stringify(type)
    const earlier = this.named.get(type.name)
    if (earlier !== undefined && earlier !== canonical) {
      return this.reject(node, path, `the type name "${type.name}" is already used by a different type in this surface`)
    }
    this.named.set(type.name, canonical)
    return type
  }

  private reject(node: ts.Node, path: string, message: string): undefined {
    this.problem(node, path, message)
    return undefined
  }
}
