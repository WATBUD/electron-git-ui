/* eslint-disable no-unused-vars */
import { createSlice } from '@reduxjs/toolkit'
import { t } from '@renderer/shared/i18n'
import {
  loadCommitHistory,
  checkoutCommit,
  mergeBranch,
  checkMergeInProgress,
  loadTags,
  loadRemoteTagInfo,
  loadRemotes,
  deleteTag,
  createTag,
  abortMerge,
  deleteBranch,
  loadBranches,
  listWorktrees,
  createBranch,
  checkoutBranch,
  deleteRemoteBranch,
  fetchFromRemote,
  pullFromRemote,
  updateBranchFromRemote,
  pushToRemote,
  commitChanges,
  discardFileChanges,
  stageFile,
  unstageFile,
  loadFileStatus,
  fetchCommandHistory,
  clearCommandHistory,
  selectRepository,
  getCachedDiff,
  getFileDiff,
  renameBranch,
  openRepository,
  loadStashes,
  pushStash,
  applyStash,
  popStash,
  dropStash,
  renameStash,
  getStashDiff,
  fetchUserConfig,
  setUserConfig,
  fastForwardAllBranches
} from './gitThunks'

const STORAGE_KEYS = {
  // Legacy flat keys — kept only so we can migrate old installs into the first
  // prefix set. New writes go to PREFIX_SETS / ACTIVE_PREFIX_SET.
  PREFIXES: 'git_prefixes',
  SELECTED_PREFIXES: 'git_selected_prefixes',
  PREFIX_SETS: 'git_prefix_sets',
  ACTIVE_PREFIX_SET: 'git_active_prefix_set',
  PROJECTS: 'git_projects',
  // { [path]: custom display name } — only paths whose name differs from the folder name
  PROJECT_NAMES: 'git_project_names'
}

const loadFromStorage = (key, defaultValue) => {
  try {
    const saved = localStorage.getItem(key)
    return saved ? JSON.parse(saved) : defaultValue
  } catch (e) {
    console.error(`Failed to load ${key} from storage:`, e)
    return defaultValue
  }
}

const saveToStorage = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (e) {
    console.error(`Failed to save ${key} to storage:`, e)
  }
}

// Initial state for git graph
const initialGraphState = {
  commits: [],
  currentHead: null,
  unpushedCount: 0,
  loading: false,
  error: null
}

const DEFAULT_PREFIXES = ['feature/PT-', 'promote-prod/PT-', 'promote-stg2602/PT-']

// Prefix sets let users keep several named combinations of prefixes and switch
// between them from the toolbar. Set 1 seeds from any legacy flat prefixes so
// existing installs keep their data after upgrading.
const loadPrefixSets = () => {
  const saved = loadFromStorage(STORAGE_KEYS.PREFIX_SETS, null)
  if (Array.isArray(saved) && saved.length > 0) {
    return saved.map((set, i) => ({
      name: set?.name || `Set ${i + 1}`,
      prefixes: Array.isArray(set?.prefixes) ? set.prefixes : [],
      selectedPrefixes: Array.isArray(set?.selectedPrefixes) ? set.selectedPrefixes : []
    }))
  }
  return [
    {
      name: 'Set 1',
      prefixes: loadFromStorage(STORAGE_KEYS.PREFIXES, DEFAULT_PREFIXES),
      selectedPrefixes: loadFromStorage(STORAGE_KEYS.SELECTED_PREFIXES, [])
    },
    { name: 'Set 2', prefixes: [], selectedPrefixes: [] }
  ]
}

const INITIAL_PREFIX_SETS = loadPrefixSets()
const INITIAL_ACTIVE_PREFIX_SET = Math.min(
  Math.max(0, loadFromStorage(STORAGE_KEYS.ACTIVE_PREFIX_SET, 0)),
  INITIAL_PREFIX_SETS.length - 1
)

// Persist the sets + active index, and mirror the active set onto the flat
// `prefixes` / `selectedPrefixes` fields that the rest of the app reads.
const syncPrefixSets = (state) => {
  saveToStorage(STORAGE_KEYS.PREFIX_SETS, state.prefixSets)
  saveToStorage(STORAGE_KEYS.ACTIVE_PREFIX_SET, state.activePrefixSet)
  const active = state.prefixSets[state.activePrefixSet] || { prefixes: [], selectedPrefixes: [] }
  state.prefixes = active.prefixes
  state.selectedPrefixes = active.selectedPrefixes
}

