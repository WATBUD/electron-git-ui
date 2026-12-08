/* eslint-disable react/prop-types */
import styles from './BranchList.module.css'
import { useOverlayDismiss } from '../../../../shared/hooks/useOverlayDismiss'
import { useT } from '@renderer/shared/i18n'

export const CreateBranchModal = ({ state, setState, onSubmit, branchPrefix }) => {
  const t = useT()
  const close = () => setState({ show: false, branchName: '' })
  const overlayProps = useOverlayDismiss(close)
  if (!state.show) return null
  return (
    <div className={styles.modalOverlay} {...overlayProps}>
      <div className={styles.macModal} onClick={(e) => e.stopPropagation()}>
        <h3>{t('branchModal.createTitle')}</h3>
        <div className={styles.modalBody}>
          {branchPrefix && (
            <div className={styles.modalOldName}>
              <span>{t('branchModal.prefix')}</span>
              <code>{branchPrefix}</code>
            </div>
          )}
          <input
            value={state.branchName}
            onChange={(e) => setState((prev) => ({ ...prev, branchName: e.target.value }))}
            placeholder={t('branchModal.namePlaceholder')}
            className={styles.modalInput}
            autoFocus
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (state.branchName?.trim()) onSubmit()
              } else if (e.key === 'Escape') {
                close()
              }
            }}
          />
        </div>
        <div className={styles.modalFooter}>
          <button onClick={close} className={styles.modalCancel}>
            {t('branchModal.cancel')}
          </button>
          <button
            onClick={onSubmit}
            disabled={!state.branchName || !state.branchName.trim()}
            className={styles.modalConfirm}
          >
            {t('branchModal.create')}
          </button>
        </div>
      </div>
    </div>
  )
}

export default CreateBranchModal
