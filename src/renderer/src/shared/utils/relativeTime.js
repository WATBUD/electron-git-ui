import { t } from '@renderer/shared/i18n'

// Format an ISO date string as a short relative time (e.g. "3h ago", "2d ago").
// Returns an empty string for falsy / unparseable inputs.
export const formatRelativeTime = (isoDate) => {
  if (!isoDate) return ''
  const then = new Date(isoDate).getTime()
  if (Number.isNaN(then)) return ''

  const diffSec = Math.max(0, Math.floor((Date.now() - then) / 1000))
  if (diffSec < 60) return t('time.justNow')
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return t('time.minAgo', { n: diffMin })
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return t('time.hrAgo', { n: diffHr })
  const diffDay = Math.floor(diffHr / 24)
  if (diffDay < 7) return t('time.dayAgo', { n: diffDay })
  const diffWk = Math.floor(diffDay / 7)
  if (diffWk < 5) return t('time.wkAgo', { n: diffWk })
  const diffMo = Math.floor(diffDay / 30)
  if (diffMo < 12) return t('time.moAgo', { n: diffMo })
  const diffYr = Math.floor(diffDay / 365)
  return t('time.yrAgo', { n: diffYr })
}

// Full local datetime — used as a tooltip when hovering the relative label.
export const formatAbsoluteTime = (isoDate) => {
  if (!isoDate) return ''
  const d = new Date(isoDate)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleString()
}
