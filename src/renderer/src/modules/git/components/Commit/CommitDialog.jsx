/* eslint-disable react/prop-types */
import { useEffect, useRef } from 'react'
import { ModalPortal } from '../../../../shared/components/ModalPortal'
import styles from './CommitDialog.module.css'
import { useT } from '@renderer/shared/i18n'

export const CommitDialog = ({
  show,
  onClose,
  onConfirm,
  loading,
  commitMessage,
  setCommitMessage,
  commitAndPush,
  setCommitAndPush,
  // true for a repo without any remote — "Commit & Push" is not possible
  pushDisabled = false
}) => {
  const t = useT()
  const textareaRef = useRef(null)

  useEffect(() => {
    if (show && textareaRef.current) {
      // Place cursor at the end on open so a pre-filled message is easy to
      // append to. Intentionally not depending on commitMessage — re-running
      // on every keystroke would yank the caret to the end mid-typing.
      const len = textareaRef.current.value.length
      textareaRef.current.focus()
      textareaRef.current.setSelectionRange(len, len)
    }
  }, [show])

  if (!show) return null

  return (
    <ModalPortal>
      <div className={styles.dialogOverlay} onClick={onClose}>
        <div className={styles.dialog} onClick={(e) => e.stopPropagation()}>
          <h3>{t('commitDialog.title')}</h3>
          <div className={styles.dialogContent}>
            <textarea
              ref={textareaRef}
              value={commitMessage}
              onChange={(e) => setCommitMessage(e.target.value)}
              placeholder={t('commitDialog.placeholder')}
              className={styles.commitMessageInput}
            />
            <label
              className={styles.checkboxLabel}
              style={pushDisabled ? { opacity: 0.45 } : undefined}
              title={pushDisabled ? t('toolbar.noRemoteTip') : undefined}
            >
              <span>{t('commitDialog.pushAfter')}</span>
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
                  checked={commitAndPush}
                  disabled={pushDisabled}
                  onChange={(e) => setCommitAndPush(e.target.checked)}
                />
                <div className={styles.toggleSwitch}></div>
              </div>
            </label>
          </div>
          <div className={styles.dialogButtons}>
            <button onClick={onClose} className={styles.cancelBtn}>
              {t('commitDialog.cancel')}
            </button>
            <button
              onClick={onConfirm}
              disabled={loading || !commitMessage.trim()}
              className={styles.confirmBtn}
            >
              {commitAndPush ? t('commitDialog.commitAndPush') : t('commitDialog.commit')}
            </button>
          </div>
        </div>
      </div>
    </ModalPortal>
  )
}

export default CommitDialog
