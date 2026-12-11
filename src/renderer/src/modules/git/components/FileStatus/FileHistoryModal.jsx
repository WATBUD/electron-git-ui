/* eslint-disable react/prop-types */
import { useState, useEffect, useMemo } from 'react'
import { X, Clock } from 'lucide-react'
import { DiffViewer, parseDiff } from '../Diff'
import { ModalPortal } from '../../../../shared/components/ModalPortal'
import { formatRelativeTime, formatAbsoluteTime } from '../../../../shared/utils/relativeTime'
import commitStyles from '../Commit/CommitDiffModal.module.css'
import styles from './FileHistoryModal.module.css'
import { useT } from '@renderer/shared/i18n'

const STATUS_KEYS = ['A', 'M', 'D', 'R', 'C']

// "Log selected" for one file: commits that touched it on the left, the change
// that commit made to the file on the right.
export const FileHistoryModal = ({ file, onClose }) => {
  const t = useT()
  const [commits, setCommits] = useState([])
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState(null)
  const [selectedHash, setSelectedHash] = useState(null)
  const [diff, setDiff] = useState('')
  const [diffLoading, setDiffLoading] = useState(false)
  const [diffError, setDiffError] = useState(null)

  useEffect(() => {
    let cancelled = false
    setListLoading(true)
    setListError(null)
    window.git
      .getFileHistory(file)
      .then((res) => {
        if (cancelled) return
        if (!res?.success) {
          setListError(res?.message || t('fileHistory.loadFailed'))
        } else {
          setCommits(res.data)
          setSelectedHash(res.data[0]?.hash || null)
        }
        setListLoading(false)
      })
      .catch((err) => {
        if (cancelled) return
        setListError(err?.message || t('fileHistory.loadFailed'))
        setListLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [file])

  const selected = useMemo(
    () => commits.find((c) => c.hash === selectedHash) || null,
    [commits, selectedHash]
  )

  useEffect(() => {
    if (!selected) {
      setDiff('')
      return
    }
    let cancelled = false
    setDiffLoading(true)
    setDiffError(null)
    const paths = selected.oldPath ? [selected.path, selected.oldPath] : [selected.path]
    window.git
      .getFileCommitDiff(selected.hash, paths)
      .then((res) => {
        if (cancelled) return
        if (!res?.success) setDiffError(res?.message || t('fileHistory.diffFailed'))
        else setDiff(res.data?.diff || '')
        setDiffLoading(false)
      })
      .catch((err) => {
        if (cancelled) return
        setDiffError(err?.message || t('fileHistory.diffFailed'))
        setDiffLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selected])

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const parsed = useMemo(() => parseDiff(diff), [diff])

  return (
    <ModalPortal>
      <div className={commitStyles.modalOverlay} onClick={onClose}>
        <div
          className={`${commitStyles.macModal} ${commitStyles.commitDiffModal}`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className={commitStyles.commitDiffHeader}>
            <div className={commitStyles.commitDiffTitleRow}>
              <span className={commitStyles.commitDiffHashLabel}>{t('file.history')}</span>
              <h3 className={commitStyles.commitDiffHash} title={file}>
                {file}
              </h3>
              <span className={commitStyles.commitDiffTitleSpacer} />
              <span className={styles.count}>
                {commits.length > 0 && t('fileHistory.count', { n: commits.length })}
              </span>
              <button
                className={commitStyles.commitDiffClose}
                onClick={onClose}
                title={t('common.close')}
              >
                <X size={16} />
              </button>
            </div>
          </div>
          <div className={styles.body}>
            <div className={styles.list}>
              {listLoading ? (
                <div className={styles.hint}>{t('common.loading')}</div>
              ) : listError ? (
                <div className={`${styles.hint} ${styles.error}`}>{listError}</div>
              ) : commits.length === 0 ? (
                <div className={styles.hint}>{t('fileHistory.empty')}</div>
              ) : (
                commits.map((c) => (
                  <button
                    key={c.hash}
                    type="button"
                    className={`${styles.item} ${c.hash === selectedHash ? styles.itemActive : ''}`}
                    onClick={() => setSelectedHash(c.hash)}
                  >
                    <div className={styles.itemTop}>
                      <span className={styles.hash}>{c.shortHash}</span>
                      <span className={`${styles.status} ${styles['status' + c.status[0]] || ''}`}>
                        {STATUS_KEYS.includes(c.status[0])
                          ? t('fileHistory.status.' + c.status[0])
                          : c.status}
                      </span>
                    </div>
                    <div className={styles.message}>{c.message}</div>
                    <div className={styles.meta}>
                      <span>{c.author}</span>
                      <span title={formatAbsoluteTime(c.date)}>
                        <Clock size={10} /> {formatRelativeTime(c.date)}
                      </span>
                    </div>
                    {c.oldPath && <div className={styles.rename}>← {c.oldPath}</div>}
                  </button>
                ))
              )}
            </div>
            <div className={styles.diff}>
              {diffLoading ? (
                <div className={commitStyles.commitDiffLoading}>{t('common.loading')}</div>
              ) : diffError ? (
                <div className={commitStyles.commitDiffError}>{diffError}</div>
              ) : selected ? (
                <DiffViewer
                  key={selected.hash}
                  parsedFiles={parsed.files}
                  previewRef={selected.hash}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  )
}

export default FileHistoryModal