const initialState = {
  ...initialGraphState,
  showFooter: false,
  hasMergeInProgress: false,
  error: null,
  branches: [],
  remoteBranches: [],
  // Configured remote names; null until first loaded (treated as "has remote").
  remotes: null,
  projectNames: loadFromStorage(STORAGE_KEYS.PROJECT_NAMES, {}),
  worktrees: [],
  currentBranch: '',
  fileStatus: [],
  loading: false,
  loadingMessage: '',
  // When non-empty, takes precedence over `loadingMessage`. Use this when a
  // caller needs to keep the LoadingModal visible across multiple thunks whose
  // own pending/fulfilled cases would otherwise clear `loadingMessage`.
  loadingOverride: '',
  commandHistory: [],
  previousHistoryIndex: -1,
  repoPath: null,
  mergeStatus: { isInProgress: false, message: '' },
  cachedDiff: null,
  prefixSets: INITIAL_PREFIX_SETS,
  activePrefixSet: INITIAL_ACTIVE_PREFIX_SET,
  // Live mirror of the active set — kept in sync by the prefix reducers so
  // consumers can keep reading state.git.prefixes / selectedPrefixes directly.
  prefixes: INITIAL_PREFIX_SETS[INITIAL_ACTIVE_PREFIX_SET].prefixes,
  selectedPrefixes: INITIAL_PREFIX_SETS[INITIAL_ACTIVE_PREFIX_SET].selectedPrefixes,
  projects: loadFromStorage(STORAGE_KEYS.PROJECTS, []),
  selectedFileDiff: null,
  stashes: [],
  stashLoading: false,
  selectedStashDiff: null,
  localTags: [],
  remoteTags: [],
  localOnlyTags: [],
  remoteOnlyTags: [],
  divergentTags: [],
  // Array of { name, localHash, remoteHash } for every divergent tag. Lets
  // the UI list local-vs-remote commit hashes without a second IPC.
  divergentTagDetails: [],
  tagsLoading: false,
  userConfig: { name: '', email: '' },
  // Imperative result dialog (success/info/warning/error). Driven by thunks
  // via showResultDialog/closeResultDialog; rendered by ResultDialog in the
  // main page so we don't need antd's static Modal API.
  resultDialog: null
}

