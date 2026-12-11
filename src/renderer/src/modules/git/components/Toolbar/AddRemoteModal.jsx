/* eslint-disable react/prop-types */
import { useState } from 'react'
import { ModalPortal } from '../../../../shared/components/ModalPortal'
import styles from './Toolbar.module.css'
import { useT } from '@renderer/shared/i18n'

const inputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '8px 10px',
  borderRadius: 7,
  border: '1px solid rgba(255, 255, 255, 0.18)',
  background: 'rgba(0, 0, 0, 0.25)',
  color: 'white',
  fontSize: 13,
  outline: 'none'
}
const labelStyle = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: '#ccc' }

// Connect a local-only repository to a remote (`git remote add <name> <url>`).
export const AddRemoteModal = ({ onClose, onAdded }) => {
  const t = useT()
  const [name, setName] = useState('origin')
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const canAdd = name.trim() && url.trim() && !busy

  const handleAdd = async (e) => {
    e?.preventDefault?.()
    if (!canAdd) return
    setBusy(true)
    setError('')
    try {
      const result = await window.git.addRemote({ name: name.trim(), url: url.trim() })
      if (!result?.success) {
        setError(result?.message || t('err.remoteUrlInvalid'))
        return
      }
      onAdded?.(result.data)
      onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <ModalPortal>
      <div className={styles.dialogOverlay} onClick={() => !busy && onClose()}>
        <form className={styles.dialog} onClick={(e) => e.stopPropagation()} onSubmit={handleAdd}>
          <h3>{t('addRemote.title')}</h3>
          <div
            className={styles.dialogContent}
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5, color: 'rgba(255,255,255,0.6)' }}>
              {t('addRemote.subtitle')}
            </p>
            <label style={labelStyle}>
              {t('addRemote.url')}
              <input
                style={inputStyle}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={t('addRemote.urlPlaceholder')}
                autoFocus
                spellCheck={false}
              />
            </label>
            <label style={labelStyle}>
              {t('addRemote.name')}
              <input
                style={inputStyle}
                value={name}
                onChange={(e) => setName(e.target.value)}
                spellCheck={false}
              />
            </label>
            {error && (
              <div style={{ color: '#ff6961', fontSize: 12, whiteSpace: 'pre-wrap' }}>{error}</div>
            )}
          </div>
          <div className={styles.dialogButtons}>
            <button type="button" onClick={onClose} disabled={busy} className={styles.cancelBtn}>
              {t('ui.cancel')}
            </button>
            <button type="submit" disabled={!canAdd} className={styles.confirmBtn}>
              {busy ? t('addRemote.adding') : t('addRemote.add')}
            </button>
          </div>
        </form>
      </div>
    </ModalPortal>
  )
}

export default AddRemoteModal
