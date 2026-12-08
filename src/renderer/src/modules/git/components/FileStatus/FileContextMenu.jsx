import React, { useRef, useEffect, useLayoutEffect, useState } from 'react'
import { message } from 'antd'
import {
  Copy,
  ExternalLink,
  Archive,
  Trash2,
  Plus,
  ArrowLeft,
  FolderOpen,
  History
} from 'lucide-react'
import styles from './FileStatus.module.css'
import { useT } from '@renderer/shared/i18n'

const VIEWPORT_MARGIN = 8

export const FileContextMenu = ({
  show,
  x,
  y,
  fileName,
  isStaged,
  isMultipleSelection,
  selectedCount,
  selectedFiles,
  onClose,
  onDiscardChanges,
  onRemoveFile,
  onStashFile,
  onStageFile,
  onUnstageFile,
  onShowHistory,
  isNewFile
}) => {
  const t = useT()
  const contextMenuRef = useRef(null)
  // Hold the clamped position separately so first paint can already use the
  // adjusted coords (no visible flicker when shifting near viewport edges).
  const [pos, setPos] = useState({ top: y, left: x, ready: false })

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(event.target)) {
        onClose()
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [onClose])

  // Re-measure + clamp to viewport whenever the menu opens or the requested
  // anchor changes. Runs synchronously before paint via useLayoutEffect.
  useLayoutEffect(() => {
    if (!show) {
      setPos({ top: y, left: x, ready: false })
      return
    }
    const el = contextMenuRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const vw = window.innerWidth
    const vh = window.innerHeight
    let nextLeft = x
    let nextTop = y
    if (nextLeft + rect.width > vw - VIEWPORT_MARGIN) {
      // Flip leftward — anchor right edge to viewport right minus margin.
      nextLeft = Math.max(VIEWPORT_MARGIN, vw - rect.width - VIEWPORT_MARGIN)
    }
    if (nextTop + rect.height > vh - VIEWPORT_MARGIN) {
      // Flip upward — anchor bottom edge to viewport bottom minus margin.
      nextTop = Math.max(VIEWPORT_MARGIN, vh - rect.height - VIEWPORT_MARGIN)
    }
    setPos({ top: nextTop, left: nextLeft, ready: true })
  }, [show, x, y])

  const handleCopyFileName = () => {
    if (isMultipleSelection) {
      const selectedFilesList = selectedFiles.map((file) => file.split('/').pop())
      navigator.clipboard.writeText(selectedFilesList.join('\n'))
      message.success(t('fileMenu.namesCopied', { n: selectedFilesList.length }))
    } else {
      const fileNameOnly = fileName.split('/').pop()
      navigator.clipboard.writeText(fileNameOnly)
      message.success(t('fileMenu.nameCopied'))
    }
    onClose()
  }

  const handleCopyPath = () => {
    if (isMultipleSelection) {
      navigator.clipboard.writeText(selectedFiles.join('\n'))
      message.success(t('fileMenu.pathsCopied', { n: selectedFiles.length }))
    } else {
      navigator.clipboard.writeText(fileName)
      message.success(t('fileMenu.pathCopied'))
    }
    onClose()
  }

  // Reveal the file in the OS file manager (Finder / Explorer / Linux). Uses
  // the main-process shell.showItemInFolder via IPC — cross-platform.
  const handleOpenFolder = async () => {
    if (window.git?.revealInFolder) {
      try {
        await window.git.revealInFolder(fileName)
      } catch (error) {
        message.error(t('fileMenu.openFolderFailed'))
        console.error('Reveal error:', error)
      }
    }
    onClose()
  }

  const handleShowHistory = () => {
    onShowHistory?.(fileName)
    onClose()
  }

  const handleStash = async (includeAllStaged) => {
    try {
      const files = isMultipleSelection ? selectedFiles : [fileName]
      // includeAllStaged=true → `git stash push` (no pathspec, no --keep-index): stash everything
      // includeAllStaged=false → `git stash push --keep-index -- <files>`: stash only the unstaged
      //   delta of these files. --keep-index leaves index changes (other staged files) untouched
      //   so they don't end up in the stash.
      const payload = includeAllStaged ? {} : { files, keepIndex: true }
      await onStashFile(payload)
      message.success(
        isMultipleSelection ? t('fileMenu.filesStashed', { n: files.length }) : t('fileMenu.fileStashed')
      )
      onClose()
    } catch (error) {
      message.error(t('fileMenu.stashFailed'))
      console.error('Stash error:', error)
    }
  }

  const handleStageMultiple = async () => {
    try {
      await onStageFile(selectedFiles)
      message.success(t('fileMenu.filesStaged', { n: selectedFiles.length }))
      onClose()
    } catch (error) {
      message.error(t('fileMenu.stageFailed'))
      console.error('Stage error:', error)
    }
  }

  const handleUnstageMultiple = async () => {
    try {
      await onUnstageFile(selectedFiles)
      message.success(t('fileMenu.filesUnstaged', { n: selectedFiles.length }))
      onClose()
    } catch (error) {
      message.error(t('fileMenu.unstageFailed'))
      console.error('Unstage error:', error)
    }
  }

  const handleDiscardOrRemove = async () => {
    try {
      if (isMultipleSelection) {
        const hasNewFiles = selectedFiles.some((file) => isNewFile(file))

        if (hasNewFiles && onRemoveFile) {
          await onRemoveFile(selectedFiles)
          message.success(t('fileMenu.filesRemoved', { n: selectedFiles.length }))
        } else {
          await onDiscardChanges(selectedFiles)
          message.success(t('fileMenu.filesDiscarded', { n: selectedFiles.length }))
        }
      } else {
        if (isNewFile(fileName) && onRemoveFile) {
          await onRemoveFile(fileName)
          message.success(t('fileMenu.fileRemoved'))
        } else {
          await onDiscardChanges(fileName)
          message.success(t('fileMenu.fileDiscarded'))
        }
      }
      onClose()
    } catch (error) {
      message.error(t('fileMenu.discardFailed'))
      console.error('Discard/Remove error:', error)
    }
  }

  if (!show) return null

  return (
    <div
      ref={contextMenuRef}
      className={styles.contextMenu}
      style={{
        top: pos.top,
        left: pos.left,
        // Hide for the very first paint while we measure & clamp; reveal once
        // adjusted coords are committed to avoid an off-screen flash.
        visibility: pos.ready ? 'visible' : 'hidden'
      }}
    >
      <div className={styles.contextMenuHeader}>
        <span className={styles.contextMenuFileName}>
          {isMultipleSelection ? t('file.selected', { n: selectedCount }) : fileName}
        </span>
      </div>
      <div className={styles.contextMenuContent}>
        {isMultipleSelection && (
          <>
            {isStaged ? (
              <button className={styles.contextMenuItem} onClick={handleUnstageMultiple}>
                <ArrowLeft size={14} />
                <span>{t('file.unstageN', { n: selectedCount })}</span>
              </button>
            ) : (
              <button className={styles.contextMenuItem} onClick={handleStageMultiple}>
                <Plus size={14} />
                <span>{t('file.stageN', { n: selectedCount })}</span>
              </button>
            )}
            <div className={styles.contextMenuDivider} />
          </>
        )}
        <button className={styles.contextMenuItem} onClick={handleCopyFileName}>
          <Copy size={14} />
          <span>{isMultipleSelection ? t('file.copyNames') : t('file.copyName')}</span>
        </button>
        <button className={styles.contextMenuItem} onClick={handleCopyPath}>
          <ExternalLink size={14} />
          <span>{isMultipleSelection ? t('file.copyPaths') : t('file.copyPath')}</span>
        </button>
        {!isMultipleSelection && onShowHistory && (
          <button className={styles.contextMenuItem} onClick={handleShowHistory}>
            <History size={14} />
            <span>{t('file.history')}</span>
          </button>
        )}
        {!isMultipleSelection && (
          <button className={styles.contextMenuItem} onClick={handleOpenFolder}>
            <FolderOpen size={14} />
            <span>{t('file.openFolder')}</span>
          </button>
        )}
        {!isStaged && (
          <>
            <button className={styles.contextMenuItem} onClick={() => handleStash(false)}>
              <Archive size={14} />
              <span>{t('file.stashOnly')}</span>
            </button>
            <button className={styles.contextMenuItem} onClick={() => handleStash(true)}>
              <Archive size={14} />
              <span>{t('file.stashWithStaged')}</span>
            </button>
          </>
        )}
        <div className={styles.contextMenuDivider} />
        <button
          className={`${styles.contextMenuItem} ${styles.danger}`}
          onClick={handleDiscardOrRemove}
        >
          <Trash2 size={14} />
          <span>
            {isMultipleSelection
              ? t('file.discardRemove')
              : isNewFile(fileName)
                ? t('file.remove')
                : t('file.discard')}
          </span>
        </button>
      </div>
    </div>
  )
}
