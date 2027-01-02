export type {
  GeneratedArtifact,
  GeneratedFile,
  GeneratedFileRole,
  GeneratedBundle,
  ProviderConfig,
  DeployResult,
  ResolvedCallTarget,
  ResolvedCallTargets,
  DeployProgressEvent,
  DeployRunOptions,
  WorkflowStatus,
  RunStepDetail,
  RunStepAttempt,
  RunStepDetailKind,
  RunStepDetailStatus,
  LocalDevSession,
  ProcessLogEntry,
  LocalDevOptions,
  ProcessGroupWatcher,
  DeploymentConfigUiSchema,
  DeploymentConfigUiGroup,
  DeploymentConfigUiField,
  DeploymentConfigUiFieldOption,
  DeploymentConfigUiWidget,
  DeploymentConfigUiVisibility,
  DeploymentConfigValidator,
  DeploymentConfigPreview,
  DeployConfigResponse,
  ItemDeploySettings,
  FunctionCallRequest,
  OwnRunRef,
  RunFlushRequest,
  FunctionCallResult,
  FunctionCallResponse,
  DiagnosticSource,
  SourceDiagnostic,
} from './types.js'
export { DIAGNOSTIC_SOURCES } from './types.js'

export type {
  WorkflowProvider,
  BindingProfile,
  ProviderCapabilities,
  ProviderHandlerKind,
  CredentialsCheckResult,
  CredentialsInspection,
  InspectOptions,
  HandlerConversionResult,
  LocalDevProvider,
} from './provider.js'
export { supportsLocalDev } from './provider.js'
export type {
  TestSessionRunner,
  TestSessionRuntime,
  TestSessionTarget,
  TestDatabaseNeed,
  TestDatabaseSupport,
  TestSessionHandle,
  StartedTestSessionHandle,
  TestSessionStart,
  TestSessionResponse,
  TestSessionLogPage,
  TestRunStep,
  TestInstanceSteps,
  TestScheduleFire,
} from './test-session.js'
export {
  TEST_SESSION_RUNTIMES,
  TEST_STEP_ERROR_LIMIT,
  TEST_STEP_OUTPUT_LIMIT,
  TestSessionRefusal,
} from './test-session.js'
export type { CodeGenerator, GenerateMode } from './code-generator.js'
export type { TemplateResolver } from './template-resolver.js'

