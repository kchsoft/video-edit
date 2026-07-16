/** 테마 설정: 'system'이면 OS 설정을 따르고, 수동 선택은 localStorage에 남는다. */
export type ThemeSetting = 'light' | 'dark' | 'system'
export type ResolvedTheme = 'light' | 'dark'

const STORAGE_KEY = 'theme'
const media = () => window.matchMedia('(prefers-color-scheme: dark)')

export function getThemeSetting(): ThemeSetting {
  const v = localStorage.getItem(STORAGE_KEY)
  return v === 'light' || v === 'dark' ? v : 'system'
}

export function resolveTheme(setting: ThemeSetting = getThemeSetting()): ResolvedTheme {
  if (setting === 'system') return media().matches ? 'dark' : 'light'
  return setting
}

function apply(setting: ThemeSetting) {
  document.documentElement.dataset.theme = resolveTheme(setting)
}

export function setThemeSetting(setting: ThemeSetting) {
  if (setting === 'system') localStorage.removeItem(STORAGE_KEY)
  else localStorage.setItem(STORAGE_KEY, setting)
  apply(setting)
}

/** 앱 시작 시 1회 호출. 수동 설정이 없는 동안은 OS 테마 변경을 따라간다. */
export function initTheme() {
  apply(getThemeSetting())
  media().addEventListener('change', () => {
    if (getThemeSetting() === 'system') apply('system')
  })
}
