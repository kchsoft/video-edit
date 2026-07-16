import { useState } from 'react'
import { resolveTheme, setThemeSetting, type ResolvedTheme } from './theme'

/** 라이트/다크 전환 버튼. 누르면 수동 설정으로 고정된다. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<ResolvedTheme>(() => resolveTheme())

  const toggle = () => {
    const next: ResolvedTheme = theme === 'dark' ? 'light' : 'dark'
    setThemeSetting(next)
    setTheme(next)
  }

  return (
    <button
      className="btn theme-toggle"
      onClick={toggle}
      title={theme === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환'}
      aria-label="테마 전환"
    >
      {theme === 'dark' ? '☀' : '☾'}
    </button>
  )
}
