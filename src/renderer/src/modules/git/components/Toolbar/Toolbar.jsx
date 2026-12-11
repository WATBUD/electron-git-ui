/* eslint-disable react/prop-types */
import { useState, useEffect, useRef } from 'react'
import { useSelector, useDispatch } from 'react-redux'
import { ModalPortal } from '../../../../shared/components/ModalPortal'
import { CopyButton } from '../../../../shared/components/CopyButton'
import { fetchUserConfig, setUserConfig, loadRemotes, selectHasRemote } from '../../store/git'
import { CommitDialog } from '../Commit'
import { AddRemoteModal } from './AddRemoteModal'
import { projectDisplayName } from '../../../../shared/utils/projectName'
import { AuthorPicker } from '../Author/AuthorPicker'
import { rememberAuthor } from '../../../../shared/utils/authorHistory'
import styles from './Toolbar.module.css'
import {
  Download,
  RefreshCw,
  Upload,
  GitCommit,
  AlertTriangle,
  Folder,
  Archive,
  User,
  ChevronDown,
  GitMerge,
  GitBranch,
  FastForward,
  Check,
  Link2
} from 'lucide-react'
import { useT } from '@renderer/shared/i18n'

// Pull reconcile strategies offered on the Pull dropdown.
const PULL_STRATEGIES = [
  {
    key: 'merge',
    labelKey: 'toolbarMsg.strategy.merge',
    shortKey: 'toolbarMsg.strategy.mergeShort',
    icon: GitMerge,
    hintKey: 'pull.merge.hint'
  },
  {
    key: 'rebase',
    labelKey: 'toolbarMsg.strategy.rebase',
    shortKey: 'toolbarMsg.strategy.rebaseShort',
    icon: GitBranch,
    hintKey: 'pull.rebase.hint'
  },
  {
    key: 'ff-only',
    labelKey: 'toolbarMsg.strategy.ffOnly',
    shortKey: 'toolbarMsg.strategy.ffOnlyShort',
    icon: FastForward,
    hintKey: 'pull.ffOnly.hint'
  }
]

const PULL_STRATEGY_STORAGE_KEY = 'tide-git:pull-strategy'

const loadPullStrategy = () => {
  try {
    const saved = localStorage.getItem(PULL_STRATEGY_STORAGE_KEY)
    if (PULL_STRATEGIES.some((s) => s.key === saved)) return saved
  } catch {
    // localStorage unavailable — fall back to default
  }
  return 'merge'
}

