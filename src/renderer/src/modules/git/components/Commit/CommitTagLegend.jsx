import React from 'react'
import { Tag } from 'lucide-react'
import { CommitDisplayOptionsMenu } from './CommitDisplayOptions'
import { TEXT_SIZE, ICON_SIZE } from './constants'
import styles from './CommitDisplayOptions.module.css'
import { useT } from '@renderer/shared/i18n'

// showRemote=false (repo without any remote) hides the Remote only / Synced / Divergent entries.
export const CommitTagLegend = ({
  commitDisplay,
  toggleCommitDisplay,
  style,
  showRemote = true
}) => {
  const t = useT()
  return (
    <div className={styles.tagLegend} style={style}>
      <CommitDisplayOptionsMenu options={commitDisplay} toggle={toggleCommitDisplay} />
      <span className={styles.legendItem} style={{ gap: `${TEXT_SIZE / 3}px` }}>
        <span
          className={`${styles.legendBadge} ${styles.localOnly}`}
          style={{
            width: `${ICON_SIZE + 2}px`,
            height: `${ICON_SIZE + 2}px`
          }}
        >
          <Tag size={ICON_SIZE - 4} />
        </span>
        <span className={styles.legendText} style={{ fontSize: `${TEXT_SIZE - 2}px` }}>
          {t('commitLegend.localOnly')}
        </span>
      </span>
      {showRemote && (
        <>
          <span className={styles.legendItem} style={{ gap: `${TEXT_SIZE / 3}px` }}>
            <span
              className={`${styles.legendBadge} ${styles.remoteOnly}`}
              style={{
                width: `${ICON_SIZE + 2}px`,
                height: `${ICON_SIZE + 2}px`
              }}
            >
              <Tag size={ICON_SIZE - 4} />
            </span>
            <span className={styles.legendText} style={{ fontSize: `${TEXT_SIZE - 2}px` }}>
              {t('commitLegend.remoteOnly')}
            </span>
          </span>
          <span className={styles.legendItem} style={{ gap: `${TEXT_SIZE / 3}px` }}>
            <span
              className={`${styles.legendBadge} ${styles.synced}`}
              style={{
                width: `${ICON_SIZE + 2}px`,
                height: `${ICON_SIZE + 2}px`
              }}
            >
              <Tag size={ICON_SIZE - 4} />
            </span>
            <span className={styles.legendText} style={{ fontSize: `${TEXT_SIZE - 2}px` }}>
              {t('commitLegend.synced')}
            </span>
          </span>
          <span className={styles.legendItem} style={{ gap: `${TEXT_SIZE / 3}px` }}>
            <span
              className={`${styles.legendBadge} ${styles.divergent}`}
              style={{
                width: `${ICON_SIZE + 2}px`,
                height: `${ICON_SIZE + 2}px`
              }}
            >
              <Tag size={ICON_SIZE - 4} />
            </span>
            <span className={styles.legendText} style={{ fontSize: `${TEXT_SIZE - 2}px` }}>
              {t('commitLegend.divergent')}
            </span>
          </span>
        </>
      )}
    </div>
  )
}

export default CommitTagLegend