export {
  topologicalSort,
  buildAdjacencyList,
  getEdgeLabels,
  upstreamVarNames,
  upstreamVarNamesOf,
  upstreamScopeOf,
  upstreamScopeIn,
  bindersAcrossMerges,
  MAX_MERGE_SCOPE_PASSES,
  MAX_MERGE_SCOPE_WORK,
  containerArms,
  blockChain,
  afterJoinsFor,
  collectChain,
  computeInDegree,
  CONTAINER_TYPES,
} from './dag.js'
export type { ArmBlock, NodeBindings } from './dag.js'
export {
  sanitizeIdentifier,
  deduplicateStepNames,
  isExportedName,
  isExportedNode,
  exportKeyFor,
  EXPORT_KEY_RE,
  isValidExportKey,
  DEFAULT_EXPORTED_NODE_TYPES,
  EXPORTABLE_NODE_TYPES,
  isExportableNodeType,
  stripExportPrefix,
  RESERVED_VAR_NAMES,
} from './sanitize.js'
export {
  toBundle,
  bundleEntry,
  bundleCodeFiles,
  assertSafeBundlePath,
  validateBundle,
  projectBundleFiles,
  bundleDeployFiles,
  bundlePackageManifest,
} from './bundle.js'
export {
  GenerateInputError,
  InstanceExistsError,
  ProviderBusyError,
  RunGoneError,
  RunRefusedError,
} from './errors.js'
export {
  BAD_EVENT_TYPE,
  BAD_INSTANCE_ID,
  INSTANCE_ID_HEADER,
  isEventType,
  isInstanceId,
  namedInstanceId,
  sendEventBody,
  type SendEventBody,
} from './run-contract.js'
export { escName } from './var-names.js'
export { computeVarNames, createGenerationContext, childContext } from './context.js'
export type { GenerationContext, GenerationContextOptions } from './context.js'
export { GeneratorRegistry } from './node-generator.js'
export type {
  NodeGenerate,
  NodeGenerator,
  NodeGeneratorArgs,
  GeneratorLookup,
} from './node-generator.js'
export { dedent, holdText, indent, indentHeld, releaseText } from './format.js'
export { contentHash, resolveStepNode, stepLabelBase } from './manifest.js'
export type { StepManifest, StepManifestEntry, StepKind } from './manifest.js'
export { stepLabel, sanitizeStepLabel, derivedStepLabel, maskStepLabels } from './naming.js'
export { outputFieldToType, outputSchemaToType, propertyKey, escapeJsdoc } from './output-types.js'
export {
  AWAITSTEP_IMPORT_PREFIX,
  AWAITSTEP_IMPORTS_FIELD,
  AWAITSTEP_MODULE_DIR,
  CORE_RUNTIME_IMPORT,
  RUNTIME_MODULE_PATH,
  FUNCTION_MODULE_PATH,
  STEP_ARGS,
  callsStepModules,
  functionRuntimeImport,
  runtimeImport,
  workflowRuntimeImport,
} from './runtime.js'
export {
  callsPlatform,
  runsAnotherArtifact,
  checkRequirements,
  collectProviderImports,
  collectRuntimeRequirements,
  describeBindingKind,
  describeProvider,
  formatUnsupportedRequirements,
  importSpecifiers,
  mergeRequirements,
  providerFromAwaitstepImport,
  providerFromSpecifier,
  stripComments,
  withoutComments,
} from './requirements.js'
export type {
  RequirementSupport,
  RequirementTarget,
  RuntimeRequirement,
  UnsupportedRequirement,
} from './requirements.js'
export { GENERATED_GRAPH_MODULES } from './runtime.js'
export { extractImports, importBindings, importOrigin, mergeImports } from './imports.js'
export { generatedCodeProblems, MAX_GENERATED_CODE_PROBLEMS } from './generated-code-problems.js'
export { generatedNameProblems, MAX_NAME_PROBLEMS } from './generated-name-problems.js'
export { placementProblems } from './placement-problems.js'
export { alwaysLeaves, inlineReturnProblems, returnsFromBody } from './inline-returns.js'
export { inlineJumpProblems, jumpsToOuterLoop } from './inline-jumps.js'
export {
  GENERATES_TOO_MUCH,
  MAX_CONTAINER_NESTING,
  MAX_GENERATED_BYTES,
  MAX_INLINE_NAMES,
  MAX_INLINE_STEP_NAMES,
  MAX_REPEATED_NODES,
  MAX_WRITTEN_BYTES,
  assertGenerationLimits,
  generationLimitProblems,
} from './generation-limits.js'
export {
  inlineStepNames,
  reassignableInlineNames,
  topLevelDeclarations,
} from './inline-declarations.js'
export {
  expressionDiagnostics,
  expressionScopes,
  graphExpressionProblems,
  nodeIdsByVarName,
  topologicalRanks,
} from './expression-scope.js'
export type {
  ExpressionGraphShape,
  ExpressionScopes,
  NodeExpressionProblem,
} from './expression-scope.js'
export type { ImportBinding, ImportSource } from './imports.js'
export {
  MAX_STEP_CODE_LENGTH,
  LEGACY_STEP_MODULE_SIGNATURE,
  STEP_MODULE_PARAMS,
  nestedStepProblem,
  STEP_MODULE_SIGNATURE,
  isStepModule,
  stepFunctionName,
  stepReturnsValue,
  stepModuleTemplate,
  INLINE_STEP_SCAFFOLD,
  normalizeStepModule,
  normalizeStepModules,
  renameStepFunction,
  followStepFunctionNames,
  stepBodyFromModule,
  stepModuleProblem,
  stepModuleProblems,
} from './step-module.js'
export { graphScopeOf, inputNamesOf } from './input-names.js'
export { pathScopeOf } from './path-scope.js'
export type { PathScope, PathVerdict } from './path-scope.js'
export type { GraphScope, InputNames, InputNamesGraph } from './input-names.js'
export { followWaitArm, insertNode, insertStep } from './graph-edit.js'
export type { InsertStepResult, NewNode, NewStep, StepPlacement } from './graph-edit.js'
export { removeNode, removalBlocker } from './graph-remove.js'
export type { EmptiedArm, GraphShape, RemoveNodeResult, RenamedNode } from './graph-remove.js'
export { applyGraphOp, applyGraphOps, withFieldEdits } from './graph-ops.js'
export type {
  ApplyGraphOpResult,
  ApplyGraphOpsResult,
  DroppedGraphOp,
  GraphOp,
  OutgoingEdge,
} from './graph-ops.js'
export { nodeReaders } from './graph/readers.js'
export type { NodeReader } from './graph/readers.js'
export { moduleInputReads, moduleInputNames } from './module-inputs.js'
export type { ModuleInputReads } from './module-inputs.js'
export {
  LOOP_COUNTER_VAR,
  LOOP_TURNS_VAR,
  LOOP_RESULTS_VAR,
  LOOP_ROUND_VAR,
  LOOP_EXIT_VAR,
  subWorkflowInstanceVar,
  CATCH_ERROR_VAR,
  CATCH_BINDINGS,
  loopBindings,
  blockBindingsOf,
} from './block-bindings.js'
export { deepestBracket, maskNonCode, mentionsIdentifier } from './code-text.js'

