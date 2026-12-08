import React from 'react'
import styles from './LeftSideBar.module.css'
import { GIT_TABS } from '../../constants/tabs'
import { Folder, GitBranch, FileText, Package, GitMerge } from 'lucide-react'
import { useT } from '@renderer/shared/i18n'

const LeftSideBar = ({ activeTab, onTabChange, isRepoSelected }) => {
  const t = useT()
  const menuItems = [
    { id: GIT_TABS.PROJECTS, label: t('layout.tab.projects'), icon: <Folder size={16} />, alwaysEnabled: true },
    { id: GIT_TABS.BRANCH_VIEW, label: t('layout.tab.branches'), icon: <GitBranch size={16} /> },
    { id: GIT_TABS.FILES, label: t('layout.tab.fileStatus'), icon: <FileText size={16} /> },
    { id: GIT_TABS.STASHES, label: t('layout.tab.stashes'), icon: <Package size={16} /> }
  ]

  return (
    <div className={styles.sidebar}>
      <div className={styles.sidebarScroll}>
        <div className={styles.sidebarHeader}>
          <div className={styles.brand}>
            <span className={styles.brandLogo}>
              <GitMerge size={14} strokeWidth={2.4} />
            </span>
            <div className={styles.brandText}>
              <span className={styles.brandName}>Tide Git</span>
              <span className={styles.brandTagline}>{t('layout.brandTagline')}</span>
            </div>
          </div>
        </div>
        <nav className={styles.menu}>
          {menuItems.map((item) => {
            const isDisabled = !item.alwaysEnabled && !isRepoSelected
            const isActive = activeTab === item.id
            return (
              <button
                key={item.id}
                className={`${styles.menuItem} ${isActive ? styles.active : ''}`}
                onClick={() => !isDisabled && onTabChange(item.id)}
                disabled={isDisabled}
              >
                <span className={styles.iconWrapper}>{item.icon}</span>
                <span className={styles.label}>{item.label}</span>
              </button>
            )
          })}
        </nav>
      </div>
    </div>
  )
}

export default LeftSideBar
