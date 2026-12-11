import React, { useState, useEffect } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { ErrorModal } from '../../../../shared/components/ErrorModal'
import { ConfirmDialog } from '../../../../shared/components/ConfirmDialog'
import { ResultDialog } from '../../../../shared/components/ResultDialog'
import { useConfirmDialog } from '../../../../shared/hooks/useConfirmDialog'
import { Toolbar } from '../../components/Toolbar'
import { FileStatus } from '../../components/FileStatus'
import { GitStashes } from '../../components/GitStashes'
import { FooterArea } from '../../layout/FooterArea'
import { AppToolbar } from '../../layout/AppToolbar'
import LeftSideBar from '../../layout/LeftSideBar'
import BranchList from '../../components/BranchList'
import { WorktreeSwitcher } from '../../components/BranchList/WorktreeSwitcher'
import ProjectList from '../../components/ProjectList'
import { GitGraphContainer } from './GitGraphContainer'
import { GitGraphTree } from '../../components/GitGraph'
import {
  checkMergeInProgress,
  deleteBranch,
  loadBranches,
  loadRemotes,
  listWorktrees,
  createBranch,
  mergeBranch,
  checkoutBranch,
  checkoutCommit,
  resetToCommit,
  deleteRemoteBranch,
  fetchFromRemote,
  pullFromRemote,
  pushToRemote,
  commitChanges,
  loadFileStatus,
  stageFile,
  unstageFile,
  discardFileChanges,
  clearError,
  loadCommitHistory,
  renameBranch,
  addPrefix,
  openRepository,
  getFileDiff,
  setSelectedFileDiff,
  loadStashes,
  pushStash,
  applyStash,
  popStash,
  dropStash,
  renameStash,
  getStashDiff,
  loadTags,
  createTag,
  deleteTag,
  closeResultDialog
} from '../../store/git'
import styles from './main-page-git.module.css'
import { useT } from '@renderer/shared/i18n'
import { LoadingModal } from '../../../../shared/components/LoadingModal'
import { GIT_TABS } from '../../constants/tabs'
import { useActiveTabHook } from '../../hooks/useActiveTabHook'
import {
  AlertCircle,
  FileEdit,
  Plus,
  Trash2,
  RefreshCcw,
  Copy,
  HelpCircle,
  File
} from 'lucide-react'

