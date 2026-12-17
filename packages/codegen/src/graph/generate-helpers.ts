import type { ExpressionNameResolver, WorkflowIR, WorkflowNode } from '@awaitstep/ir'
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
import type { FieldExpression } from './generators/custom.js'
import {
  compileFieldExpressions,
  compileInterpolatedField,
  generateCustomNode,
  generateCustomNodeModule,
  generateCustomNodeParts,
} from './generators/custom.js'
import { CONTAINER_TYPES } from './generators/branch.js'
import { builtinGenerators } from './generator-registry.js'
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
 * Returns true if the body's last non-empty line is a `return` statement
 * (with or without value, with or without trailing semicolon). Used to
 * suppress redundant trailing returns appended by the codegen when the user's
 * code already exits explicitly.
 *
 * Heuristic: walks the body backwards to find the last non-blank line, strips
 * trailing semicolons, and matches `^return\b`. Doesn't reason about nested
 * blocks (an `if (x) { return }` with no else is correctly NOT detected as
 * always-returning, so the safety-net trailing return remains).
 */
export function endsWithReturn(body: string): boolean {
  const lines = body.split('\n')
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!.trim()
    if (line === '') continue
    const stripped = line.replace(/;+\s*$/, '').trim()
    return /^return\b/.test(stripped)
  }
  return false
}

/**
 * Dispatches per-node code generation to the appropriate generator. Custom
 * node templates are looked up via `templateResolver` and (when
 * `classDefinitions` is provided) hoisted to module top level.
 */
export function generateNodeCode(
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
  const recurse = (n: WorkflowNode, ir2: WorkflowIR, override?: GenerationContext) =>
    generateNodeCode(
      n,
      ir2,
      override ?? childCtx,
      templateResolver,
      classDefinitions,
      mode,
      generators,
    )

  const builtin = generators.get(node.type)
  const code = withRoundValue(
    builtin
      ? builtin.generate({ node, ir, ctx, mode, recurse })
      : templateNodeCode(node, ctx, templateResolver, classDefinitions, mode),
    node,
    ir,
    ctx,
  )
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
  T extends Pick<WorkflowIR, 'nodes' | 'edges' | 'entryNodeId'>,
>(ir: T, varNameFor: (nodeId: string) => string): T {
  const bindingsOf = blockBindingsOf(ir, containerArms(ir as unknown as WorkflowIR))
  return {
    ...ir,
    nodes: ir.nodes.map((node) => resolveNodeExpressions(node, varNameFor, bindingsOf(node.id))),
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
  // Text fields (an HTTP URL, header and query values; `BUILTIN_TEXT_FIELDS`)
  // become template strings; every other built-in string is code text.
  const textFields = template ? undefined : textFieldsOf(node.type)
  const resolve = (value: string, field?: string): string | FieldExpression => {
    if (template) return compileFieldExpressions(value, refFor)
    if (field !== undefined && textFields?.fields.has(field)) {
      return compileInterpolatedField(value, refFor, textFields)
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
    } else if (!template && isTextMap(node.type, key, value)) {
      // header/query maps: each string value is text like the URL.
      resolvedData[key] = resolveRecord(value, key)
    } else if (!template && isValueMap(node.type, key, value)) {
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

const MODULE_CALL_LINE =
  /^([ \t]*)((?:(?:const )?[A-Za-z0-9_]+ = )?await flow\.step\(.*?, \(ctx\) =>) (\$[A-Za-z0-9_]+\(stepArgs\(\{ env, event, inputs: \{[^}]*\}, (?:step, )?ctx \}\)\))\);$/gm
const LEAN_CALL_LINE =
  /^([ \t]*)(await flow\.step\(.*?, async \(ctx\) =>) \{ (await \$[A-Za-z0-9_]+\(stepArgs\(\{ env, event, inputs: \{[^}]*\}, (?:step, )?ctx \}\)\);) \}\);$/gm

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
    .replace(MODULE_CALL_LINE, (line, indent: string, head: string, call: string) =>
      fits(line) ? line : `${indent}${head}\n${indent}  ${call},\n${indent});`,
    )
    .replace(LEAN_CALL_LINE, (line, indent: string, head: string, statement: string) =>
      fits(line) ? line : `${indent}${head} {\n${indent}  ${statement}\n${indent}});`,
    )
}
