import React, { useState, useRef, useEffect } from 'react'
import { useDispatch, useSelector } from 'react-redux'
import {
  toggleFooter,
  abortMerge,
  continueMerge,
  checkMergeInProgress,
  loadFileStatus,
  loadBranches,
  loadCommitHistory,
  setError,
  getCachedDiff,
  clearCachedDiff,
  addPrefix,
  removePrefix,
  toggleSelectedPrefix,
  setActivePrefixSet
} from '../../store/git'
import { DiffModal } from '../../../../shared/components/DiffModal'
import { CopyButton } from '../../../../shared/components/CopyButton'
import styles from './AppToolbar.module.css'
import { Trash2, Plus, Check, Eye, GitMerge, Type, Clock, Languages, RotateCw } from 'lucide-react'
import { CustomTooltip } from '../../../../shared/components/CustomTooltip'
import { useI18n, LANGUAGES } from '@renderer/shared/i18n'

const PrefixItem = React.memo(({ prefix, onRemove }) => {
  const { t } = useI18n()
  const isSelected = useSelector((state) => (state.git.selectedPrefixes || []).includes(prefix))
  const dispatch = useDispatch()

  return (
    <div
      className={styles.prefixItem}
      onClick={(e) => {
        e.stopPropagation()
        dispatch(toggleSelectedPrefix(prefix))
      }}
    >
      <div className={styles.prefixCheckRow}>
        <div className={`${styles.customCheckbox} ${isSelected ? styles.checked : ''}`}>
          {isSelected && <Check size={12} />}
        </div>
        <span className={styles.prefixText}>{prefix}</span>
      </div>
      <div className={styles.prefixActions}>
        <CustomTooltip title={t('toolbar.copyPrefix')}>
          <CopyButton textToCopy={prefix} size={12} showCopiedText={false} />
        </CustomTooltip>
        <button
          className={styles.removeBtn}
          onClick={(e) => {
            e.stopPropagation()
            onRemove(prefix)
          }}
        >
          <Trash2 size={12} />
        </button>
      </div>
    </div>
  )
})

const PrefixSetTabs = React.memo(() => {
  const { t } = useI18n()
  const prefixSets = useSelector((state) => state.git.prefixSets || [])
  const activePrefixSet = useSelector((state) => state.git.activePrefixSet ?? 0)
  const dispatch = useDispatch()

  return (
    <div className={styles.prefixSetTabs}>
      {prefixSets.map((set, idx) => (
        <button
          key={idx}
          className={`${styles.prefixSetTab} ${activePrefixSet === idx ? styles.prefixSetTabActive : ''}`}
          onClick={(e) => {
            e.stopPropagation()
            dispatch(setActivePrefixSet(idx))
          }}
          title={t('toolbar.switchTo', { name: set.name })}
        >
          {set.name}
        </button>
      ))}
    </div>
  )
})

const PrefixList = React.memo(({ onRemove }) => {
  const prefixes = useSelector((state) => state.git.prefixes || [])

  return (
    <div className={styles.prefixList}>
      {prefixes.map((prefix) => (
        <PrefixItem key={prefix} prefix={prefix} onRemove={onRemove} />
      ))}
    </div>
  )
})

