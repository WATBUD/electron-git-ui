import { useState } from 'react'
import { useT } from '@renderer/shared/i18n'

const initialConfirmState = {
  show: false,
  type: '',
  name: '',
  isRemote: false,
  mode: '',
  message: '',
  onConfirm: null,
  refreshCallback: null,
  toggle: null,
  toggleValue: false
}

export const useConfirmDialog = () => {
  // Subscribes the host component to language changes so titles re-render.
  const t = useT()
  const [confirmDialog, setConfirmDialog] = useState(initialConfirmState)

  const requestConfirm = ({
    type,
    name,
    isRemote = false,
    mode = '',
    message,
    onConfirm,
    refreshCallback,
    toggle = null
  }) => {
    setConfirmDialog({
      show: true,
      type,
      name,
      isRemote,
      mode,
      message: message || getDefaultMessage(type, name, isRemote, mode),
      onConfirm,
      refreshCallback,
      toggle,
      toggleValue: toggle?.defaultValue ?? false
    })
  }

  const setToggleValue = (value) => {
    setConfirmDialog((prev) => ({ ...prev, toggleValue: value }))
  }

  const handleConfirm = async () => {
    // Snapshot callbacks then close immediately so the user can't double-click.
    const onConfirm = confirmDialog.onConfirm
    const refreshCallback = confirmDialog.refreshCallback
    const toggleValue = confirmDialog.toggleValue
    setConfirmDialog(initialConfirmState)
    if (!onConfirm) return
    try {
      await onConfirm({ toggleValue })
      if (refreshCallback) refreshCallback()
    } catch (error) {
      console.error('Error in confirm action:', error)
    }
  }

  const handleCancel = () => {
    setConfirmDialog(initialConfirmState)
  }

  const getDefaultMessage = (type, name, isRemote, mode) => {
    switch (type) {
      case 'tag': {
        if (mode === 'local') return t('page.confirm.msg.tagLocal', { name })
        if (mode === 'remote') return t('page.confirm.msg.tagRemote', { name })
        return t('page.confirm.msg.tagBoth', { name })
      }
      case 'branch':
        if (isRemote) return t('page.confirm.msg.branchRemote', { name })
        return t('page.confirm.msg.branchLocal', { name })
      case 'reset':
        return t('page.confirm.msg.reset', { name })
      case 'stash':
        return t('page.confirm.msg.stash', { name })
      default:
        return t('page.confirm.msg.default')
    }
  }

  const getTitle = (type) => {
    switch (type) {
      case 'tag':
        return t('page.confirm.title.tag')
      case 'branch':
        return t('page.confirm.title.branch')
      case 'reset':
        return t('page.confirm.title.reset')
      case 'stash':
        return t('page.confirm.title.stash')
      default:
        return t('page.confirm.title.default')
    }
  }

  return {
    confirmDialog,
    requestConfirm,
    handleConfirm,
    handleCancel,
    setToggleValue,
    getTitle
  }
}
