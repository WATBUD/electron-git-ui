import { useSyncExternalStore } from 'react'
import {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  createTranslator,
  detectLanguage,
  isSupportedLanguage
} from '@shared/i18n/core'
import { dictionaries } from '@shared/i18n/dictionaries'

export { LANGUAGES }

const STORAGE_KEY = 'app_language'

const readStored = () => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    return isSupportedLanguage(saved) ? saved : null
  } catch {
    return null
  }
}

let language = readStored() || detectLanguage(navigator.language) || DEFAULT_LANGUAGE
let translator = createTranslator(dictionaries, language)
const listeners = new Set()

const emit = () => listeners.forEach((fn) => fn())

// The main process builds its own error messages, so it needs to know the language too.
const syncToMain = () => {
  try {
    window.git?.setLanguage?.(language)
  } catch {
    // main not ready yet — it defaults to English and is re-synced on the next change
  }
}

export const getLanguage = () => language

export const setLanguage = (code) => {
  if (!isSupportedLanguage(code) || code === language) return
  language = code
  translator = createTranslator(dictionaries, language)
  try {
    localStorage.setItem(STORAGE_KEY, code)
  } catch {
    // storage unavailable — the choice just won't persist
  }
  document.documentElement.lang = code
  syncToMain()
  emit()
}

// Keep other windows (e.g. the command-history popout) in step.
window.addEventListener('storage', (e) => {
  if (e.key === STORAGE_KEY && isSupportedLanguage(e.newValue) && e.newValue !== language) {
    language = e.newValue
    translator = createTranslator(dictionaries, language)
    document.documentElement.lang = language
    emit()
  }
})

document.documentElement.lang = language
syncToMain()

const subscribe = (fn) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// Non-React code (thunks, utils): reads the current language at call time.
export const t = (key, params) => translator(key, params)

/**
 * Hook for components: returns { t, language, setLanguage } and re-renders the
 * component whenever the language changes.
 */
export const useI18n = () => {
  const lang = useSyncExternalStore(subscribe, getLanguage)
  return { t: translator, language: lang, setLanguage }
}

export const useT = () => useI18n().t