export const Toolbar = ({ onPull, onFetch, onPush, onCommit, onStash, loading }) => {
  const t = useT()
  const dispatch = useDispatch()
  // Last strategy the user picked; the main Pull button reuses it.
  const [pullStrategy, setPullStrategy] = useState(loadPullStrategy)
  const activeStrategy = PULL_STRATEGIES.find((s) => s.key === pullStrategy) || PULL_STRATEGIES[0]
  const [showFetchDialog, setShowFetchDialog] = useState(false)
  const [showPushDialog, setShowPushDialog] = useState(false)
  const [showCommitDialog, setShowCommitDialog] = useState(false)
  const [showStashDialog, setShowStashDialog] = useState(false)
  const [pruneBranches, setPruneBranches] = useState(false)
  const [forcePush, setForcePush] = useState(false)
  const [includeStaged, setIncludeStaged] = useState(true)
  const [commitAndPush, setCommitAndPush] = useState(false)
  const [commitMessage, setCommitMessage] = useState('')
  const [stashMessage, setStashMessage] = useState('')
  const [showAuthorEditor, setShowAuthorEditor] = useState(false)
  const [authorDraft, setAuthorDraft] = useState({ name: '', email: '' })
  const [authorSaving, setAuthorSaving] = useState(false)
  const authorRef = useRef(null)
  const [showPullMenu, setShowPullMenu] = useState(false)
  // Viewport coords for the pull menu. It renders in a body portal so it isn't
  // clipped/covered by the sidebar's stacking context.
  const [pullMenuPos, setPullMenuPos] = useState({ top: 0, left: 0 })
  const pullRef = useRef(null)
  const pullMenuRef = useRef(null)

  // Get Redux state
  const repoPath = useSelector((state) => state.git.repoPath)
  const projectNames = useSelector((state) => state.git.projectNames)
  const currentBranch = useSelector((state) => state.git.currentBranch)
  const userConfig = useSelector((state) => state.git.userConfig)

  useEffect(() => {
    if (repoPath) dispatch(fetchUserConfig())
  }, [repoPath, dispatch])

  // A purely local repo has no remote: Fetch / Pull / Push are disabled for it.
  const hasRemote = useSelector(selectHasRemote)
  const [showAddRemote, setShowAddRemote] = useState(false)

  useEffect(() => {
    const handleOpenCommit = (e) => {
      setCommitMessage(e.detail.message || '')
      setShowCommitDialog(true)
    }
    window.addEventListener('open-commit-dialog', handleOpenCommit)
    return () => window.removeEventListener('open-commit-dialog', handleOpenCommit)
  }, [])

  useEffect(() => {
    if (!showPullMenu) return
    const onDown = (e) => {
      const inButton = pullRef.current?.contains(e.target)
      const inMenu = pullMenuRef.current?.contains(e.target)
      if (!inButton && !inMenu) setShowPullMenu(false)
    }
    const onKey = (e) => e.key === 'Escape' && setShowPullMenu(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    window.addEventListener('resize', () => setShowPullMenu(false), { once: true })
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [showPullMenu])

  const togglePullMenu = () => {
    if (!showPullMenu && pullRef.current) {
      const rect = pullRef.current.getBoundingClientRect()
      // Keep the 320px-wide menu inside the viewport horizontally.
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 320 - 8))
      setPullMenuPos({ top: rect.bottom + 6, left })
    }
    setShowPullMenu((v) => !v)
  }

  const handlePull = (strategy) => {
    setShowPullMenu(false)
    setPullStrategy(strategy)
    try {
      localStorage.setItem(PULL_STRATEGY_STORAGE_KEY, strategy)
    } catch {
      // ignore persistence failures
    }
    onPull?.(strategy)
  }

  useEffect(() => {
    if (!showAuthorEditor) {
      setAuthorDraft({
        name: userConfig?.name || '',
        email: userConfig?.email || ''
      })
    }
  }, [userConfig, showAuthorEditor])

  useEffect(() => {
    if (!showAuthorEditor) return
    const handleClickOutside = (e) => {
      if (authorRef.current && !authorRef.current.contains(e.target)) {
        setShowAuthorEditor(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [showAuthorEditor])

  const handleSaveAuthor = async () => {
    const name = (authorDraft.name || '').trim()
    const email = (authorDraft.email || '').trim()
    if (name === (userConfig?.name || '') && email === (userConfig?.email || '')) {
      setShowAuthorEditor(false)
      return
    }
    setAuthorSaving(true)
    try {
      await dispatch(setUserConfig({ name, email })).unwrap()
      rememberAuthor(name, email)
      setShowAuthorEditor(false)
    } catch (err) {
      console.error('Failed to update user config:', err)
    } finally {
      setAuthorSaving(false)
    }
  }

  const getProjectName = (path) => {
    return path ? projectDisplayName(path, projectNames) : t('toolbarMsg.noRepository')
  }

  const handleFetch = () => {
    onFetch(pruneBranches)
    setShowFetchDialog(false)
  }

  const handlePush = () => {
    onPush(forcePush)
    setShowPushDialog(false)
  }

  const handleCommit = async () => {
    if (!commitMessage.trim()) return
    const message = commitMessage
    const shouldPush = commitAndPush && hasRemote
    try {
      // Do not continue to push when commit was rejected. Keeping the dialog
      // open also preserves the AI message so the user can fix the real error.
      await onCommit(message)
      if (shouldPush) {
        await onPush(false)
      }
      setCommitMessage('')
      setShowCommitDialog(false)
    } catch (error) {
      console.error('Commit & Push failed:', error)
    }
  }

  const handleStash = () => {
    onStash(includeStaged, stashMessage.trim() || undefined)
    setStashMessage('')
    setShowStashDialog(false)
  }

  const projectName = getProjectName(repoPath)

  return (
    <>
      <div className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          <div className={styles.pullWrap} ref={pullRef}>
            <button
              onClick={() => handlePull(pullStrategy)}
              className={styles.toolbarBtn}
              disabled={loading || !hasRemote}
              title={
                hasRemote
                  ? t('toolbarMsg.pullTip', { strategy: t(activeStrategy.labelKey) })
                  : t('toolbar.noRemoteTip')
              }
            >
              <span className={styles.toolbarIcon}>
                <Download size={14} />
              </span>
              <span className={styles.toolbarText}>{t('toolbarMsg.pull')}</span>
              <span className={styles.pullStrategyTag}>{t(activeStrategy.shortKey)}</span>
              <span
                className={styles.pullCaret}
                role="button"
                tabIndex={0}
                title={t('toolbarMsg.choosePullStrategy')}
                onClick={(e) => {
                  e.stopPropagation()
                  togglePullMenu()
                }}
              >
                <ChevronDown size={12} />
              </span>
            </button>
            {showPullMenu && (
              <ModalPortal>
                <div
                  ref={pullMenuRef}
                  className={styles.pullMenu}
                  // Inline fixed positioning + high z-index so the menu sits above
                  // the sidebar regardless of CSS-module/stacking-context order.
                  style={{
                    position: 'fixed',
                    top: pullMenuPos.top,
                    left: pullMenuPos.left,
                    zIndex: 5000
                  }}
                >
                  {PULL_STRATEGIES.map((s) => {
                    const Icon = s.icon
                    return (
                      <button
                        key={s.key}
                        className={`${styles.pullMenuItem} ${
                          s.key === pullStrategy ? styles.pullMenuItemActive : ''
                        }`}
                        onClick={() => handlePull(s.key)}
                        disabled={loading}
                      >
                        <Icon size={14} className={styles.pullMenuIcon} />
                        <span className={styles.pullMenuText}>
                          <span className={styles.pullMenuLabel}>
                            {t(s.labelKey)}
                            {s.key === pullStrategy && (
                              <Check size={12} className={styles.pullMenuCheck} />
                            )}
                          </span>
                          <span className={styles.pullMenuHint}>{t(s.hintKey)}</span>
                        </span>
                      </button>
                    )
                  })}
                </div>
              </ModalPortal>
            )}
          </div>
          <button
            onClick={() => setShowPushDialog(true)}
            className={styles.toolbarBtn}
            disabled={loading || !hasRemote}
            title={hasRemote ? t('toolbarMsg.pushTip') : t('toolbar.noRemoteTip')}
          >
            <span className={styles.toolbarIcon}>
              <Upload size={14} />
            </span>
            <span className={styles.toolbarText}>{t('toolbarMsg.push')}</span>
          </button>
          <button
            onClick={() => setShowFetchDialog(true)}
            className={styles.toolbarBtn}
            disabled={loading || !hasRemote}
            title={hasRemote ? t('toolbarMsg.fetchTip') : t('toolbar.noRemoteTip')}
          >
            <span className={styles.toolbarIcon}>
              <RefreshCw size={14} />
            </span>
            <span className={styles.toolbarText}>{t('toolbarMsg.fetch')}</span>
          </button>
          {!hasRemote && (
            <button
              onClick={() => setShowAddRemote(true)}
              className={styles.toolbarBtn}
              disabled={loading}
              title={t('toolbar.addRemoteTip')}
            >
              <span className={styles.toolbarIcon}>
                <Link2 size={14} />
              </span>
              <span className={styles.toolbarText}>{t('toolbar.addRemote')}</span>
            </button>
          )}
          <button
            onClick={() => setShowCommitDialog(true)}
            className={styles.toolbarBtn}
            disabled={loading}
            title={t('toolbarMsg.commitTip')}
          >
            <span className={styles.toolbarIcon}>
              <GitCommit size={14} />
            </span>
            <span className={styles.toolbarText}>{t('toolbarMsg.commit')}</span>
          </button>

          <button
            onClick={() => setShowStashDialog(true)}
            className={styles.toolbarBtn}
            disabled={loading}
            title={t('toolbarMsg.stashTip')}
          >
            <span className={styles.toolbarIcon}>
              <Archive size={14} />
            </span>
            <span className={styles.toolbarText}>{t('toolbarMsg.stash')}</span>
          </button>
        </div>

        <div className={styles.statusGroup}>
          <div className={styles.projectInfo}>
            <Folder size={12} className={styles.projectIcon} />
            <span className={styles.projectName}>{projectName}</span>
            {currentBranch && <span className={styles.branchName}>{currentBranch}</span>}
          </div>
        </div>
        <div className={styles.authorGroup} ref={authorRef}>
          <button
            type="button"
            className={styles.authorBtn}
            onClick={() => setShowAuthorEditor((prev) => !prev)}
            disabled={!repoPath}
            title={
              userConfig?.name || userConfig?.email
                ? `${userConfig?.name || ''} <${userConfig?.email || ''}>`
                : t('toolbarMsg.setCommitAuthor')
            }
          >
            <User size={12} className={styles.authorIcon} />
            <span className={styles.authorName}>{userConfig?.name || t('toolbarMsg.setAuthor')}</span>
            {userConfig?.email && <span className={styles.authorEmail}>{userConfig.email}</span>}
          </button>

          {showAuthorEditor && (
            <div className={styles.authorPopover}>
              <AuthorPicker
                current={{ name: authorDraft.name.trim(), email: authorDraft.email.trim() }}
                onPick={(a) => setAuthorDraft({ name: a.name, email: a.email })}
              />
              <div className={styles.authorField}>
                <label className={styles.authorLabel}>{t('toolbarMsg.name')}</label>
                <div className={styles.authorInputWrapper}>
                  <input
                    type="text"
                    className={styles.authorInput}
                    value={authorDraft.name}
                    placeholder="user.name"
                    autoFocus
                    onChange={(e) => setAuthorDraft((prev) => ({ ...prev, name: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveAuthor()
                      if (e.key === 'Escape') setShowAuthorEditor(false)
                    }}
                  />
                  <CopyButton
                    textToCopy={authorDraft.name || ''}
                    title={t('toolbarMsg.copyName')}
                    size={12}
                    className={styles.authorCopyBtn}
                  />
                </div>
              </div>
              <div className={styles.authorField}>
                <label className={styles.authorLabel}>{t('toolbarMsg.email')}</label>
                <div className={styles.authorInputWrapper}>
                  <input
                    type="email"
                    className={styles.authorInput}
                    value={authorDraft.email}
                    placeholder="user.email"
                    onChange={(e) => setAuthorDraft((prev) => ({ ...prev, email: e.target.value }))}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveAuthor()
                      if (e.key === 'Escape') setShowAuthorEditor(false)
                    }}
                  />
                  <CopyButton
                    textToCopy={authorDraft.email || ''}
                    title={t('toolbarMsg.copyEmail')}
                    size={12}
                    className={styles.authorCopyBtn}
                  />
                </div>
              </div>
              <div className={styles.authorActions}>
                <button
                  type="button"
                  className={styles.authorCancelBtn}
                  onClick={() => setShowAuthorEditor(false)}
                >
                  {t('ui.cancel')}
                </button>
                <button
                  type="button"
                  className={styles.authorSaveBtn}
                  onClick={handleSaveAuthor}
                  disabled={authorSaving}
                >
                  {authorSaving ? t('toolbarMsg.saving') : t('toolbarMsg.save')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {showAddRemote && (
        <AddRemoteModal
          onClose={() => setShowAddRemote(false)}
          onAdded={() => dispatch(loadRemotes())}
        />
      )}

      {showFetchDialog && (
        <ModalPortal>
          <div className={styles.dialogOverlay} onClick={() => setShowFetchDialog(false)}>
            <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
              <h3>{t('toolbarMsg.fetchOptions')}</h3>
              <div className={styles.dialogContent}>
                <label className={styles.checkboxLabel}>
                  <span>{t('toolbarMsg.pruneRemote')}</span>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="checkbox"
                      style={{
                        position: 'absolute',
                        opacity: 0,
                        width: '100%',
                        height: '100%',
                        cursor: 'pointer',
                        zIndex: 1
                      }}
                      checked={pruneBranches}
                      onChange={(e) => setPruneBranches(e.target.checked)}
                    />
                    <div className={styles.toggleSwitch}></div>
                  </div>
                </label>
              </div>
              <div className={styles.dialogButtons}>
                <button onClick={() => setShowFetchDialog(false)} className={styles.cancelBtn}>
                  {t('ui.cancel')}
                </button>
                <button onClick={handleFetch} disabled={loading} className={styles.confirmBtn}>
                  {t('toolbarMsg.fetch')}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {showPushDialog && (
        <ModalPortal>
          <div className={styles.dialogOverlay} onClick={() => setShowPushDialog(false)}>
            <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
              <h3>{t('toolbarMsg.pushOptions')}</h3>
              <div className={styles.dialogContent}>
                <label className={styles.checkboxLabel}>
                  <span>{t('toolbarMsg.forcePush')}</span>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="checkbox"
                      style={{
                        position: 'absolute',
                        opacity: 0,
                        width: '100%',
                        height: '100%',
                        cursor: 'pointer',
                        zIndex: 1
                      }}
                      checked={forcePush}
                      onChange={(e) => setForcePush(e.target.checked)}
                    />
                    <div className={styles.toggleSwitch}></div>
                  </div>
                </label>
                {forcePush && (
                  <div className={styles.warningMessage}>
                    <AlertTriangle
                      size={14}
                      style={{ marginRight: '8px', verticalAlign: 'middle' }}
                    />
                    {t('toolbarMsg.forcePushWarning')}
                  </div>
                )}
              </div>
              <div className={styles.dialogButtons}>
                <button onClick={() => setShowPushDialog(false)} className={styles.cancelBtn}>
                  {t('ui.cancel')}
                </button>
                <button onClick={handlePush} disabled={loading} className={styles.confirmBtn}>
                  {t('toolbarMsg.push')}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      <CommitDialog
        show={showCommitDialog}
        onClose={() => setShowCommitDialog(false)}
        onConfirm={handleCommit}
        loading={loading}
        commitMessage={commitMessage}
        setCommitMessage={setCommitMessage}
        commitAndPush={commitAndPush && hasRemote}
        setCommitAndPush={setCommitAndPush}
        pushDisabled={!hasRemote}
      />

      {showStashDialog && (
        <ModalPortal>
          <div className={styles.dialogOverlay} onClick={() => setShowStashDialog(false)}>
            <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
              <h3>{t('toolbarMsg.stashOptions')}</h3>
              <div className={styles.dialogContent}>
                <input
                  type="text"
                  value={stashMessage}
                  onChange={(e) => setStashMessage(e.target.value)}
                  placeholder={t('toolbarMsg.stashMessagePlaceholder')}
                  className={styles.stashMessageInput}
                  autoFocus
                />
                <label className={styles.checkboxLabel}>
                  <span>{t('toolbarMsg.stashStaged')}</span>
                  <div style={{ position: 'relative' }}>
                    <input
                      type="checkbox"
                      style={{
                        position: 'absolute',
                        opacity: 0,
                        width: '100%',
                        height: '100%',
                        cursor: 'pointer',
                        zIndex: 1
                      }}
                      checked={includeStaged}
                      onChange={(e) => setIncludeStaged(e.target.checked)}
                    />
                    <div className={styles.toggleSwitch}></div>
                  </div>
                </label>
                <div className={styles.infoMessage}>
                  <AlertTriangle
                    size={14}
                    style={{ marginRight: '8px', verticalAlign: 'middle' }}
                  />
                  {includeStaged
                    ? t('toolbarMsg.stashStagedInfo')
                    : t('toolbarMsg.stashUnstagedInfo')}
                </div>
              </div>
              <div className={styles.dialogButtons}>
                <button onClick={() => setShowStashDialog(false)} className={styles.cancelBtn}>
                  {t('ui.cancel')}
                </button>
                <button onClick={handleStash} disabled={loading} className={styles.confirmBtn}>
                  {t('toolbarMsg.stash')}
                </button>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </>
  )
}

export default Toolbar
