import type { CallToolResult } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { apiPath, apiResult, jsonResult } from './tool.js'

/**
 * A file's path as a tool takes it. `.` and `..` parts are refused: a URL
 * resolves them as path steps, so the call would reach another route.
 */
export const filePathInput = (what: string) =>
  z
    .string()
    .min(1)
    .max(512)
    .refine((path) => !path.split('/').some((part) => part === '.' || part === '..'), 'Not a path')
    .describe(what)

/**
 * The hash a file had when it was read. A content hash, never `*` or a list:
 * an If-Match of `*` would match any version and turn the write into the
 * blind overwrite the hash is there to stop.
 */
export const baseHashInput = (readTool: string) =>
  z
    .string()
    .regex(/^[0-9a-f]{16}$/, `The hash ${readTool} gave`)
    .describe(`The hash ${readTool} gave: the change lands only if the file is still that`)

/**
 * `<template>/<path>` with the place: one path segment per folder, each
 * encoded, so a file's name can't reach another route.
 */
export function fileUrl(
  template: string,
  ids: Record<string, string>,
  path: string,
  place: { projectId?: string; workspaceId?: string },
): string {
  const [pathname, query] = apiPath(template, ids, place).split('?')
  const segments = path.split('/').map(encodeURIComponent).join('/')
  return `${pathname}/${segments}${query ? `?${query}` : ''}`
}

/**
 * The headers that keep a write from being a blind overwrite: against the
 * hash that was read, or, with none, only where no file is there yet.
 */
export function writeOnlyIf(baseHash: string | undefined): Record<string, string> {
  return baseHash ? { 'if-match': `"${baseHash}"` } : { 'if-none-match': '*' }
}

/** A delete's answer: the API's 204 has no body to pass on. */
export async function deleted(res: Response): Promise<CallToolResult> {
  return res.status === 204 ? jsonResult({ deleted: true }) : apiResult(res)
}
