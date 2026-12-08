import React from 'react'
import styles from './SearchInput.module.css'
import { useT } from '@renderer/shared/i18n'

export const SearchInput = ({
  value,
  onChange,
  placeholder,
  className = '',
  customStyle,
  ...props
}) => {
  const t = useT()
  return (
    <div style={customStyle} className={styles.searchContainer}>
      <input
        type="text"
        value={value}
        onChange={onChange}
        placeholder={placeholder ?? t('ui.search')}
        className={`${styles.searchInput} ${className}`}
        {...props}
      />
    </div>
  )
}
