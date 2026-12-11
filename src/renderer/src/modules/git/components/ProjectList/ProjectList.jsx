import React from 'react'
import { createPortal } from 'react-dom'
import { useSelector, useDispatch } from 'react-redux'
import {
  addProject,
  setProjectName,
  openRepository,
  selectRepository,
  removeProject,
  relocateProject,
  reorderProjects
} from '../../store/git'
import {
  Folder,
  Plus,
  Trash2,
  GripVertical,
  Folders,
  GitFork,
  RefreshCw,
  Search,
  FolderOpen,
  ArrowDownUp,
  FolderSearch,
  FolderPlus,
  Pencil,
  RotateCcw,
  X
} from 'lucide-react'
import { AuthorPromptModal } from './AuthorPromptModal'
import { LocalRepoModal } from './LocalRepoModal'
import { projectDisplayName, folderName } from '../../../../shared/utils/projectName'
import styles from './ProjectList.module.css'
import { useT } from '@renderer/shared/i18n'

// The project still uses plain JavaScript and does not ship the prop-types
// runtime; the callback is optional and guarded at every call site.
// eslint-disable-next-line react/prop-types
const ProjectList = ({ onProjectSelect }) => {
  const t = useT()
  const projects = useSelector((state) => state.git.projects || [])
  const projectNames = useSelector((state) => state.git.projectNames)
  const currentRepoPath = useSelector((state) => state.git.repoPath)
  const loading = useSelector((state) => state.git.loading)
  const dispatch = useDispatch()
  const [draggedItemIndex, setDraggedItemIndex] = React.useState(null)
  // Saved project paths whose folder no longer exists on disk.
  const [missingPaths, setMissingPaths] = React.useState(() => new Set())
  const [relocateError, setRelocateError] = React.useState('')
  const [showLocalCreate, setShowLocalCreate] = React.useState(false)
  // Right-click menu on a project row, and the inline "rename project" editor.
  const [projectMenu, setProjectMenu] = React.useState(null) // { x, y, path }
  const [renamingPath, setRenamingPath] = React.useState(null)
  const [renameDraft, setRenameDraft] = React.useState('')
  const renameDoneRef = React.useRef(false) // Escape/Enter already handled → ignore the blur that follows
  const [localNotice, setLocalNotice] = React.useState('')
  const [scope, setScope] = React.useState('local')
  const [githubUser, setGithubUser] = React.useState('')
  const [userCode, setUserCode] = React.useState('')
  const [remoteProjects, setRemoteProjects] = React.useState([])
  const [remoteLoading, setRemoteLoading] = React.useState(false)
  const [authenticated, setAuthenticated] = React.useState(false)
  const [cloneBusy, setCloneBusy] = React.useState(false)
  const [cloneError, setCloneError] = React.useState('')
  const [cloneParent, setCloneParent] = React.useState(
    () => localStorage.getItem('git_clone_parent') || ''
  )
  const [remoteSearch, setRemoteSearch] = React.useState('')
  const [visibility, setVisibility] = React.useState('all')
  // Create-repository modal state.
  const [showCreate, setShowCreate] = React.useState(false)
  // Repo path whose author should be confirmed (new project opened / cloned).
  const [authorPromptPath, setAuthorPromptPath] = React.useState('')
  const [newRepoName, setNewRepoName] = React.useState('')
  const [newRepoDesc, setNewRepoDesc] = React.useState('')
  const [newRepoPrivate, setNewRepoPrivate] = React.useState(true)
  const [createBusy, setCreateBusy] = React.useState(false)
  const [createError, setCreateError] = React.useState('')
  // Sort by whether the repo is already cloned locally. Cycles on one button:
  // 'none' → 'local' (already-cloned first) → 'remote' (remote-only first).
  // Defaults to 'remote' so uncloned repos surface first.
  const [sortMode, setSortMode] = React.useState('remote')

  const visibleRemoteProjects = React.useMemo(() => {
    const query = remoteSearch.trim().toLowerCase()
    // A repo counts as "local" when a local project shares its name.
    const isRepoLocal = (project) =>
      projects.some(
        (path) => (path.split(/[/\\]/).pop() || path).toLowerCase() === project.name.toLowerCase()
      )
    const filtered = remoteProjects.filter((project) => {
      if (visibility === 'private' && !project.isPrivate) return false
      if (visibility === 'public' && project.isPrivate) return false
      if (!query) return true
      return `${project.name} ${project.description || ''}`.toLowerCase().includes(query)
    })
    if (sortMode === 'none') return filtered
    return [...filtered].sort((a, b) => {
      const la = isRepoLocal(a) ? 1 : 0
      const lb = isRepoLocal(b) ? 1 : 0
      return sortMode === 'local' ? lb - la : la - lb
    })
  }, [remoteProjects, remoteSearch, visibility, sortMode, projects])

  // Re-check which project folders exist: when the list changes, when the open
  // repo changes (a failed open clears it), and when the window regains focus
  // (the user may have just moved the folder back or remounted a drive).
  React.useEffect(() => {
    let cancelled = false
    const check = async () => {
      if (!window.git?.checkPathsExist) return
      const res = await window.git.checkPathsExist(projects)
      if (cancelled || !res?.success) return
      setMissingPaths((prev) => {
        const next = new Set(res.data.missing)
        const same = next.size === prev.size && [...next].every((p) => prev.has(p))
        return same ? prev : next
      })
    }
    check()
    window.addEventListener('focus', check)
    return () => {
      cancelled = true
      window.removeEventListener('focus', check)
    }
  }, [projects, currentRepoPath])

  const handleRelocate = async (e, oldPath) => {
    e.stopPropagation()
    setRelocateError('')
    const res = await window.git.relocateProjectPath(oldPath)
    if (!res?.success) {
      setRelocateError(res?.message || t('project.relocateFailed'))
      return
    }
    if (res.data.canceled) return
    dispatch(relocateProject({ oldPath, newPath: res.data.path }))
  }

  const handleProjectDoubleClick = (path) => {
    if (missingPaths.has(path)) return
    if (path === currentRepoPath) {
      onProjectSelect?.()
      return
    }
    dispatch(openRepository(path)).then((result) => {
      // Only switch into the Branches tab when the repo actually opened — a
      // missing/invalid folder rejects, and we should stay on the project list.
      if (openRepository.fulfilled.match(result)) {
        onProjectSelect?.()
      }
    })
  }

  React.useEffect(() => {
    if (!projectMenu) return
    const close = () => setProjectMenu(null)
    const onKey = (e) => e.key === 'Escape' && close()
    window.addEventListener('click', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [projectMenu])

  const openProjectMenu = (e, path) => {
    e.preventDefault()
    e.stopPropagation()
    setProjectMenu({ x: e.clientX, y: e.clientY, path })
  }

  const startRename = (path) => {
    setProjectMenu(null)
    setRenameDraft(projectDisplayName(path, projectNames))
    renameDoneRef.current = false
    setRenamingPath(path)
  }

  // Empty or identical-to-folder names fall back to the folder name (no override stored).
  const commitRename = () => {
    const path = renamingPath
    if (!path || renameDoneRef.current) return
    renameDoneRef.current = true
    setRenamingPath(null)
    const next = renameDraft.trim()
    dispatch(setProjectName({ path, name: next === folderName(path) ? '' : next }))
  }

  const handleRemoveProject = (e, path) => {
    e.stopPropagation()
    dispatch(removeProject(path))
  }

  const handleAddProject = async () => {
    const result = await dispatch(selectRepository())
    const data = result.payload?.data
    // A dismissed folder dialog reports 'No change' — only prompt for a real new repo.
    if (
      selectRepository.fulfilled.match(result) &&
      data?.repoPath &&
      data.message !== 'No change'
    ) {
      setAuthorPromptPath(data.repoPath)
    }
  }

  const handleLocalRepoCreated = (data) => {
    setShowLocalCreate(false)
    dispatch(addProject(data.repoPath))
    // Custom name (SourceTree-style bookmark name) — the folder itself isn't renamed.
    if (data.displayName && data.displayName !== folderName(data.repoPath)) {
      dispatch(setProjectName({ path: data.repoPath, name: data.displayName }))
    }
    dispatch(openRepository(data.repoPath))
    if (data.reused) setLocalNotice(t('localRepo.reused'))
    else if (data.commitSkipped) setLocalNotice(t('localRepo.commitSkipped'))
    else setLocalNotice('')
    // Fresh repo: make sure commits are attributed to the right author.
    setAuthorPromptPath(data.repoPath)
  }

  const loadRemoteProjects = React.useCallback(async () => {
    setRemoteLoading(true)
    setCloneError('')
    const result = await window.git.listRemoteRepositories(null, cloneParent)
    if (result?.success) {
      setRemoteProjects(result.data.repositories || [])
      setAuthenticated(Boolean(result.data.authenticated))
    } else {
      setCloneError(result?.message || t('page.projects.loadFailed'))
    }
    setRemoteLoading(false)
  }, [cloneParent])

  const openCreateModal = () => {
    setNewRepoName('')
    setNewRepoDesc('')
    setNewRepoPrivate(true)
    setCreateError('')
    setShowCreate(true)
  }

  const handleCreateRepo = async (e) => {
    e?.preventDefault?.()
    if (createBusy || !newRepoName.trim()) return
    setCreateBusy(true)
    setCreateError('')
    try {
      const result = await window.git.createRemoteRepository({
        name: newRepoName.trim(),
        description: newRepoDesc.trim(),
        isPrivate: newRepoPrivate
      })
      if (!result?.success) {
        setCreateError(result?.message || t('page.projects.createFailed'))
        return
      }
      setShowCreate(false)
      await loadRemoteProjects()
    } catch (error) {
      setCreateError(error.message || t('page.projects.createFailed'))
    } finally {
      setCreateBusy(false)
    }
  }

  const updateCloneParent = (path) => {
    setCloneParent(path)
    localStorage.setItem('git_clone_parent', path)
  }

  const selectCloneDirectory = async () => {
    const result = await window.git.selectCloneDirectory()
    if (!result?.success || result.data.canceled) return ''
    updateCloneParent(result.data.path)
    return result.data.path
  }

  const refreshAuth = React.useCallback(async () => {
    const result = await window.git.githubAuthStatus()
    const connected = Boolean(result?.data?.connected)
    setAuthenticated(connected)
    setGithubUser(result?.data?.login || '')
    return connected
  }, [])

  const connectGithub = async () => {
    setRemoteLoading(true)
    setCloneError('')
    const started = await window.git.githubAuthStart()
    if (!started?.success) {
      setCloneError(started?.message || t('project.githubStartFailed'))
      setRemoteLoading(false)
      return
    }
    setUserCode(started.data.userCode)
    const interval = Math.max(5, started.data.interval || 5) * 1000
    const poll = async () => {
      const result = await window.git.githubAuthPoll()
      if (result?.success && result.data.connected) {
        setUserCode('')
        await refreshAuth()
        await loadRemoteProjects()
      } else if (result?.success && result.data.pending) {
        window.setTimeout(poll, interval)
      } else {
        setCloneError(result?.message || t('project.githubFailed'))
        setRemoteLoading(false)
      }
    }
    window.setTimeout(poll, interval)
  }

  // Load remote repos once when authenticated (regardless of the active tab) so
  // the LOCAL list can also show a PRIVATE badge for repos that map to a private
  // GitHub repository.
  React.useEffect(() => {
    refreshAuth().then((connected) => {
      if (connected && remoteProjects.length === 0) loadRemoteProjects()
    })
  }, [remoteProjects.length, loadRemoteProjects, refreshAuth])

  // repo name (lowercased) → whether the matching GitHub repo is private.
  const privateByName = React.useMemo(() => {
    const map = {}
    remoteProjects.forEach((repo) => {
      map[repo.name.toLowerCase()] = repo.isPrivate
    })
    return map
  }, [remoteProjects])

  const handleClone = async (project) => {
    if (cloneBusy) return
    const destination = cloneParent || (await selectCloneDirectory())
    if (!destination) return
    setCloneBusy(true)
    setCloneError('')
    try {
      // Let React paint the loading state before starting the IPC operation.
      // Without this frame boundary a fast main-process transition can leave
      // the Remote list looking unresponsive at the start of a clone.
      await new Promise((resolve) => window.requestAnimationFrame(resolve))
      const result = await window.git.cloneRepository(project.url, destination)
      if (!result?.success) {
        setCloneError(result?.message || t('page.projects.cloneFailed'))
        return
      }
      const path = result.data.repoPath
      dispatch(addProject(path))
      setAuthorPromptPath(path)
      setRemoteProjects((items) =>
        items.map((item) => (item.url === project.url ? { ...item, localExists: true } : item))
      )
    } catch (error) {
      setCloneError(error.message || t('page.projects.cloneFailed'))
    } finally {
      setCloneBusy(false)
    }
  }

  const getProjectName = (path) => {
    return path.split(/[/\\]/).pop() || path
  }

  const handleDragStart = (e, index) => {
    setDraggedItemIndex(index)
    e.dataTransfer.effectAllowed = 'move'
    e.currentTarget.style.opacity = '0.5'
  }

  const handleDragEnd = (e) => {
    e.currentTarget.style.opacity = '1'
    setDraggedItemIndex(null)
  }

  const handleDragOver = (e, index) => {
    e.preventDefault()
    if (draggedItemIndex === null || draggedItemIndex === index) return

    const newProjects = [...projects]
    const itemToMove = newProjects.splice(draggedItemIndex, 1)[0]
    newProjects.splice(index, 0, itemToMove)

    setDraggedItemIndex(index)
    dispatch(reorderProjects(newProjects))
  }

  return (
    <div className={styles.projectManagement}>
      <div className={styles.projectList}>
        {cloneBusy && (
          <div className={styles.cloneLoadingOverlay}>
            <RefreshCw size={22} className={styles.cloneSpinner} />
            <span>{t('page.projects.cloning')}</span>
          </div>
        )}
        <div className={styles.projectListHeader}>
          <div className={styles.headerTitle}>
            <Folders size={18} className={styles.headerIcon} />
            <h3>{t('project.allProjects')}</h3>
            <div className={styles.scopeTabs}>
              <button
                className={scope === 'local' ? styles.activeTab : ''}
                onClick={() => setScope('local')}
              >
                {t('page.projects.local')}
              </button>
              <button
                className={scope === 'remote' ? styles.activeTab : ''}
                onClick={() => setScope('remote')}
              >
                {t('page.projects.remote')}
              </button>
            </div>
            <span className={styles.projectCount}>
              {scope === 'local' ? projects.length : remoteProjects.length}
            </span>
          </div>
          <div className={styles.headerActions}>
            {scope === 'local' ? (
              <>
                <button
                  className={styles.cloneProjectBtn}
                  onClick={() => setShowLocalCreate(true)}
                  disabled={loading}
                  title={t('project.newLocalTip')}
                >
                  <FolderPlus size={16} />
                  <span>{t('project.newLocal')}</span>
                </button>
                <button
                  className={styles.addProjectBtn}
                  onClick={handleAddProject}
                  disabled={loading}
                >
                  <Plus size={16} />
                  <span>{t('project.addProject')}</span>
                </button>
              </>
            ) : authenticated ? (
              <>
                <span className={styles.githubUser}>{githubUser}</span>
                <button
                  className={styles.addProjectBtn}
                  onClick={openCreateModal}
                  disabled={remoteLoading}
                >
                  <Plus size={16} />
                  <span>{t('page.projects.create')}</span>
                </button>
                <button
                  className={styles.cloneProjectBtn}
                  onClick={loadRemoteProjects}
                  disabled={remoteLoading}
                >
                  <RefreshCw size={16} />
                  <span>{t('page.projects.refresh')}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  className={styles.addProjectBtn}
                  onClick={connectGithub}
                  disabled={remoteLoading}
                >
                  {t('page.projects.connectGithub')}
                </button>
              </>
            )}
          </div>
        </div>

        <div className={styles.projectListContainer}>
          {scope === 'local' && relocateError && (
            <div className={styles.cloneError}>{relocateError}</div>
          )}
          {scope === 'local' && localNotice && (
            <div className={styles.localNotice}>{localNotice}</div>
          )}
          {scope === 'remote' ? (
            <div>
              {authenticated && (
                <div className={styles.remoteTools}>
                  <div className={styles.searchBox}>
                    <Search size={14} />
                    <input
                      value={remoteSearch}
                      onChange={(e) => setRemoteSearch(e.target.value)}
                      placeholder={t('page.projects.searchPlaceholder')}
                    />
                  </div>
                  <select
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value)}
                    aria-label={t('page.projects.visibilityLabel')}
                  >
                    <option value="all">{t('page.projects.all')}</option>
                    <option value="private">{t('page.projects.private')}</option>
                    <option value="public">{t('page.projects.public')}</option>
                  </select>
                  <button
                    className={`${styles.sortBtn} ${sortMode !== 'none' ? styles.sortBtnActive : ''}`}
                    onClick={() =>
                      setSortMode((m) =>
                        m === 'none' ? 'local' : m === 'local' ? 'remote' : 'none'
                      )
                    }
                    title={t('page.projects.sortTip')}
                    aria-label={t('page.projects.sortAria')}
                  >
                    <ArrowDownUp size={14} />
                    <span>
                      {sortMode === 'none'
                        ? t('page.projects.sort')
                        : sortMode === 'local'
                          ? t('page.projects.sortLocalFirst')
                          : t('page.projects.sortRemoteFirst')}
                    </span>
                  </button>
                  <div className={styles.destinationField}>
                    <input
                      className={styles.destinationInput}
                      value={cloneParent}
                      onChange={(e) => updateCloneParent(e.target.value)}
                      placeholder={t('page.projects.destPlaceholder')}
                      spellCheck={false}
                      title={cloneParent || t('page.projects.destTip')}
                    />
                    <button
                      className={styles.destinationBrowse}
                      onClick={selectCloneDirectory}
                      title={t('page.projects.browseTip')}
                    >
                      <FolderOpen size={14} />
                    </button>
                  </div>
                  <span className={styles.resultCount}>{visibleRemoteProjects.length}</span>
                  {cloneBusy && (
                    <span className={styles.cloneProgress}>{t('page.projects.cloningShort')}</span>
                  )}
                </div>
              )}
              {userCode && (
                <div className={styles.deviceCode}>
                  {t('project.githubCode', { code: userCode })}
                </div>
              )}
              {cloneError && <div className={styles.cloneError}>{cloneError}</div>}
              {remoteLoading ? (
                <div className={styles.emptyState}>{t('page.projects.loadingRemote')}</div>
              ) : (
                visibleRemoteProjects.map((project) => {
                  const isLocal = projects.some(
                    (path) => getProjectName(path).toLowerCase() === project.name.toLowerCase()
                  )
                  return (
                    <div
                      key={project.url}
                      className={`${styles.projectItem} ${isLocal ? styles.remoteProjectDisabled : ''}`}
                      onDoubleClick={isLocal ? undefined : () => handleClone(project)}
                      title={
                        isLocal
                          ? t('page.projects.alreadyLocal')
                          : cloneParent
                            ? t('page.projects.cloneInto', { path: cloneParent })
                            : t('page.projects.cloneChoose')
                      }
                      aria-disabled={isLocal}
                    >
                      <div className={styles.projectIcon}>
                        <GitFork size={18} />
                      </div>
                      <div className={styles.projectInfo}>
                        <div className={styles.projectName}>
                          <span className={styles.nameText}>{project.name}</span>
                          {project.isPrivate && (
                            <span className={styles.currentBadge}>
                              {t('page.projects.private')}
                            </span>
                          )}
                          {isLocal && (
                            <span className={styles.localBadge}>{t('page.projects.local')}</span>
                          )}
                        </div>
                        <div className={styles.projectPath}>
                          {project.description || project.url}
                        </div>
                      </div>
                    </div>
                  )
                })
              )}
            </div>
          ) : projects.length === 0 ? (
            <div className={styles.emptyState}>
              <div className={styles.emptyStateIcon}>
                <Folders size={48} strokeWidth={1} />
              </div>
              <p>{t('project.empty')}</p>
              <button
                className={styles.emptyStateBtn}
                onClick={handleAddProject}
                disabled={loading}
              >
                {t('project.selectRepo')}
              </button>
              <button
                className={styles.emptyStateBtn}
                onClick={() => setShowLocalCreate(true)}
                disabled={loading}
                title={t('project.newLocalTip')}
              >
                {t('project.newLocal')}
              </button>
            </div>
          ) : (
            projects.map((path, index) => {
              const isActive = path === currentRepoPath
              const name = projectDisplayName(path, projectNames)
              const isMissing = missingPaths.has(path)

              return (
                <div
                  key={path}
                  className={`${styles.projectItem} ${isActive ? styles.activeProject : ''} ${isMissing ? styles.missingProject : ''} ${draggedItemIndex === index ? styles.isDragging : ''}`}
                  onDoubleClick={() => handleProjectDoubleClick(path)}
                  onContextMenu={(e) => openProjectMenu(e, path)}
                  draggable={renamingPath !== path}
                  onDragStart={(e) => handleDragStart(e, index)}
                  onDragEnd={handleDragEnd}
                  onDragOver={(e) => handleDragOver(e, index)}
                  title={isMissing ? t('project.missingTip') : t('project.dblClickTip')}
                  aria-disabled={isMissing}
                >
                  <div className={styles.dragHandle}>
                    <GripVertical size={14} />
                  </div>

                  <div className={styles.projectIcon}>
                    <div className={styles.folderIconWrapper}>
                      <Folder size={12} fill="currentColor" strokeWidth={3} />
                    </div>
                  </div>

                  <div className={styles.projectInfo}>
                    <div className={styles.projectName}>
                      {renamingPath === path ? (
                        <input
                          className={styles.renameInput}
                          value={renameDraft}
                          autoFocus
                          spellCheck={false}
                          placeholder={folderName(path)}
                          onFocus={(e) => e.target.select()}
                          onChange={(e) => setRenameDraft(e.target.value)}
                          onClick={(e) => e.stopPropagation()}
                          onDoubleClick={(e) => e.stopPropagation()}
                          onBlur={commitRename}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') commitRename()
                            else if (e.key === 'Escape') {
                              renameDoneRef.current = true
                              setRenamingPath(null)
                            }
                          }}
                        />
                      ) : (
                        <span className={styles.nameText}>{name}</span>
                      )}
                      {privateByName[folderName(path).toLowerCase()] && (
                        <span className={styles.currentBadge}>{t('page.projects.private')}</span>
                      )}
                      {index < 10 && (
                        <span className={styles.shortcutHint}>
                          CTRL+{index === 9 ? 0 : index + 1}
                        </span>
                      )}
                      {isActive && (
                        <span className={styles.currentBadge}>{t('project.active')}</span>
                      )}
                      {isMissing && (
                        <span className={styles.missingBadge}>{t('project.missing')}</span>
                      )}
                    </div>
                    <div className={styles.projectPath}>{path}</div>
                  </div>

                  <div
                    className={`${styles.projectActions} ${isMissing ? styles.projectActionsAlways : ''}`}
                  >
                    {isMissing && (
                      <button
                        className={styles.relocateBtn}
                        onClick={(e) => handleRelocate(e, path)}
                        title={t('project.relocateTip')}
                      >
                        <FolderSearch size={14} />
                        <span>{t('project.relocate')}</span>
                      </button>
                    )}
                    <button
                      className={styles.deleteBtn}
                      onClick={(e) => handleRemoveProject(e, path)}
                      disabled={projects.length <= 1 && !isMissing}
                      title={
                        projects.length <= 1 && !isMissing
                          ? t('project.cannotRemoveOnly')
                          : t('project.remove')
                      }
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      {projectMenu &&
        createPortal(
          <div
            className={styles.projectMenu}
            style={{ position: 'fixed', top: projectMenu.y, left: projectMenu.x, zIndex: 3000 }}
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              className={styles.projectMenuItem}
              onClick={() => startRename(projectMenu.path)}
            >
              <Pencil size={14} />
              <span>{t('project.rename')}</span>
            </button>
            {projectNames[projectMenu.path] && (
              <button
                type="button"
                className={styles.projectMenuItem}
                onClick={() => {
                  dispatch(setProjectName({ path: projectMenu.path, name: '' }))
                  setProjectMenu(null)
                }}
              >
                <RotateCcw size={14} />
                <span>{t('project.resetName')}</span>
              </button>
            )}
          </div>,
          document.body
        )}

      {authorPromptPath && (
        <AuthorPromptModal repoPath={authorPromptPath} onClose={() => setAuthorPromptPath('')} />
      )}

      {showLocalCreate && (
        <LocalRepoModal
          onClose={() => setShowLocalCreate(false)}
          onCreated={handleLocalRepoCreated}
        />
      )}

      {showCreate && (
        <div
          className={styles.modalBackdrop}
          onClick={() => {
            if (!createBusy) setShowCreate(false)
          }}
        >
          <form
            className={styles.cloneModal}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateRepo}
          >
            <div className={styles.modalHeader}>
              <div>
                <h3>{t('page.projects.createTitle')}</h3>
                <p>{t('project.createSubtitle')}</p>
              </div>
              <button type="button" onClick={() => setShowCreate(false)} disabled={createBusy}>
                <X size={18} />
              </button>
            </div>
            <label>
              {t('page.field.name')}
              <input
                value={newRepoName}
                onChange={(e) => setNewRepoName(e.target.value)}
                placeholder="my-new-repo"
                autoFocus
                spellCheck={false}
              />
            </label>
            <label>
              {t('page.projects.description')}
              <input
                value={newRepoDesc}
                onChange={(e) => setNewRepoDesc(e.target.value)}
                placeholder={t('page.projects.descPlaceholder')}
              />
            </label>
            <div className={styles.visibilityRow}>
              <span>{t('page.projects.visibility')}</span>
              <div className={styles.visibilityToggle}>
                <button
                  type="button"
                  className={newRepoPrivate ? styles.visActive : ''}
                  onClick={() => setNewRepoPrivate(true)}
                >
                  {t('page.projects.private')}
                </button>
                <button
                  type="button"
                  className={!newRepoPrivate ? styles.visActive : ''}
                  onClick={() => setNewRepoPrivate(false)}
                >
                  {t('page.projects.public')}
                </button>
              </div>
            </div>
            {createError && <div className={styles.cloneError}>{createError}</div>}
            <div className={styles.modalActions}>
              <button type="button" onClick={() => setShowCreate(false)} disabled={createBusy}>
                {t('page.projects.cancel')}
              </button>
              <button type="submit" disabled={createBusy || !newRepoName.trim()}>
                {createBusy ? t('page.projects.creating') : t('page.projects.create')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}

export default ProjectList
