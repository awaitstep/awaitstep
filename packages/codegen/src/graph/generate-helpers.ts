import { alwaysLeaves } from '../inline-returns.js'
import type { ConfigSchema, ExpressionNameResolver, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
import {
  RESERVED_EXPRESSION_REFS,
  isBuiltinNodeType,
  isTextMap,
  isValueMap,
  textFieldsOf,
  resolveExpressions,
  scanExpressions,
} from '@awaitstep/ir'
import type { GenerateMode, TemplateResolver, StepKind } from './internal.js'
import type { GenerationContext, GeneratorLookup } from './internal.js'
import { GenerateInputError, blockBindingsOf, childContext, containerArms } from './internal.js'
import { declaresBinding } from '../code-text.js'
import { releaseText } from '../format.js'
import type { FieldExpression } from './generators/custom.js'
import {
  compileFieldExpressions,
  compileInterpolatedField,
  generateCustomNode,
  generateCustomNodeModule,
  generateCustomNodeParts,
} from './generators/custom.js'
import { resolveTemplateFields } from './generators/template-fields.js'
import { CONTAINER_TYPES } from './generators/branch.js'
import { builtinGenerators } from './generator-registry.js'
import { holdNodeText } from './held-code.js'
import { inlineMark } from './generators/inline.js'
import { nodeYieldsValue } from './export-plan.js'
export { extractImports } from '../imports.js'

/**
 * Collects env-var names referenced through `{{env.NAME}}` expressions in
 * node data, for the generated `interface Env`. Parser-based so the v2
 * grammar's fallback form (`{{env.NAME ?? "default"}}`) and quoted keys
 * (`{{env["api-key"]}}`) are seen too — every ref the compiler resolves gets
 * a declared Env field (quoted at the emission site when not an identifier).
 */
export function collectEnvRefNames(nodes: WorkflowNode[]): Set<string> {
  const names = new Set<string>()
  for (const node of nodes) {
    for (const value of Object.values(node.data)) {
      if (typeof value !== 'string') continue
      for (const span of scanExpressions(value)) {
        if (span.ast.ref !== 'env') continue
        const first = span.ast.segments[0]
        const name =
          first?.kind === 'prop' ? first.name : first?.kind === 'key' ? first.value : null
        if (name) names.add(name)
      }
    }
  }
  return names
}

const JS_IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** Interface-field form of an env-var name, quoted when not a valid identifier. */
export function envFieldName(name: string): string {
  return JS_IDENTIFIER_PATTERN.test(name) ? name : JSON.stringify(name)
}

/**
 * Collapses runs of blank/whitespace-only lines in source so the generated
 * worker doesn't carry the empty whitespace left behind by the annotation
 * parser when it strips `@kind function NAME(...) { ... }` blocks (the
 * stripper replaces those spans with spaces to preserve line numbers).
 */
export function collapseBlankLines(source: string): string {
  return source.replace(/\n(?:[ \t]*\n){2,}/g, '\n\n')
}

/**
 * Whether a generated body always leaves before its end, so a `return` added after it could never
 * run: see {@link alwaysLeaves}.
 */
export function endsWithReturn(body: string): boolean {
  return alwaysLeaves(body)
}

/**
 * Dispatches per-node code generation to the appropriate generator. Custom
 * node templates are looked up via `templateResolver` and (when
 * `classDefinitions` is provided) hoisted to module top level.
 */
export function generateNodeCode(...args: Parameters<typeof generateHeldNodeCode>): string {
  return releaseText(generateHeldNodeCode(...args))
}

/**
 * {@link generateNodeCode} as held code (`holdText`), for what still lays it out: each node's text
 * is found once, here, and a node's children come held already.
 */
export function generateHeldNodeCode(
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
  templateResolver?: TemplateResolver,
  classDefinitions?: Map<string, string>,
  mode: GenerateMode = 'workflow',
  generators: GeneratorLookup = builtinGenerators,
): string {
  ctx.countEmitted?.()
  // A container's children are modules like any step; the child context
  // marks the block and carries the container's bindings (a loop's item,
  // a catch arm's error) that a generator may add through `override`.
  const childCtx = CONTAINER_TYPES.has(node.type) ? childContext(ctx) : ctx
  const recurseWith =
    (child: typeof generateNodeCode) =>
    (n: WorkflowNode, ir2: WorkflowIR, override?: GenerationContext): string =>
      child(n, ir2, override ?? childCtx, templateResolver, classDefinitions, mode, generators)

  const generator = generators.get(node.type)
  let generated: string
  if (generator?.generate.held) {
    const recurse = recurseWith(generateHeldNodeCode)
    generated = generator.generate.held({ node, ir, ctx, mode, recurse })
  } else {
    const recurse = recurseWith(generateNodeCode)
    const plain = generator
      ? generator.generate({ node, ir, ctx, mode, recurse })
      : templateNodeCode(node, ctx, templateResolver, classDefinitions, mode)
    generated = holdNodeText(plain, node, ctx)
  }
  const code = withRoundValue(generated, node, ir, ctx)
  ctx.countWritten?.(code)
  return code
}

/**
 * A node's code inside a loop's body, followed by the line that makes its
 * value the round's: only for a node that gives a value and whose code
 * declares it in this scope. A wait sets it itself, before its arms run, so a
 * value one of its arms gives comes later and wins; a parallel sets it itself
 * too, before an Exit in one of its arms can leave the loop.
 */
const SETS_OWN_ROUND: ReadonlySet<string> = new Set(['wait_for_event', 'parallel'])

function withRoundValue(
  code: string,
  node: WorkflowNode,
  ir: WorkflowIR,
  ctx: GenerationContext,
): string {
  if (!ctx.loopRound || SETS_OWN_ROUND.has(node.type) || !nodeYieldsValue(ir, node)) return code
  const varName = ctx.varName(node.id)
  if (!declaresBinding(code, varName)) return code
  return `${code}\nif (${varName} !== undefined) ${ctx.loopRound} = ${varName};`
}

function templateNodeCode(
  node: WorkflowNode,
  ctx: GenerationContext,
  templateResolver: TemplateResolver | undefined,
  classDefinitions: Map<string, string> | undefined,
  mode: GenerateMode,
): string {
  if (templateResolver) {
    const template = templateResolver.getTemplate(node.type, node.provider)
    if (template) {
      const options = {
        runtime: templateResolver.getRuntime?.(node.type),
        configSchema: templateResolver.getConfigSchema?.(node.type),
      }
      // Every template node is its own module, workflow or function, top
      // level or in a container: the entry imports and calls it, so template
      // code never piles up in the entry file.
      if (ctx.emitModules) {
        return generateCustomNodeModule(node, template, ctx, mode, options)
      }
      if (classDefinitions) {
        const parts = generateCustomNodeParts(node, template, ctx, mode, options)
        if (!classDefinitions.has(parts.className)) {
          classDefinitions.set(parts.className, parts.classDefinition)
        }
        return parts.imports.join('\n') + '\n' + parts.stepCode
      }
      return generateCustomNode(node, template, ctx, mode, options)
    }
  }
  // Named, so the editor can select the node: an uninstalled marketplace
  // node, or one installed with no code for this provider, ends up here.
  throw new GenerateInputError(
    `Codegen not yet implemented for node type: ${node.type} (node “${node.name}”)`,
    'node',
    { nodeId: node.id },
  )
}

/**
 * Every node of a graph with its `{{…}}` expressions resolved (`resolveNodeExpressions`), each with
 * what its own containers bind.
 */
export function resolveGraphExpressions<
  T extends Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId' | 'nameStyle'>,
>(
  ir: T,
  varNameFor: (nodeId: string) => string,
  /** A registry or custom node's settings, which say what fields are JSON. */
  configSchemaOf?: (type: string) => ConfigSchema | undefined,
): T {
  const bindingsOf = blockBindingsOf(ir, containerArms(ir as unknown as WorkflowIR))
  return {
    ...ir,
    nodes: ir.nodes.map((node) =>
      resolveNodeExpressions(node, varNameFor, bindingsOf(node.id), configSchemaOf?.(node.type)),
    ),
  }
}

/**
 * Walks a node's `data` and replaces `{{ <expr> }}` template strings with
 * their resolved JS expressions, using the generation context's var names.
 * Run on a per-node copy when the IR contains template expressions.
 */
export function resolveNodeExpressions(
  node: WorkflowNode,
  varNameFor: (nodeId: string) => string,
  /** What the node's containers bind, as `inputs` key → the name it has in the body (`blockBindingsOf`). */
  bindings: Readonly<Record<string, string>> = {},
  configSchema?: ConfigSchema,
): WorkflowNode {
  // Inside a step module an earlier node's value arrives as `inputs.<var>`
  // (the module reads it, the call site binds it); everywhere else — an
  // inline step, a template's fields — it is the bare variable in scope.
  const asModule = node.type === 'step' && node.data.inline !== true
  // A template node's fields are written out as values, not code text: an
  // expression there must stay recognisable as code, or it ships quoted.
  const template = !isBuiltinNodeType(node.type)
  // `{{inputs.name}}` names a value as it is called, never a node: written as it stands, with no
  // id looked up. A module is handed it under that name (a step's as `inputs.<name>`, a template
  // node's taken out of its own `inputs`). Code in the body reads the name where it stands, and
  // what a container binds under the name the body has for it: `index` is the loop's counter.
  const inputFor = (name: string): string => {
    if (asModule) return `inputs.${name}`
    if (template) return name
    return Object.hasOwn(bindings, name) ? bindings[name]! : name
  }
  const refFor: ExpressionNameResolver = (ref, input) => {
    if (input) return inputFor(ref)
    return asModule && !RESERVED_EXPRESSION_REFS.has(ref)
      ? `inputs.${varNameFor(ref)}`
      : varNameFor(ref)
  }
  if (template) return { ...node, data: resolveTemplateFields(node, refFor, configSchema) }
  // Text fields (an HTTP URL, header and query values; `BUILTIN_TEXT_FIELDS`)
  // become template strings; every other built-in string is code text.
  const textFields = textFieldsOf(node.type)
  const resolve = (value: string, field?: string): string | FieldExpression => {
    if (field !== undefined && textFields?.fields.has(field)) {
      return compileInterpolatedField(value, refFor)
    }
    return resolveExpressions(value, refFor)
  }
  const resolveRecord = (value: object, field: string): Record<string, unknown> => {
    const resolved: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      resolved[k] = typeof v === 'string' ? resolve(v, field) : v
    }
    return resolved
  }
  const resolvedData: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node.data)) {
    if (typeof value === 'string') {
      resolvedData[key] = resolve(value, key)
    } else if (Array.isArray(value)) {
      resolvedData[key] = value.map((item) => {
        if (typeof item === 'object' && item !== null) {
          const resolved: Record<string, unknown> = {}
          for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
            resolved[k] = typeof v === 'string' ? resolve(v, key) : v
          }
          return resolved
        }
        return typeof item === 'string' ? resolve(item, key) : item
      })
    } else if (isTextMap(node.type, key, value)) {
      // header/query maps: each string value is text like the URL.
      resolvedData[key] = resolveRecord(value, key)
    } else if (isValueMap(node.type, key, value)) {
      // A call's inputs: a whole `{{…}}` is its value, as a template node's field is.
      const resolved: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(value)) {
        resolved[k] = typeof v === 'string' ? compileFieldExpressions(v, refFor) : v
      }
      resolvedData[key] = resolved
    } else {
      resolvedData[key] = value
    }
  }
  return { ...node, data: resolvedData }
}

