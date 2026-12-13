import {
  LIBRARY_MODULE_IMPORT_PREFIX,
  MAX_LIBRARY_ICON_BYTES,
  MAX_LIBRARY_VERSIONS,
  MAX_PROJECT_FILES,
  MAX_PROJECT_FILE_BYTES,
  MAX_PROJECT_TOTAL_BYTES,
  PROJECT_CODE_EXTENSIONS,
  PROJECT_FILE_EXTENSIONS,
  customNodeType,
  libraryItemCapabilities,
  type WorkspaceRole,
} from '@awaitstep/ir'
import type {
  LibraryConsumerPlace,
  LibraryFileSummary,
  LibraryImportConvention,
  LibraryItem,
  LibraryOwner,
} from '@awaitstep/db'

/** An item tree's conventions: how modules are imported and the size caps. */
export const LIBRARY_CONVENTIONS = {
  importPrefix: LIBRARY_MODULE_IMPORT_PREFIX,
  extensions: PROJECT_FILE_EXTENSIONS,
  limits: {
    maxFiles: MAX_PROJECT_FILES,
    maxFileBytes: MAX_PROJECT_FILE_BYTES,
    maxTotalBytes: MAX_PROJECT_TOTAL_BYTES,
    maxIconBytes: MAX_LIBRARY_ICON_BYTES,
    maxVersions: MAX_LIBRARY_VERSIONS,
  },
}

/** What a library item route answers with: the item as the caller may use it. */
export function libraryItemRecord(
  item: LibraryItem,
  owner: LibraryOwner,
  latestVersion: string | null,
  role: WorkspaceRole | null,
) {
  return {
    id: item.id,
    kind: item.kind,
    slug: item.slug,
    name: item.name,
    description: item.description,
    owner,
    latestVersion,
    // How code reaches it: a module by import, a node by its IR type.
    importPath: item.kind === 'module' ? `${LIBRARY_MODULE_IMPORT_PREFIX}${item.slug}` : null,
    nodeType: item.kind === 'node' ? customNodeType(item.id) : null,
    viewerCan: libraryItemCapabilities(role),
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  }
}

/** How a module import is written and which files' imports count, as the database judges a usage row. */
export const LIBRARY_IMPORT_CONVENTION: LibraryImportConvention = {
  importPrefix: LIBRARY_MODULE_IMPORT_PREFIX,
  codeExtensions: PROJECT_CODE_EXTENSIONS,
}

export function libraryFileRecord(file: Omit<LibraryFileSummary, 'id' | 'itemId' | 'createdAt'>) {
  return { path: file.path, hash: file.hash, size: file.size, updatedAt: file.updatedAt }
}

export function usagePlace(item: LibraryItem): LibraryConsumerPlace {
  return { itemId: item.id, projectId: item.projectId, workspaceId: item.workspaceId }
}
