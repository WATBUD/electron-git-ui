/* eslint-disable react/prop-types */
import React from 'react'
import { useDispatch, useSelector } from 'react-redux'
import { User, X } from 'lucide-react'
import { ModalPortal } from '../../../../shared/components/ModalPortal'
import { useOverlayDismiss } from '../../../../shared/hooks/useOverlayDismiss'
import { fetchUserConfig } from '../../store/git'
import { AuthorPicker } from '../Author/AuthorPicker'
import { rememberAuthor } from '../../../../shared/utils/authorHistory'
import styles from './ProjectList.module.css'
import { projectDisplayName } from '../../../../shared/utils/projectName'
import { useT } from '@renderer/shared/i18n'

const SCOPE_LABEL_KEY = {
  local: 'authorModal.scope.local',
  global: 'authorModal.scope.global',
  none: 'authorModal.scope.none'
}

/**
 * Shown whenever a new project is opened / cloned: displays the author git will
 * use for commits in that repo and lets the user either keep it or change it
 * (saved to the repo's local config).
 */
export const AuthorPromptModal = ({ repoPath, onClose }) => {
  const t = useT()
  const dispatch = useDispatch()
  const currentRepoPath = useSelector((state) => state.git.repoPath)
  const overlayProps = useOverlayDismiss(onClose)

  const [loading, setLoading] = React.useState(true)
  const [config, setConfig] = React.useState({ name: '', email: '', scope: 'none' })
  const [editing, setEditing] = React.useState(false)
  const [draft, setDraft] = React.useState({ name: '', email: '' })
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')

  const projectNames = useSelector((state) => state.git.projectNames)
  const projectName = projectDisplayName(repoPath, projectNames)

  React.useEffect(() => {
    let cancelled = false
    ;(async () => {
      const result = await window.git.getUserConfig(repoPath)
      if (cancelled) return
      if (result?.success) {
        setConfig(result.data)
        setDraft({ name: result.data.name, email: result.data.email })
        // Nothing configured yet → go straight to the edit form.
        if (result.data.scope === 'none') setEditing(true)
      } else {
        setError(result?.message || t('authorModal.readError'))
      }
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [repoPath])

  const canSave = draft.name.trim() && draft.email.trim() && !saving

  const handleSave = async (e) => {
    e?.preventDefault?.()
    if (!canSave) return
    setSaving(true)
    setError('')
    try {
      const result = await window.git.setUserConfig(
        { name: draft.name, email: draft.email },
        repoPath
      )
      if (!result?.success) {
        setError(result?.message || t('authorModal.saveError'))
        return
      }
      rememberAuthor(draft.name, draft.email)
      // Keep the toolbar's author badge in sync when this is the open repo.
      if (repoPath === currentRepoPath) dispatch(fetchUserConfig())
      onClose()
    } catch (err) {
      setError(err.message || t('authorModal.saveError'))
    } finally {
      setSaving(false)
    }
  }

  const hasAuthor = Boolean(config.name || config.email)

  return (
    <ModalPortal>
      <div className={styles.modalBackdrop} {...overlayProps}>
        <form className={styles.cloneModal} onSubmit={handleSave}>
          <div className={styles.modalHeader}>
            <div>
              <h3>{t('authorModal.title')}</h3>
              <p>{t('authorModal.subtitle', { project: projectName })}</p>
            </div>
            <button type="button" onClick={onClose} title={t('authorModal.keepTitle')}>
              <X size={18} />
            </button>
          </div>

          {loading ? (
            <div className={styles.authorLoading}>{t('common.loading')}</div>
          ) : (
            <>
              <div className={styles.authorCard}>
                <User size={16} className={styles.authorCardIcon} />
                <div className={styles.authorCardText}>
                  <div className={styles.authorCardName}>{config.name || t('author.noName')}</div>
                  <div className={styles.authorCardEmail}>
                    {config.email || t('author.noEmail')}
                  </div>
                </div>
                <span className={`${styles.authorScope} ${styles[`scope_${config.scope}`] || ''}`}>
                  {t(SCOPE_LABEL_KEY[config.scope] || SCOPE_LABEL_KEY.none)}
                </span>
              </div>

              {config.scope === 'global' && !editing && (
                <p className={styles.authorHint}>{t('authorModal.globalHint')}</p>
              )}

              {editing && (
                <>
                  <AuthorPicker
                    current={{ name: draft.name.trim(), email: draft.email.trim() }}
                    onPick={(a) => setDraft({ name: a.name, email: a.email })}
                  />
                  <label>
                    {t('page.field.name')}
                    <input
                      value={draft.name}
                      onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                      placeholder="user.name"
                      autoFocus
                      spellCheck={false}
                    />
                  </label>
                  <label>
                    {t('page.field.email')}
                    <input
                      type="email"
                      value={draft.email}
                      onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))}
                      placeholder="user.email"
                      spellCheck={false}
                    />
                  </label>
                  <p className={styles.authorHint}>{t('authorModal.localHint')}</p>
                </>
              )}
            </>
          )}

          {error && <div className={styles.cloneError}>{error}</div>}

          <div className={styles.modalActions}>
            {editing ? (
              <>
                {hasAuthor && (
                  <button type="button" onClick={() => setEditing(false)} disabled={saving}>
                    {t('common.back')}
                  </button>
                )}
                <button type="submit" disabled={!canSave}>
                  {saving ? t('authorModal.saving') : t('authorModal.saveAs')}
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={() => setEditing(true)} disabled={loading}>
                  {t('authorModal.change')}
                </button>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  onClick={onClose}
                  disabled={loading}
                >
                  {t('authorModal.useCurrent')}
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </ModalPortal>
  )
}

export default AuthorPromptModal
