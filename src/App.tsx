import { useCallback, useEffect, useRef, useState } from 'react'
import { Editor } from './components/Editor'
import { Home } from './components/Home'
import { LoudnessMatch } from './components/LoudnessMatch'
import { newProjectId } from './store/projectStore'
import { Button, ThemeToggle } from './ui'

/** 해시 기반 라우팅: #/ 홈, #/edit/:id 편집기, #/tools/loudness 볼륨 맞추기 */
type Route = { kind: 'home' } | { kind: 'editor'; id: string } | { kind: 'loudness' }

function parseHash(): Route {
  const m = location.hash.match(/^#\/edit\/([\w-]+)/)
  if (m) return { kind: 'editor', id: m[1] }
  if (location.hash.startsWith('#/tools/loudness')) return { kind: 'loudness' }
  return { kind: 'home' }
}

export default function App() {
  const [route, setRoute] = useState<Route>(parseHash)
  // 홈에서 파일 드롭으로 새 프로젝트를 만들 때, 그 파일을 편집기 첫 로드로 넘긴다
  const pendingRef = useRef<{ id: string; file: File } | null>(null)

  useEffect(() => {
    const onHash = () => setRoute(parseHash())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const navigate = useCallback((hash: string) => {
    location.hash = hash
    setRoute(parseHash())
  }, [])

  const createProject = useCallback(
    (file: File | null) => {
      const id = newProjectId()
      if (file) pendingRef.current = { id, file }
      navigate(`#/edit/${id}`)
    },
    [navigate],
  )

  if (route.kind === 'editor') {
    const pending = pendingRef.current
    const initialFile = pending && pending.id === route.id ? pending.file : null
    return (
      <Editor
        key={route.id}
        projectId={route.id}
        initialFile={initialFile}
        onInitialFileConsumed={() => {
          pendingRef.current = null
        }}
        onBack={() => navigate('#/')}
      />
    )
  }

  if (route.kind === 'loudness') {
    return (
      <div className="app">
        <div className="app-header">
          <Button variant="ghost" onClick={() => navigate('#/')} title="홈으로">
            ←
          </Button>
          <span className="project-name">여러 영상 볼륨 맞추기</span>
          <div className="header-right">
            <ThemeToggle />
          </div>
        </div>
        <LoudnessMatch />
      </div>
    )
  }

  return (
    <Home
      onOpenProject={(id) => navigate(`#/edit/${id}`)}
      onCreate={createProject}
      onOpenLoudness={() => navigate('#/tools/loudness')}
    />
  )
}