// ── Provider-neutral graph emission ──
// The per-node emitters and their shared helpers. Provider packages compose
// these with their own primitives; the universal generator uses them alone.
export { DEFAULT_STEP_CONFIG, generateStep, resolveStepConfig } from './graph/generators/step.js'
export { generateStepConfig } from './graph/generators/config.js'
export { collectBranchInlineTargets } from './graph/generators/branch.js'
export { hasTemplateExpressions } from './graph/generators/state-tracking.js'
export { appliedStepSettings } from './graph/generators/step-settings.js'
export { callTargetOptions } from './graph/generators/call-params.js'
export type { AppliedStepSettings } from './graph/generators/step-settings.js'
export { assertStepPathsFree, moduleImportLine, modulePathOf } from './graph/module-files.js'
export { boundVarNames, exportPlan, nodeYieldsValue } from './graph/export-plan.js'
export type { ExportPlanEntry } from './graph/export-plan.js'
export { buildOutputConsumption } from './graph/consumption.js'
export { graphModuleNames } from './graph/graph-module-names.js'
export {
  generateHeldNodeCode,
  generateNodeCode,
  collectEnvRefNames,
  envFieldName,
  collapseBlankLines,
  endsWithReturn,
  detectKind,
  resolveGraphExpressions,
  resolveNodeExpressions,
  wrapModuleCalls,
} from './graph/generate-helpers.js'
export { builtinGenerators, createBuiltinGeneratorRegistry } from './graph/generator-registry.js'

// ── Graph emitter internals provider packages compose on ──
// Exported so a provider can test the shared emitter it builds on without
// reaching into another package's source tree.
export { generateBranch } from './graph/generators/branch.js'
export { generateSleep, generateSleepUntil } from './graph/generators/sleep.js'
export { generateHttp } from './graph/generators/http.js'
export { generateWaitForEvent } from './graph/generators/wait-for-event.js'
export { generateSubWorkflow } from './graph/generators/sub-workflow.js'
export { generateSubScript } from './graph/generators/sub-script.js'
export { generateTryCatch } from './graph/generators/try-catch.js'
export { generateLoop } from './graph/generators/loop.js'
export { generateBreak } from './graph/generators/break.js'
export { generateParallel } from './graph/generators/parallel.js'
export { isJsonLiteralBody } from './graph/generators/http-body.js'
export {
  generateCustomNode,
  generateCustomNodeModule,
  generateCustomNodeParts,
  isInlineTemplateNode,
  templateParameter,
  templateStepConfig,
  templateImports,
  type TemplateImports,
} from './graph/generators/custom.js'
export {
  generatePromiseContainer,
  inlineChain,
  prepareContainerContext,
} from './graph/generators/container-utils.js'
export type { ContainerContext } from './graph/generators/container-utils.js'
export {
  extractTemplateBody,
  resolveCtxConfig,
  resolveCtxEnv,
  resolveCtxInputs,
  toJsLiteral,
} from './graph/generators/custom.js'
export { getForkTargets } from './graph/generators/container-utils.js'

// ── Universal (provider-neutral) generation ──
export {
  generateUniversalWorkflow,
  generateUniversalWorkflowBundle,
  UNIVERSAL_ENV_PATH,
  UNIVERSAL_WORKFLOW_PATH,
} from './graph/universal.js'
export type { EnvBinding, UniversalGenerateOptions } from './graph/universal.js'

export {
  generateUniversalFunction,
  generateUniversalFunctionBundle,
  UNIVERSAL_FUNCTION_PATH,
} from './graph/universal.js'
export type { UniversalFunctionOptions } from './graph/universal.js'
export { generatePortableWorkflow } from './graph/universal.js'
export type { PortableWorkflow } from './graph/universal.js'

// ── Neutral handler contract ──
export { handlerModuleScaffold } from './handlers.js'
export {
  INPUTS_MODULE_PATH,
  NO_HTTP_TRIGGER_MESSAGE,
  NO_HTTP_FUNCTION_TRIGGER_MESSAGE,
  TRIGGER_ROOT,
  TRIGGER_RUN_IMPORT,
  TRIGGER_RUN_INPUTS_IMPORT,
  TRIGGER_MODULE_PATH,
  TRIGGER_TURNED_AWAY,
  TRIGGER_TURNED_AWAY_IMPORT,
  triggerBundleFiles,
  triggerFetchScaffold,
  triggerModuleSource,
  triggerScheduledScaffold,
  withTriggerFetch,
} from './trigger-module.js'
export type { TriggerModuleOptions } from './trigger-module.js'
export type { HandlerTarget } from './handlers.js'
export {
  callsTrigger,
  handlerScheduleProblem,
  sameEntrySource,
  triggerEntryChanges,
  type EntryFileChange,
} from './trigger-entries.js'
export {
  triggerConfigured,
  triggerSaveNotices,
  type TriggerSaveInput,
  type TriggerSaveNotice,
} from './trigger-save-notices.js'

export { splitEnvVars } from './env-vars.js'
export { functionBindings, type FunctionBindings } from './graph/function-bindings.js'
export { outOfScopeNameProblems } from './code-field-scope.js'
export { bareNamesRead, type NameRead } from './code-field-names.js'
export { checkSavedCode, checkSavedDocument } from './save-checks.js'
export {
  olderNamesLeftIn,
  toLowercaseNames,
  type LowercaseNamesResult,
  type RenamedInCode,
  type UnsureRename,
} from './lowercase-names.js'
export { durationProblems, requiredFieldProblems } from './node-field-problems.js'
export {
  AWAITSTEP_MODULES_DTS,
  EDITOR_LIB,
  envDeclarationLines,
  scopeDeclarationLines,
  type EnvDeclarationInput,
  type ScopeDeclarationInput,
} from './editor-types.js'
