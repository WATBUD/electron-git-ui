// Shared by the renderer and the main process. Pure JS — no React, no Electron.
//
// One JSON file per language lives in ./locales (flat "dot.separated" keys).
// To add a language: drop a new <code>.json there, then register it in
// dictionaries.js and LANGUAGES below. Missing keys fall back to English, then
// to the key itself, so a half-translated file never shows blanks.

export const DEFAULT_LANGUAGE = 'en'

export const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'zh-TW', label: '繁體中文' }
]

export const isSupportedLanguage = (code) => LANGUAGES.some((l) => l.code === code)

// Pick a supported language from a browser/OS locale such as "zh-Hant-TW" or "en-US".
export const detectLanguage = (locale) => {
  const l = String(locale || '').toLowerCase()
  if (l.startsWith('zh')) return 'zh-TW'
  return DEFAULT_LANGUAGE
}

// "Hello {name}" + { name: 'A' } → "Hello A"; unknown placeholders are kept as-is.
const interpolate = (text, params) =>
  params ? text.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m)) : text

export const createTranslator = (dictionaries, language) => {
  const dict = dictionaries[language] || {}
  const fallback = dictionaries[DEFAULT_LANGUAGE] || {}
  return (key, params) => interpolate(dict[key] ?? fallback[key] ?? key, params)
}
