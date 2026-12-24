import { listPlaces, listWorkspaces, whoami } from './account.js'
import {
  deployWorkflow,
  getDeployPreview,
  listDeployTargets,
  mapBinding,
  takeDownWorkflow,
} from './deploy.js'
import { getNode, listNodes } from './nodes.js'
import { getRun, getRunStep, getRunSteps, listRuns, runWorkflow } from './runs.js'
import {
  checkLibraryItem,
  createLibraryItem,
  deleteLibraryFile,
  deleteLibraryItem,
  getLibraryItem,
  listLibrary,
  publishLibraryItem,
  readLibraryFile,
  writeLibraryFile,
} from './library.js'
import { listSkills, readSkill, readSkillFile } from './skills.js'
import {
  commitProjectFiles,
  deleteProjectFile,
  listProjectFiles,
  readProjectFile,
  writeProjectFile,
} from './project-files.js'
import { getTestRun, stopTest, testSchedules, testWorkflow } from './tests.js'
import {
  deleteVariable,
  listVariables,
  listWorkflowVariables,
  setVariable,
  useSharedVariables,
} from './variables.js'
import {
  checkWorkflow,
  createWorkflow,
  deleteWorkflow,
  getWorkflow,
  getWorkflowGraph,
  listWorkflows,
  saveWorkflow,
} from './workflows.js'
import type { McpTool } from './tool.js'

/** Every tool the MCP endpoint offers, in the order clients list them. Add a group's tools here. */
export const MCP_TOOLS: readonly McpTool[] = [
  whoami,
  listPlaces,
  listWorkspaces,
  listSkills,
  readSkill,
  readSkillFile,
  listNodes,
  getNode,
  listWorkflows,
  getWorkflow,
  getWorkflowGraph,
  createWorkflow,
  saveWorkflow,
  listProjectFiles,
  readProjectFile,
  writeProjectFile,
  deleteProjectFile,
  commitProjectFiles,
  checkWorkflow,
  testWorkflow,
  getTestRun,
  testSchedules,
  stopTest,
  listVariables,
  listWorkflowVariables,
  useSharedVariables,
  setVariable,
  deleteVariable,
  listLibrary,
  getLibraryItem,
  readLibraryFile,
  checkLibraryItem,
  createLibraryItem,
  writeLibraryFile,
  publishLibraryItem,
  deleteLibraryFile,
  deleteLibraryItem,
  listDeployTargets,
  getDeployPreview,
  mapBinding,
  deployWorkflow,
  runWorkflow,
  listRuns,
  getRun,
  getRunSteps,
  getRunStep,
  takeDownWorkflow,
  deleteWorkflow,
] as McpTool[]
