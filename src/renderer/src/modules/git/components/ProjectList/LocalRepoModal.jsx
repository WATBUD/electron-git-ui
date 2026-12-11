/* eslint-disable react/prop-types */
import React from 'react'
import { FolderOpen, X } from 'lucide-react'
import { ModalPortal } from '../../../../shared/components/ModalPortal'
import { useOverlayDismiss } from '../../../../shared/hooks/useOverlayDismiss'
import styles from './ProjectList.module.css'
import { folderName } from '../../../../shared/utils/projectName'
import { useT } from '@renderer/shared/i18n'

/**
 * SourceTree-style "Create local repository": pick a folder and run `git init`
 * directly in it (no extra sub-folder). No remote is required — one can be added
 * later.
 *
 * onCreated(result) receives { repoPath, reused, initialCommit, commitSkipped }.
 */
export const LocalRepoModal = ({ onClose, onCreated }) => {
  const t = useT()
  const [folder, setFolder] = React.useState('')
  const [name, setName] = React.useState('')
  const [branch, setBranch] = React.useState('main')
  const [readme, setReadme] = React.useState(true)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const overlayProps = useOverlayDismiss(() => {
    if (!busy) onClose()
  })

  const canCreate = folder.trim() && branch.trim() && !busy

  const handleBrowse = async () => {
    const result = await window.git.selectDirectory(t('localRepo.location'))
    if (result?.success && !result.data.canceled) setFolder(result.data.path)
  }

  const handleSubmit = async (e) => {
    e?.preventDefault?.()
    if (!canCreate) return
    setBusy(true)
    setError('')
    try {
      const result = await window.git.initRepository({
        path: folder.trim(),
        branch: branch.trim(),
        readme
      })
      if (!result?.success) {
        setError(result?.message || t('err.initFailed'))
        return
      }
      onCreated({ ...result.data, displayName: name.trim() || folderName(folder.trim()) })
    } catch (err) {
      setError(err.message || t('err.initFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalPortal>
      <div className={styles.modalBackdrop} {...overlayProps}>
        <form className={styles.cloneModal} onSubmit={handleSubmit}>
          <div className={styles.modalHeader}>
            <div>
              <h3>{t('localRepo.title')}</h3>
              <p>{t('localRepo.subtitle')}</p>
            </div>
            <button type="button" onClick={onClose} disabled={busy}>
              <X size={18} />
            </button>
          </div>

          <label>
            {t('localRepo.location')}
            <div className={styles.destinationFieldFull}>
              <input
                className={styles.destinationInput}
                value={folder}
                onChange={(e) => setFolder(e.target.value)}
                autoFocus
                spellCheck={false}
              />
              <button
                type="button"
                className={styles.destinationBrowse}
                onClick={handleBrowse}
                title={t('localRepo.browse')}
              >
                <FolderOpen size={14} />
              </button>
            </div>
          </label>

          <label>
            {t('localRepo.name')}
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={folderName(folder.trim()) || t('localRepo.namePlaceholder')}
              spellCheck={false}
            />
          </label>
          <p className={styles.authorHint}>{t('localRepo.nameHint')}</p>

          <label>
            {t('localRepo.branch')}
            <input value={branch} onChange={(e) => setBranch(e.target.value)} spellCheck={false} />
          </label>

          <label className={styles.checkRow}>
            <input type="checkbox" checked={readme} onChange={(e) => setReadme(e.target.checked)} />
            <span>{t('localRepo.readme')}</span>
          </label>

          {error && <div className={styles.cloneError}>{error}</div>}

          <div className={styles.modalActions}>
            <button type="button" onClick={onClose} disabled={busy}>
              {t('ui.cancel')}
            </button>
            <button type="submit" disabled={!canCreate}>
              {busy ? t('localRepo.creating') : t('localRepo.create')}
            </button>
          </div>
        </form>
      </div>
    </ModalPortal>
  )
}

export default LocalRepoModal