const gitSlice = createSlice({
  name: 'git',
  initialState,
  reducers: {
    updatePreviousHistoryIndex: (state, action) => {
      state.previousHistoryIndex = action.payload
    },
    toggleFooter: (state) => {
      state.showFooter = !state.showFooter
    },
    setMergeInProgress: (state, action) => {
      state.hasMergeInProgress = action.payload
    },
    setMergeStatus: (state, action) => {
      state.mergeStatus = action.payload
    },
    setError: (state, action) => {
      state.error = action.payload
    },
    clearError: (state) => {
      state.error = null
    },
    setLoading: (state, action) => {
      state.loadingMessage = action.payload || ''
    },
    stopLoading: (state) => {
      state.loadingMessage = ''
    },
    setLoadingOverride: (state, action) => {
      state.loadingOverride = action.payload || ''
    },
    clearLoadingOverride: (state) => {
      state.loadingOverride = ''
    },
    clearCachedDiff: (state) => {
      state.cachedDiff = null
    },
    addPrefix: (state, action) => {
      const prefix = action.payload
      const active = state.prefixSets[state.activePrefixSet]
      if (active && prefix && !active.prefixes.includes(prefix)) {
        active.prefixes.push(prefix)
        syncPrefixSets(state)
      }
    },
    removePrefix: (state, action) => {
      const active = state.prefixSets[state.activePrefixSet]
      if (!active) return
      active.prefixes = active.prefixes.filter((p) => p !== action.payload)
      active.selectedPrefixes = active.selectedPrefixes.filter((p) => p !== action.payload)
      syncPrefixSets(state)
    },
    toggleSelectedPrefix: (state, action) => {
      const active = state.prefixSets[state.activePrefixSet]
      if (!active) return
      const prefix = action.payload
      if (active.selectedPrefixes.includes(prefix)) {
        active.selectedPrefixes = active.selectedPrefixes.filter((p) => p !== prefix)
      } else {
        active.selectedPrefixes.push(prefix)
      }
      syncPrefixSets(state)
    },
    setActivePrefixSet: (state, action) => {
      const idx = action.payload
      if (idx >= 0 && idx < state.prefixSets.length) {
        state.activePrefixSet = idx
        syncPrefixSets(state)
      }
    },
    addProject: (state, action) => {
      const path = action.payload
      if (path && !state.projects.includes(path)) {
        state.projects.push(path)
        saveToStorage(STORAGE_KEYS.PROJECTS, state.projects)
      }
    },
    removeProject: (state, action) => {
      state.projects = state.projects.filter((p) => p !== action.payload)
      saveToStorage(STORAGE_KEYS.PROJECTS, state.projects)
      if (state.projectNames[action.payload]) {
        delete state.projectNames[action.payload]
        saveToStorage(STORAGE_KEYS.PROJECT_NAMES, state.projectNames)
      }
    },
    // Custom display name for a project ('' resets it to the folder name).
    setProjectName: (state, action) => {
      const { path, name } = action.payload || {}
      if (!path) return
      const trimmed = (name || '').trim()
      if (trimmed) state.projectNames[path] = trimmed
      else delete state.projectNames[path]
      saveToStorage(STORAGE_KEYS.PROJECT_NAMES, state.projectNames)
    },
    // Point an existing project at a new folder, keeping its position in the list.
    // If the new path is already listed, the old entry is simply dropped.
    relocateProject: (state, action) => {
      const { oldPath, newPath } = action.payload || {}
      if (!oldPath || !newPath || oldPath === newPath) return
      if (state.projects.includes(newPath)) {
        state.projects = state.projects.filter((p) => p !== oldPath)
      } else {
        state.projects = state.projects.map((p) => (p === oldPath ? newPath : p))
      }
      saveToStorage(STORAGE_KEYS.PROJECTS, state.projects)
      // The custom name follows the project to its new folder.
      if (state.projectNames[oldPath]) {
        if (!state.projectNames[newPath]) state.projectNames[newPath] = state.projectNames[oldPath]
        delete state.projectNames[oldPath]
        saveToStorage(STORAGE_KEYS.PROJECT_NAMES, state.projectNames)
      }
    },
    reorderProjects: (state, action) => {
      state.projects = action.payload
      saveToStorage(STORAGE_KEYS.PROJECTS, state.projects)
    },
    setSelectedFileDiff: (state, action) => {
      state.selectedFileDiff = action.payload
    },
    showResultDialog: (state, action) => {
      // payload: { variant: 'success'|'info'|'warning'|'error', title, content }
      state.resultDialog = action.payload
    },
    closeResultDialog: (state) => {
      state.resultDialog = null
    }
  },
  extraReducers: (builder) => {
    builder
      .addCase(loadCommitHistory.pending, (state) => {
        state.loadingMessage = t('loading.history')
        state.error = null
      })
      .addCase(loadCommitHistory.fulfilled, (state, action) => {
        state.loadingMessage = ''
        const data = action.payload?.data ?? {}
        state.commits = data.commits || []
        state.currentHead = data.currentHead
        state.currentBranch = data.currentBranch
        state.unpushedCount = data.unpushedCount || 0
      })
      .addCase(loadCommitHistory.rejected, (state, action) => {
        state.error = action.payload
      })
      .addCase(checkoutCommit.pending, (state) => {
        state.error = null
      })
      .addCase(checkoutCommit.fulfilled, (state) => {})
      .addCase(checkoutCommit.rejected, (state, action) => {
        state.error = action.payload
      })
      .addCase(mergeBranch.pending, (state) => {
        state.loadingMessage = t('loading.merge')
        state.error = null
      })
      .addCase(mergeBranch.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(mergeBranch.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })

      .addCase(renameBranch.pending, (state) => {
        state.loadingMessage = t('loading.renameBranch')
        state.error = null
      })
      .addCase(renameBranch.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(renameBranch.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })

    // Existing reducers
    builder
      .addCase(loadTags.pending, (state) => {
        // Silent — don't set loadingMessage so the BranchList renders branches
        // immediately without waiting for the slow ls-remote tag query.
        state.tagsLoading = true
      })
      .addCase(loadTags.fulfilled, (state, action) => {
        state.tagsLoading = false
        const data = action.payload?.data
        state.localTags = data?.localTags || []
        const remoteTags = data?.remoteTags || []
        state.remoteTags = remoteTags.filter((tag, index, self) => self.indexOf(tag) === index)
        state.localOnlyTags = data?.localOnlyTags || []
        state.remoteOnlyTags = data?.remoteOnlyTags || []
        state.divergentTags = data?.divergentTags || []
        state.divergentTagDetails = data?.divergentTagDetails || []
      })
      .addCase(loadTags.rejected, (state, action) => {
        // Silent — failure shouldn't reset loadingMessage (it wasn't set).
        state.tagsLoading = false
        state.error = action.payload
      })
      // Background remote tag info — does NOT touch loadingMessage / error.
      .addCase(loadRemotes.fulfilled, (state, action) => {
        state.remotes = action.payload
      })
      .addCase(loadRemoteTagInfo.fulfilled, (state, action) => {
        const data = action.payload?.data
        if (!data) return
        state.remoteOnlyTags = data.remoteOnlyTags || []
        state.divergentTags = data.divergentTags || []
        state.divergentTagDetails = data.divergentTagDetails || []
      })
      .addCase(deleteTag.pending, (state) => {
        state.loadingMessage = t('loading.deleteTag')
        state.error = null
      })
      .addCase(deleteTag.fulfilled, (state) => {
        // Keep loading message until refresh completes
        // Tags will be reloaded after deletion
      })
      .addCase(deleteTag.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(createTag.pending, (state) => {
        state.loadingMessage = t('loading.createTag')
        state.error = null
      })
      .addCase(createTag.fulfilled, (state) => {
        state.loadingMessage = ''
        // Tags will be reloaded after creation
      })
      .addCase(createTag.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(abortMerge.fulfilled, (state) => {
        state.hasMergeInProgress = false
      })
      .addCase(abortMerge.rejected, (state, action) => {
        state.error = action.payload
      })
      .addCase(checkMergeInProgress.fulfilled, (state, action) => {
        const data = action.payload?.data
        state.hasMergeInProgress = data?.hasMergeInProgress || false
      })
      .addCase(checkMergeInProgress.rejected, (state, action) => {
        state.error = action.payload
      })
      .addCase(fetchUserConfig.fulfilled, (state, action) => {
        const data = action.payload?.data
        state.userConfig = {
          name: data?.name || '',
          email: data?.email || ''
        }
      })
      .addCase(setUserConfig.fulfilled, (state, action) => {
        const data = action.payload?.data
        state.userConfig = {
          name: data?.name || '',
          email: data?.email || ''
        }
      })
      .addCase(setUserConfig.rejected, (state, action) => {
        state.error = action.payload
      })
      .addCase(deleteBranch.rejected, (state, action) => {
        state.error = action.payload
      })
      // loadBranches
      .addCase(loadBranches.pending, (state) => {
        state.loadingMessage = t('loading.branches')
        state.error = null
      })
      .addCase(loadBranches.fulfilled, (state, action) => {
        state.loadingMessage = ''
        const data = action.payload?.data
        state.currentBranch = data?.currentBranch
        state.branches = data?.branches
        state.remoteBranches = data?.remoteBranches
        // remoteOnlyTags / divergentTags are intentionally NOT cleared here —
        // they are filled asynchronously by loadRemoteTagInfo so the inline
        // branch list can render immediately without waiting for ls-remote.
      })
      .addCase(loadBranches.rejected, (state, action) => {
        state.loadingMessage = ''
        // Repo folder is gone — drop the active repo so the branch view hides
        // and the app falls back to project selection instead of erroring on it.
        if (typeof action.payload === 'string' && action.payload.includes('folder not found')) {
          state.repoPath = null
          state.branches = []
          state.remoteBranches = []
          state.currentBranch = ''
          state.worktrees = []
        }
        state.error = action.payload
      })
      // listWorktrees (silent — never touches loadingMessage/error so it can
      // run alongside loadBranches without flicker)
      .addCase(listWorktrees.fulfilled, (state, action) => {
        state.worktrees = action.payload?.data?.worktrees || []
      })
      // createBranch
      .addCase(createBranch.pending, (state, action) => {
        state.loadingMessage = t('loading.createBranch')
        state.error = null
      })
      .addCase(createBranch.fulfilled, (state, action) => {
        state.loadingMessage = ''
        // No state update needed, branches will be reloaded
      })
      .addCase(createBranch.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(checkoutBranch.pending, (state) => {
        state.loadingMessage = t('loading.checkoutBranch')
        state.error = null
      })
      .addCase(checkoutBranch.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(checkoutBranch.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // deleteRemoteBranch
      .addCase(deleteRemoteBranch.pending, (state) => {
        state.loadingMessage = t('loading.deleteRemoteBranch')
        state.error = null
      })
      .addCase(deleteRemoteBranch.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(deleteRemoteBranch.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // fetchFromRemote
      .addCase(fetchFromRemote.pending, (state) => {
        state.loadingMessage = t('thunk.ffFetching')
        state.error = null
      })
      .addCase(fetchFromRemote.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(fetchFromRemote.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // fastForwardAllBranches
      .addCase(fastForwardAllBranches.pending, (state) => {
        state.loadingMessage = t('thunk.ffRunning')
        state.error = null
      })
      .addCase(fastForwardAllBranches.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(fastForwardAllBranches.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // updateBranchFromRemote: no global loading overlay (the row button shows its
      // own spinner); a failure surfaces through the shared error modal.
      .addCase(updateBranchFromRemote.rejected, (state, action) => {
        state.error = action.payload
      })
      // pullFromRemote
      .addCase(pullFromRemote.pending, (state) => {
        state.loadingMessage = t('loading.pull')
        state.error = null
      })
      .addCase(pullFromRemote.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(pullFromRemote.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(pushToRemote.pending, (state) => {
        state.loadingMessage = t('loading.push')
        state.error = null
      })
      .addCase(pushToRemote.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(pushToRemote.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(commitChanges.pending, (state) => {
        state.loadingMessage = t('loading.commit')
        state.error = null
      })
      .addCase(commitChanges.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(commitChanges.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(loadFileStatus.pending, (state) => {
        state.loadingMessage = t('loading.fileStatus')
        state.error = null
      })
      .addCase(loadFileStatus.fulfilled, (state, action) => {
        state.loadingMessage = ''
        state.fileStatus = action.payload?.data?.files ?? []
      })
      .addCase(loadFileStatus.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // stageFile
      .addCase(stageFile.pending, (state) => {
        state.loadingMessage = t('loading.stage')
        state.error = null
      })
      .addCase(stageFile.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(stageFile.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // unstageFile
      .addCase(unstageFile.pending, (state) => {
        state.loadingMessage = t('loading.unstage')
        state.error = null
      })
      .addCase(unstageFile.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(unstageFile.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // discardFileChanges
      .addCase(discardFileChanges.pending, (state) => {
        state.loadingMessage = t('loading.discard')
        state.error = null
      })
      .addCase(discardFileChanges.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(discardFileChanges.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(fetchCommandHistory.fulfilled, (state, action) => {
        state.commandHistory = action.payload?.data ?? []
      })
      .addCase(fetchCommandHistory.rejected, (state, action) => {
        state.error = action.payload
      })
      // clearCommandHistory
      .addCase(clearCommandHistory.fulfilled, (state) => {
        state.commandHistory = []
      })
      .addCase(clearCommandHistory.rejected, (state, action) => {
        state.error = action.payload
      })
      .addCase(selectRepository.pending, (state) => {
        state.loadingMessage = t('loading.selectRepo')
        state.error = null
      })
      .addCase(selectRepository.fulfilled, (state, action) => {
        state.loadingMessage = ''
        const data = action.payload?.data
        state.repoPath = data?.repoPath
        if (state.repoPath && !state.projects.includes(state.repoPath)) {
          state.projects.push(state.repoPath)
          saveToStorage(STORAGE_KEYS.PROJECTS, state.projects)
        }
      })
      .addCase(selectRepository.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(openRepository.pending, (state) => {
        state.loadingMessage = t('loading.openRepo')
        state.error = null
      })
      .addCase(openRepository.fulfilled, (state, action) => {
        state.loadingMessage = ''
        const data = action.payload?.data
        state.repoPath = data?.repoPath
      })
      .addCase(openRepository.rejected, (state, action) => {
        state.loadingMessage = ''
        // Missing folder — never switch into it; keep the branch view hidden.
        if (typeof action.payload === 'string' && action.payload.includes('folder not found')) {
          state.repoPath = null
          state.branches = []
          state.remoteBranches = []
          state.currentBranch = ''
          state.worktrees = []
        }
        state.error = action.payload
      })
      .addCase(getCachedDiff.pending, (state) => {
        state.loadingMessage = t('loading.cachedDiff')
        state.error = null
      })
      .addCase(getCachedDiff.fulfilled, (state, action) => {
        state.loadingMessage = ''
        state.cachedDiff = action.payload?.data ?? ''
      })
      .addCase(getCachedDiff.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(getFileDiff.pending, (state) => {
        state.loadingMessage = t('loading.fileDiff')
        state.error = null
      })
      .addCase(getFileDiff.fulfilled, (state, action) => {
        state.loadingMessage = ''
        state.selectedFileDiff = action.payload?.data ?? ''
      })
      .addCase(getFileDiff.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // loadStashes
      .addCase(loadStashes.pending, (state) => {
        state.loadingMessage = t('loading.stashes')
        state.stashLoading = true
        state.error = null
      })
      .addCase(loadStashes.fulfilled, (state, action) => {
        state.loadingMessage = ''
        state.stashLoading = false
        state.stashes = action.payload?.data ?? []
        state.selectedStashDiff = null // clear the preview when the list reloads
      })
      .addCase(loadStashes.rejected, (state, action) => {
        state.loadingMessage = ''
        state.stashLoading = false
        state.error = action.payload
      })
      // pushStash
      .addCase(pushStash.pending, (state) => {
        state.loadingMessage = t('loading.stash')
        state.error = null
      })
      .addCase(pushStash.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(pushStash.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // applyStash
      .addCase(applyStash.pending, (state) => {
        state.loadingMessage = t('loading.applyStash')
        state.error = null
      })
      .addCase(applyStash.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(applyStash.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // popStash
      .addCase(popStash.pending, (state) => {
        state.loadingMessage = t('loading.popStash')
        state.error = null
      })
      .addCase(popStash.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(popStash.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // dropStash
      .addCase(dropStash.pending, (state) => {
        state.loadingMessage = t('loading.dropStash')
        state.error = null
      })
      .addCase(dropStash.fulfilled, (state) => {
        state.loadingMessage = ''
      })
      .addCase(dropStash.rejected, (state, action) => {
        state.loadingMessage = ''
        state.error = action.payload
      })
      // renameStash
      .addCase(renameStash.pending, (state) => {
        console.log('renameStash.pending', state)
        state.loadingMessage = t('loading.renameStash')
        state.error = null
      })
      .addCase(renameStash.fulfilled, (state) => {
        console.log('renameStash.fulfilled', state)
        state.loadingMessage = ''
      })
      .addCase(renameStash.rejected, (state, action) => {
        console.log('renameStash.rejected', state, action)
        state.loadingMessage = ''
        state.error = action.payload
      })
      .addCase(getStashDiff.pending, (state) => {
        console.log('getStashDiff.pending', state)
        state.error = null
      })
      .addCase(getStashDiff.fulfilled, (state, action) => {
        state.selectedStashDiff = action.payload?.data ?? ''
      })
      .addCase(getStashDiff.rejected, (state, action) => {
        state.error = action.payload
      })
  }
})

export const {
  toggleFooter,
  updatePreviousHistoryIndex,
  setMergeInProgress,
  setMergeStatus,
  setError,
  clearError,
  setLoading,
  stopLoading,
  setLoadingOverride,
  clearLoadingOverride,
  clearCachedDiff,
  addPrefix,
  removePrefix,
  toggleSelectedPrefix,
  setActivePrefixSet,
  addProject,
  removeProject,
  relocateProject,
  setProjectName,
  reorderProjects,
  setSelectedFileDiff,
  showResultDialog,
  closeResultDialog
} = gitSlice.actions

// false only once git confirmed the repo has no remote at all (a purely local repo).
export const selectHasRemote = (state) => state.git.remotes === null || state.git.remotes.length > 0

export default gitSlice.reducer