export const AppToolbar = () => {
  const { t, language, setLanguage } = useI18n()
  const [activeMenu, setActiveMenu] = useState(null)
  const mergeMenuRef = useRef(null)
  const viewMenuRef = useRef(null)
  const prefixMenuRef = useRef(null)
  const [newPrefix, setNewPrefix] = useState('')
  const dispatch = useDispatch()
  const showFooter = useSelector((state) => state.git.showFooter)
  const hasMergeInProgress = useSelector((state) => state.git.hasMergeInProgress)
  const cachedDiff = useSelector((state) => state.git.cachedDiff)
  const repoPath = useSelector((state) => state.git.repoPath)
  const [showDiffModal, setShowDiffModal] = useState(false)
  const [restarting, setRestarting] = useState(false)

  // Dev-only button: asks the main process to quit and start the app again (it
  // works out how it was launched — see src/main/devRestart.js). Failures are
  // shown instead of silently doing nothing.
  const handleRestart = async () => {
    // The running app is older than this button (its preload has no restartApp):
    // only a manual restart can load the new main/preload code.
    if (typeof window.git?.restartApp !== 'function') {
      dispatch(setError(t('toolbar.restartStale')))
      return
    }
    setRestarting(true)
    try {
      const result = await window.git.restartApp()
      if (result && result.success === false) {
        setRestarting(false)
        dispatch(
          setError(
            result.code === 'unsupported'
              ? t('toolbar.restartUnsupported')
              : t('toolbar.restartFailed', { message: result.message || '' })
          )
        )
        return
      }
    } catch (error) {
      console.error('Restart failed:', error)
      setRestarting(false)
      dispatch(setError(t('toolbar.restartFailed', { message: error?.message || '' })))
      return
    }
    // The window normally disappears within a second; re-enable if it doesn't.
    setTimeout(() => setRestarting(false), 8000)
  }

  // Refresh when the repo changes (if needed for other features)
  useEffect(() => {
    if (repoPath) {
      // placeholder for any repo-dependent actions
    }
  }, [repoPath, dispatch])

  // Close menu when clicking outside
  useEffect(() => {
    function handleClickOutside(event) {
      if (
        mergeMenuRef.current &&
        !mergeMenuRef.current.contains(event.target) &&
        viewMenuRef.current &&
        !viewMenuRef.current.contains(event.target) &&
        prefixMenuRef.current &&
        !prefixMenuRef.current.contains(event.target)
      ) {
        setActiveMenu(null)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [mergeMenuRef, viewMenuRef, prefixMenuRef])

  const toggleMenu = (menuName) => {
    setActiveMenu(activeMenu === menuName ? null : menuName)
  }

  const handleMergeAbort = () => {
    if (hasMergeInProgress) {
      dispatch(abortMerge()).then(() => dispatch(checkMergeInProgress()))
    }
  }

  const handleMergeContinue = () => {
    if (!hasMergeInProgress) return
    dispatch(continueMerge()).then((action) => {
      // continueMerge.fulfilled → merge committed; refresh status/branches/log.
      if (continueMerge.fulfilled.match(action)) {
        dispatch(checkMergeInProgress())
        dispatch(loadFileStatus())
        dispatch(loadBranches())
        dispatch(loadCommitHistory())
      }
    })
  }

  const handleShowDiff = () => {
    dispatch(getCachedDiff())
    setShowDiffModal(true)
    setActiveMenu(null)
  }

  const handleCloseDiff = () => {
    setShowDiffModal(false)
    dispatch(clearCachedDiff())
  }

  const handleAddPrefix = (e) => {
    e.preventDefault()
    if (newPrefix.trim()) {
      dispatch(addPrefix(newPrefix.trim()))
      setNewPrefix('')
    }
  }

  const handleRemovePrefix = React.useCallback(
    (prefix) => {
      dispatch(removePrefix(prefix))
    },
    [dispatch]
  )

  return (
    <div className={styles.appToolbar}>
      <div className={styles.toolbarSection}>
        <div className={styles.toolbarMenu}>
          <label className={styles.toggleSwitch}>
            <input type="checkbox" checked={showFooter} onChange={() => dispatch(toggleFooter())} />
            <span className={styles.toggleCheckbox} />
            <div className={styles.toggleLabelContainer}>
              <Clock size={14} />
              <span className={styles.toggleLabel}>{t('toolbar.history')}</span>
            </div>
          </label>
        </div>
      </div>

      <div
        className={`${styles.toolbarMenu} ${activeMenu === 'view' ? styles.active : ''}`}
        ref={viewMenuRef}
      >
        <span className={styles.menuLabel} onClick={() => toggleMenu('view')}>
          <Eye size={14} style={{ marginRight: '6px' }} />
          {t('toolbar.view')}
        </span>
        <div className={styles.menuContent}>
          <CustomTooltip title={t('toolbar.cachedDiffTip')}>
            <button
              className={styles.menuItem}
              onClick={(e) => {
                e.stopPropagation()
                handleShowDiff()
              }}
            >
              {t('toolbar.cachedDiff')}
            </button>
          </CustomTooltip>
        </div>
      </div>

      <div
        className={`${styles.toolbarMenu} ${activeMenu === 'merge' ? styles.active : ''}`}
        ref={mergeMenuRef}
      >
        <span className={styles.menuLabel} onClick={() => toggleMenu('merge')}>
          <GitMerge size={14} style={{ marginRight: '6px' }} />
          {t('toolbar.merge')}
        </span>
        <div className={styles.menuContent}>
          <CustomTooltip
            title={hasMergeInProgress ? t('toolbar.continueMergeTip') : t('toolbar.noMerge')}
          >
            <button
              className={`${styles.menuItem} ${hasMergeInProgress ? styles.active : styles.disabled}`}
              onClick={(e) => {
                e.stopPropagation()
                handleMergeContinue()
                setActiveMenu(null)
              }}
              disabled={!hasMergeInProgress}
            >
              {t('toolbar.continueMerge')}
            </button>
          </CustomTooltip>
          <CustomTooltip
            title={hasMergeInProgress ? t('toolbar.abortMergeTip') : t('toolbar.noMerge')}
          >
            <button
              className={`${styles.menuItem} ${styles.mergeAbortBtn} ${hasMergeInProgress ? styles.active : styles.disabled}`}
              onClick={(e) => {
                e.stopPropagation()
                handleMergeAbort()
                setActiveMenu(null)
              }}
              disabled={!hasMergeInProgress}
            >
              {t('toolbar.abortMerge')}
            </button>
          </CustomTooltip>
        </div>
      </div>

      <div
        className={`${styles.toolbarMenu} ${activeMenu === 'prefixes' ? styles.active : ''}`}
        ref={prefixMenuRef}
      >
        <span className={styles.menuLabel} onClick={() => toggleMenu('prefixes')}>
          <Type size={14} style={{ marginRight: '6px' }} />
          {t('toolbar.prefixes')}
        </span>
        <div className={styles.menuContent}>
          <PrefixSetTabs />
          <div className={styles.prefixInputContainer}>
            <input
              type="text"
              value={newPrefix}
              onChange={(e) => setNewPrefix(e.target.value)}
              placeholder={t('toolbar.addPrefix')}
              onKeyDown={(e) => e.key === 'Enter' && handleAddPrefix(e)}
              onClick={(e) => e.stopPropagation()}
            />
            <button onClick={handleAddPrefix}>
              <Plus size={14} />
            </button>
          </div>
          <PrefixList onRemove={handleRemovePrefix} />
        </div>
      </div>
      <div className={styles.langPicker}>
        <Languages size={14} />
        <select
          className={styles.langSelect}
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          aria-label={t('language.menu')}
          title={t('language.menu')}
        >
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
        {import.meta.env.DEV && (
          <button
            type="button"
            className={styles.restartBtn}
            onClick={handleRestart}
            disabled={restarting}
            title={t('toolbar.restartTip')}
          >
            <RotateCw size={13} className={restarting ? styles.restartSpin : ''} />
            <span>{restarting ? t('toolbar.restarting') : t('toolbar.restart')}</span>
          </button>
        )}
      </div>
      <DiffModal show={showDiffModal} diff={cachedDiff} onClose={handleCloseDiff} />
    </div>
  )
}

export default AppToolbar
