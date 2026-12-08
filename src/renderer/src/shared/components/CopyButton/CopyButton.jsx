import React, { useState, forwardRef } from 'react'
import { Copy, Check } from 'lucide-react'
import styles from './CopyButton.module.css'
import { useT } from '@renderer/shared/i18n'

export const CopyButton = forwardRef(
  (
    { textToCopy, title, size = 14, className = '', showCopiedText = false, ...props },
    ref
  ) => {
    const t = useT()
    const [copied, setCopied] = useState(false)

    const handleCopy = async (e) => {
      e.stopPropagation()

      try {
        await navigator.clipboard.writeText(textToCopy)
        setCopied(true)

        // Reset copied state after 2 seconds
        setTimeout(() => {
          setCopied(false)
        }, 2000)
      } catch (err) {
        console.error('Failed to copy text:', err)
      }
    }

    // Map potential legacy class names from prop to styles
    const resolvedClassName = className === 'hash-style' ? styles.hashStyle : className

    return (
      <button
        ref={ref}
        onClick={handleCopy}
        className={`${styles.copyButton} ${copied ? styles.copied : ''} ${resolvedClassName}`}
        title={title ?? t('ui.copy')}
        {...props}
      >
        {copied ? <Check size={size} /> : <Copy size={size} />}
        {showCopiedText && copied && <span className={styles.copiedText}>{t('ui.copied')}</span>}
      </button>
    )
  }
)

export default CopyButton