/**
 * Which primitive a node's emitted code carries its label on, read from the
 * text the generators produced: the manifest records a step name only when
 * a literal actually exists for run telemetry to match.
 */
export function detectKind(part: string, label: string): StepKind | undefined {
  // As a literal, or inside a loop, where the label carries the iteration: `Label (id) [${i}]`.
  const says = (call: string) =>
    part.includes(`${call}("${label}"`) || part.includes(`${call}(\`${label} [`)
  if (part.includes(`flow.block("${label}"`)) return 'block'
  if (part.includes(`flow.inline("${label}"`) || part.includes(inlineMark(label, 'start'))) {
    return 'inline'
  }
  if (says('flow.step')) return 'do'
  if (says('flow.sleep') || says('flow.sleepUntil')) return 'sleep'
  if (says('flow.waitForEvent')) return 'waitForEvent'
  return undefined
}

/** Columns a line of generated code may take once indented into its function. */
const LINE_WIDTH = 100

// A step module's call (`stepArgs(…)`) or a custom node module's (`{ env, inputs }`).
const MODULE_CALL_LINE =
  /^([ \t]*)((?:(?:const )?[A-Za-z0-9_]+ = )?await flow\.step\(.*?, \((?:ctx)?\) =>) (\$[A-Za-z0-9_]+\((?:stepArgs\(\{ env, event, inputs: \{[^}]*\}, (?:step, )?ctx \}\)|\{ env(?:, inputs: \{[^}]*\})? \})\))\);$/
// The pattern rescans a line for every `, (` in it: a line longer than any call the generator
// writes (a person's inline code can be one huge line) is left as it is.
const MOST_WRAPPED_LINE = 4096

/**
 * Wraps the module calls that outgrow the line, as a person would format
 * them: the call on its own line after the arrow, the `$var({ … })` call
 * itself kept whole. Runs on the finished body, once a dropped `const`
 * prefix or a hoist has settled the line's final shape; `indentWidth` is the
 * indentation the body receives when it is placed in its function.
 */
export function wrapModuleCalls(body: string, indentWidth: number): string {
  const fits = (line: string) => line.length + indentWidth <= LINE_WIDTH
  return body
    .split('\n')
    .map((line) => {
      if (fits(line) || line.length > MOST_WRAPPED_LINE) return line
      const call = MODULE_CALL_LINE.exec(line)
      if (!call) return line
      const [, indent, head, invoke] = call
      return `${indent}${head}\n${indent}  ${invoke},\n${indent});`
    })
    .join('\n')
}
