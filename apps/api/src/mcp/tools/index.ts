import { listPlaces, listWorkspaces, whoami } from './account.js'
import { deployWorkflow, listDeployTargets, takeDownWorkflow } from './deploy.js'
import { getNode, listNodes } from './nodes.js'
import { getRun, getRunStep, getRunSteps, listRuns, runWorkflow } from './runs.js'
import { listSkills, readSkill, readSkillFile } from './skills.js'
import { getDeployPreview, getTestRun, stopTest, testSchedules, testWorkflow } from './tests.js'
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
  checkWorkflow,
  testWorkflow,
  getTestRun,
  testSchedules,
  stopTest,
  listDeployTargets,
  getDeployPreview,
  deployWorkflow,
  runWorkflow,
  listRuns,
  getRun,
  getRunSteps,
  getRunStep,
  takeDownWorkflow,
  deleteWorkflow,
] as McpTool[]