export const MainPageGit = () => {
  const t = useT()
  const [newBranchName, setNewBranchName] = useState('')
  const [activeTab, setActiveTab] = useState(GIT_TABS.PROJECTS)
  const { confirmDialog, requestConfirm, handleConfirm, handleCancel, setToggleValue, getTitle } =
    useConfirmDialog()
  const error = useSelector((state) => state.git.error)

  // Get state from Redux
  const showFooter = useSelector((state) => state.git.showFooter)
  const branches = useSelector((state) => state.git.branches)
  const remoteBranches = useSelector((state) => state.git.remoteBranches)
  const currentBranch = useSelector((state) => state.git.currentBranch)
  const fileStatus = useSelector((state) => state.git.fileStatus)
  const loadingMessage = useSelector((state) => state.git.loadingMessage)
  const loadingOverride = useSelector((state) => state.git.loadingOverride)
  const resultDialog = useSelector((state) => state.git.resultDialog)
  // `loadingOverride` lets a long pipeline (e.g. create-tag → loadTags →
  // loadBranches → refresh expanded commits) keep the LoadingModal visible
  // across multiple thunks even when each thunk's fulfilled case clears
  // `loadingMessage`. Override wins; otherwise fall back to thunk-set message.
  const effectiveLoadingMessage = loadingOverride || loadingMessage
  // `state.git.loading` is never flipped — derive from loadingMessage so
  // inline spinners (e.g. BranchList "Fetching branches...") actually fire.
  const loading = !!effectiveLoadingMessage
  const repoPath = useSelector((state) => state.git.repoPath)
  const mergeStatus = useSelector((state) => state.git.mergeStatus)
  const prefixes = useSelector((state) => state.git.prefixes)
  const selectedPrefixes = useSelector((state) => state.git.selectedPrefixes)
  const projects = useSelector((state) => state.git.projects || [])
  const selectedFileDiff = useSelector((state) => state.git.selectedFileDiff)
  const stashes = useSelector((state) => state.git.stashes)
  const stashLoading = useSelector((state) => state.git.stashLoading)
  const selectedStashDiff = useSelector((state) => state.git.selectedStashDiff)
  const localTags = useSelector((state) => state.git.localTags || [])
  const localOnlyTags = useSelector((state) => state.git.localOnlyTags || [])
  const remoteOnlyTags = useSelector((state) => state.git.remoteOnlyTags || [])
  const divergentTags = useSelector((state) => state.git.divergentTags || [])
  const divergentTagDetails = useSelector((state) => state.git.divergentTagDetails || [])
  const hasMergeInProgress = useSelector((state) => state.git.hasMergeInProgress)
  const dispatch = useDispatch()
  const refreshTab = useActiveTabHook()

  // When a merge starts having conflicts, jump to the files tab so the user
  // can resolve them. Triggers on the false → true transition.
  useEffect(() => {
    if (hasMergeInProgress) {
      setActiveTab(GIT_TABS.FILES)
      dispatch(loadFileStatus())
    }
  }, [hasMergeInProgress, dispatch])

  // A missing repo folder can't show branches/files/etc — always fall back to
  // the Projects tab so the user can pick another repo.
  useEffect(() => {
    if (typeof error === 'string' && error.includes('folder not found')) {
      setActiveTab(GIT_TABS.PROJECTS)
    }
  }, [error])

  useEffect(() => {
    // Debug: Check if window.git is available
    console.log('window.git available:', !!window.git)
    if (window.git) {
      console.log('Available git methods:', Object.keys(window.git))
    }
  }, [])

  useEffect(() => {
    if (repoPath) {
      dispatch(loadBranches())
      dispatch(listWorktrees())
      dispatch(loadFileStatus())
      dispatch(checkMergeInProgress())
      dispatch(loadTags())
      dispatch(loadRemotes())
    }
  }, [repoPath, dispatch])

  // A remote can be added/removed outside the app (terminal, another tool):
  // re-check when the window regains focus so Fetch/Pull/Push gating stays right.
  useEffect(() => {
    if (!repoPath) return
    const onFocus = () => dispatch(loadRemotes())
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [repoPath, dispatch])

  useEffect(() => {
    const handleFocus = () => {
      if (repoPath) refreshTab(activeTab)
    }

    window.addEventListener('focus', handleFocus)
    return () => window.removeEventListener('focus', handleFocus)
  }, [repoPath, activeTab, refreshTab])

  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key >= '0' && e.key <= '9') {
        // Number-row mapping: CTRL+1..9 → projects 1-9, CTRL+0 → project 10.
        const index = e.key === '0' ? 9 : parseInt(e.key) - 1
        if (projects[index]) {
          e.preventDefault()
          if (projects[index] !== repoPath) {
            dispatch(openRepository(projects[index])).then((result) => {
              // Skip the refresh on failure — it would clear the open error.
              if (openRepository.fulfilled.match(result)) refreshTab(activeTab)
            })
          } else {
            refreshTab(activeTab)
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [projects, repoPath, activeTab, refreshTab, dispatch])

  const handleFileClick = async ({ file, isStaged }) => {
    const result = await dispatch(getFileDiff({ file, isStaged }))
    if (getFileDiff.fulfilled.match(result)) {
      // Diff is now loaded and available in selectedFileDiff
    }
  }

  const getStatusText = (file) => {
    if (file.statusType) {
      const { staged, working } = file.statusType
      if (staged === 'U' || working === 'U') return t('page.status.conflict')
      if (staged === 'M') return t('page.status.stagedChanges')
      if (staged === 'A') return t('page.status.stagedAddition')
      if (staged === 'D') return t('page.status.stagedDeletion')
      if (staged === 'R') return t('page.status.stagedRename')
      if (staged === 'C') return t('page.status.stagedCopy')
      if (working === 'M') return t('page.status.workingChanges')
      if (working === 'A') return t('page.status.workingAddition')
      if (working === 'D') return t('page.status.workingDeletion')
      if (working === '?') return t('page.status.untracked')
    }
    return t('page.status.unknown')
  }

  const getStatusIcon = (file) => {
    const { staged, working } = file.statusType

    const iconSize = 14

    if (staged === 'U' || working === 'U') return <AlertCircle size={iconSize} color="#ff3b30" />
    if (staged === 'M' || working === 'M') return <FileEdit size={iconSize} color="#0a84ff" />
    if (staged === 'A' || working === 'A') return <Plus size={iconSize} color="#34c759" />
    if (staged === 'D' || working === 'D') return <Trash2 size={iconSize} color="#ff3b30" />
    if (staged === 'R') return <RefreshCcw size={iconSize} color="#5e5ce6" />
    if (staged === 'C') return <Copy size={iconSize} color="#5e5ce6" />
    if (staged === '?' || working === '?') return <HelpCircle size={iconSize} color="#8e8e93" />
    return <File size={iconSize} color="#8e8e93" />
  }

  const handleTabChange = (tab) => {
    setActiveTab(tab)
    refreshTab(tab)
  }

  // Handle delete tag confirmation request from BranchContextMenu.
  // `mode` ('local' | 'remote' | 'both') comes from the tag submenu and must be
  // forwarded both to requestConfirm (so the message matches) and to deleteTag
  // (so the action matches). Defaults to 'local' — the least destructive choice
  // — if a caller ever omits it.
  const handleRequestDeleteTag = (tagName, refreshCallback, mode = 'local') => {
    requestConfirm({
      type: 'tag',
      name: tagName,
      mode,
      refreshCallback,
      onConfirm: async () => {
        try {
          await dispatch(deleteTag({ tagName, mode }))
          // Wait for both to complete before UI updates
          await dispatch(loadTags())
          await dispatch(loadBranches())
        } catch (error) {
          console.error('Error deleting tag:', error)
          throw error
        }
      }
    })
  }

  // Handle reset-to-commit confirmation request (soft/mixed/hard).
  // Mainstream pattern: always confirm because the operation moves HEAD;
  // hard mode adds an extra warning since working tree is wiped.
  const handleRequestResetToCommit = (commitHash, mode) => {
    const modeText = {
      soft: t('page.reset.soft'),
      mixed: t('page.reset.mixed'),
      hard: t('page.reset.hard')
    }[mode]
    requestConfirm({
      type: 'reset',
      name: `${commitHash?.substring(0, 7)} · ${modeText}`,
      onConfirm: async () => {
        await dispatch(resetToCommit({ commitHash, mode }))
      }
    })
  }

  // Handle drop-stash confirmation via the shared ConfirmDialog UX.
  const handleRequestDropStash = (stashIndex, stashMessage, afterDrop) => {
    requestConfirm({
      type: 'stash',
      name: stashMessage,
      onConfirm: async () => {
        await dispatch(dropStash(stashIndex))
        if (typeof afterDrop === 'function') afterDrop()
      }
    })
  }

  // Handle delete branch confirmation request
  const handleRequestDeleteBranch = (branchName, isRemote = false) => {
    requestConfirm({
      type: 'branch',
      name: branchName,
      isRemote,
      // Force-delete only applies to local branches (`-D` vs `-d`); remote
      // delete (`git push origin --delete`) ignores merge state already.
      toggle: isRemote
        ? null
        : {
            label: t('page.branch.forceDelete'),
            hint: t('page.branch.forceDeleteHint'),
            defaultValue: false
          },
      onConfirm: async ({ toggleValue }) => {
        const result = isRemote
          ? await dispatch(deleteRemoteBranch(branchName))
          : await dispatch(deleteBranch({ branchName, force: !!toggleValue }))
        const action = isRemote ? deleteRemoteBranch : deleteBranch
        if (action.fulfilled.match(result)) {
          await dispatch(loadBranches())
        }
      }
    })
  }

  return (
    <div className={styles.gitUi}>
      <div className={styles.toolbarContainer}>
        <AppToolbar />

        {repoPath && (
          <Toolbar
            onPull={async (strategy) => {
              const result = await dispatch(pullFromRemote(strategy))
              if (pullFromRemote.fulfilled.match(result)) {
                dispatch(loadTags())
                dispatch(loadBranches())
                dispatch(loadFileStatus())
              }
              // Failed pulls must NOT trigger loadBranches/loadFileStatus: their
              // pending reducers clear state.error and would swallow the failure
              // message. checkMergeInProgress leaves error alone, and a conflicted
              // merge/rebase flips hasMergeInProgress → routes to the Files tab.
              dispatch(checkMergeInProgress())
            }}
            onFetch={async (pruneBranches) => {
              await dispatch(fetchFromRemote(pruneBranches))
              dispatch(loadTags())
            }}
            onPush={async (forcePush) => {
              await dispatch(pushToRemote(forcePush)).unwrap()
            }}
            onCommit={async (commitMessage) => {
              await dispatch(commitChanges(commitMessage)).unwrap()
            }}
            onStash={async (includeStaged, customMessage) => {
              try {
                const defaultMessage = includeStaged
                  ? 'Auto stash from toolbar (all changes)'
                  : 'Auto stash from toolbar (unstaged only)'
                const message = customMessage || defaultMessage

                if (includeStaged) {
                  // Stash all files (staged + unstaged)
                  const result = await dispatch(pushStash(message))
                  if (pushStash.fulfilled.match(result)) {
                    dispatch(loadFileStatus())
                  }
                } else {
                  // Exclude staged from stash via the temp-commit dance:
                  //   git commit -m "__temp__" ; git stash ; git reset --soft HEAD~1
                  // This handles partially-staged files correctly (the staged
                  // hunks stay staged, only the unstaged hunks land in stash).
                  const result = await dispatch(pushStash({ message, excludeStaged: true }))
                  if (pushStash.fulfilled.match(result)) {
                    dispatch(loadFileStatus())
                  }
                }
              } catch (error) {
                console.error('Stash error:', error)
                dispatch(loadFileStatus()) // Refresh status in case of error
              }
            }}
            loading={loading}
          />
        )}
      </div>

      <div className={styles.mainLayout}>
        <div className={styles.contentArea}>
          <LeftSideBar
            activeTab={activeTab}
            onTabChange={handleTabChange}
            isRepoSelected={!!repoPath}
          />
          <div className={styles.mainContent}>
            {activeTab === GIT_TABS.PROJECTS && (
              <ProjectList onProjectSelect={() => setActiveTab(GIT_TABS.BRANCH_VIEW)} />
            )}
            {repoPath && (
              <>
                {activeTab === GIT_TABS.BRANCH_VIEW && (
                  <>
                    <WorktreeSwitcher onSwitched={() => refreshTab(activeTab)} />
                    <BranchList
                      branches={branches}
                      remoteBranches={remoteBranches}
                      currentBranch={currentBranch}
                      repoPath={repoPath}
                      onSwitchWorktree={() => refreshTab(activeTab)}
                      loading={loading}
                      localTags={localTags}
                      localOnlyTags={localOnlyTags}
                      remoteOnlyTags={remoteOnlyTags}
                      divergentTags={divergentTags}
                      divergentTagDetails={divergentTagDetails}
                      onCheckout={async (branchName) => {
                        await dispatch(checkoutBranch(branchName))
                      }}
                      onCheckoutCommit={async (commitHash) => {
                        await dispatch(checkoutCommit(commitHash))
                      }}
                      onDelete={async (branchName) => {
                        await dispatch(deleteBranch(branchName))
                      }}
                      onDeleteRemote={async (branchName) => {
                        const result = await dispatch(deleteRemoteBranch(branchName))
                      }}
                      onRequestDeleteTag={handleRequestDeleteTag}
                      onRequestDeleteBranch={handleRequestDeleteBranch}
                      onRequestResetToCommit={handleRequestResetToCommit}
                      onPushTag={async (tagName) => {
                        try {
                          await window.git.pushTag(tagName)
                          // Wait for both to complete before UI updates
                          await dispatch(loadTags())
                          await dispatch(loadBranches())
                        } catch (error) {
                          console.error('Error pushing tag:', error)
                          throw error
                        }
                      }}
                      onRefresh={() => {
                        dispatch(loadBranches())
                      }}
                      onMerge={async (branchName) => {
                        await dispatch(mergeBranch(branchName))
                      }}
                      onRename={async (oldName, newName) => {
                        await dispatch(renameBranch({ oldName, newName }))
                      }}
                      onCreateTag={async (tagName, branchName) => {
                        const result = await dispatch(
                          createTag({ tagName, branchName, message: '' })
                        )
                        // Only refresh on success; loadTags/loadBranches' pending reducer
                        // clears state.error and would swallow the failure message.
                        if (createTag.fulfilled.match(result)) {
                          await dispatch(loadTags())
                          await dispatch(loadBranches())
                        }
                      }}
                      selectedPrefixes={selectedPrefixes}
                      newBranchName={newBranchName}
                      setNewBranchName={(e) => setNewBranchName(e.target.value)}
                      createBranchByNewBranchName={async (fullName) => {
                        const nameToCreate = typeof fullName === 'string' ? fullName : newBranchName
                        if (!nameToCreate.trim()) return

                        const names = nameToCreate
                          .split(',')
                          .map((name) => name.trim())
                          .filter(Boolean)

                        for (const name of names) {
                          await dispatch(createBranch(name))
                        }
                        setNewBranchName('')
                        dispatch(loadBranches())
                      }}
                    />
                  </>
                )}

                {activeTab === GIT_TABS.GRAPH && <GitGraphTree />}

                {activeTab === GIT_TABS.FILES && (
                  <FileStatus
                    fileStatus={fileStatus}
                    repoPath={repoPath}
                    selectedFileDiff={selectedFileDiff}
                    onFileClick={({ file, isStaged }) => handleFileClick({ file, isStaged })}
                    onStageFile={async (files) => {
                      const result = await dispatch(stageFile(files))
                      if (stageFile.fulfilled.match(result)) {
                        dispatch(loadFileStatus())
                      }
                    }}
                    onUnstageFile={async (files) => {
                      const result = await dispatch(unstageFile(files))
                      if (unstageFile.fulfilled.match(result)) {
                        dispatch(loadFileStatus())
                      }
                    }}
                    onDiscardChanges={async (file) => {
                      const result = await dispatch(discardFileChanges(file))
                      if (discardFileChanges.fulfilled.match(result)) {
                        dispatch(loadFileStatus())
                      }
                    }}
                    onRemoveFile={async (file) => {
                      const result = await dispatch(discardFileChanges(file))
                      if (discardFileChanges.fulfilled.match(result)) {
                        dispatch(loadFileStatus())
                      }
                    }}
                    getStatusIcon={getStatusIcon}
                    getStatusText={getStatusText}
                    onRefresh={async () => {
                      await dispatch(loadFileStatus())
                    }}
                    onStashFile={async (file) => {
                      const result = await dispatch(pushStash(file))
                      if (pushStash.fulfilled.match(result)) {
                        dispatch(loadFileStatus())
                      }
                    }}
                    loading={loading}
                  />
                )}

                {activeTab === GIT_TABS.STASHES && (
                  <GitStashes
                    stashes={stashes}
                    loading={stashLoading}
                    selectedStashDiff={selectedStashDiff}
                    onRefresh={() => dispatch(loadStashes())}
                    onPush={async (message) => dispatch(pushStash(message))}
                    onApply={async (stashIndex) => dispatch(applyStash(stashIndex))}
                    onPop={async (stashIndex) => dispatch(popStash(stashIndex))}
                    onDrop={async (stashIndex) => dispatch(dropStash(stashIndex))}
                    onRequestDrop={handleRequestDropStash}
                    onRename={async (stashIndex, newMessage) =>
                      dispatch(renameStash({ stashIndex, newMessage }))
                    }
                    onSelectStash={(stashIndex) => dispatch(getStashDiff(stashIndex))}
                  />
                )}
              </>
            )}
          </div>
        </div>

        <div style={{ display: showFooter ? 'block' : 'none' }}>
          <FooterArea />
        </div>
      </div>
      <LoadingModal message={effectiveLoadingMessage} />
      <ErrorModal error={error} show={!!error} onClose={() => dispatch(clearError())} />
      <ResultDialog
        show={!!resultDialog}
        variant={resultDialog?.variant}
        title={resultDialog?.title}
        content={resultDialog?.content}
        onClose={() => dispatch(closeResultDialog())}
      />

      {/* Global ConfirmDialog for tag and branch deletion */}
      <ConfirmDialog
        show={confirmDialog.show}
        title={getTitle(confirmDialog.type)}
        message={confirmDialog.message}
        confirmText={
          confirmDialog.toggleValue ? t('page.confirm.forceDelete') : t('page.confirm.delete')
        }
        cancelText={t('page.confirm.cancel')}
        variant="danger"
        onConfirm={handleConfirm}
        onCancel={handleCancel}
        toggle={confirmDialog.toggle}
        toggleValue={confirmDialog.toggleValue}
        onToggleChange={setToggleValue}
      />
    </div>
  )
}
