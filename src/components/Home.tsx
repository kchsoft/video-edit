import { useCallback, useEffect, useRef, useState } from 'react'
import {
  deleteProject,
  exportProjectZip,
  importProjectZip,
  listProjects,
  renameProject,
  type ProjectListItem,
} from '../store/projectStore'
import { Button, Dialog, ThemeToggle, useToast } from '../ui'

interface Props {
  onOpenProject: (id: string) => void
  onCreate: (file: File | null) => void
  onOpenLoudness: () => void
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)}GB`
}

function formatDate(ts: number): string {
  const d = new Date(ts)
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  if (sameDay) return `오늘 ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`
  return `${d.getMonth() + 1}월 ${d.getDate()}일`
}

export function Home({ onOpenProject, onCreate, onOpenLoudness }: Props) {
  const toast = useToast()
  const inputRef = useRef<HTMLInputElement>(null)
  const [projects, setProjects] = useState<ProjectListItem[] | null>(null)
  const [thumbUrls, setThumbUrls] = useState<Map<string, string>>(new Map())
  const [dragOver, setDragOver] = useState(false)
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<ProjectListItem | null>(null)
  const [error, setError] = useState('')

  const refresh = useCallback(() => {
    void listProjects()
      .then(setProjects)
      .catch(() => setProjects([]))
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  // 카드 썸네일 objectURL은 목록이 바뀔 때마다 새로 만들고 이전 것을 해제한다
  useEffect(() => {
    if (!projects) return
    const urls = new Map<string, string>()
    for (const p of projects) {
      if (p.thumb) urls.set(p.id, URL.createObjectURL(p.thumb))
    }
    setThumbUrls(urls)
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url)
    }
  }, [projects])

  const handleFile = useCallback(
    async (file: File | undefined | null) => {
      if (!file) return
      setError('')
      if (file.name.toLowerCase().endsWith('.zip')) {
        try {
          const id = await importProjectZip(file)
          toast('프로젝트를 가져왔어요.')
          onOpenProject(id)
        } catch (e) {
          setError(e instanceof Error ? e.message : '프로젝트 파일을 가져오지 못했어요.')
        }
        return
      }
      onCreate(file)
    },
    [onCreate, onOpenProject, toast],
  )

  const handleExportZip = useCallback(
    async (item: ProjectListItem) => {
      try {
        const blob = await exportProjectZip(item.id)
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `${item.name}.project.zip`
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        toast('프로젝트 파일이 다운로드됐어요. 다른 기기에서 열 수 있어요.')
      } catch {
        setError('프로젝트 파일을 만들지 못했어요.')
      }
    },
    [toast],
  )

  return (
    <div className="app home">
      <div className="app-header">
        <span className="logo">▶ 영상 편집기</span>
        <div className="header-right">
          <ThemeToggle />
        </div>
      </div>

      {error && <div className="error-bar">{error}</div>}

      <div
        className={`dropzone home-hero${dragOver ? ' drag-over' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          setDragOver(true)
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragOver(false)
          void handleFile(e.dataTransfer.files?.[0])
        }}
      >
        <div className="dropzone-icon">▶</div>
        <p className="dropzone-title">영상이나 음악을 끌어다 놓으세요</p>
        <p className="dropzone-sub">MP4, MOV, WEBM / MP3, WAV 등 · 프로젝트 파일(.zip)을 놓으면 가져와요</p>
        <div className="home-hero-actions">
          <Button
            variant="primary"
            onClick={(e) => {
              e.stopPropagation()
              inputRef.current?.click()
            }}
          >
            파일 열기
          </Button>
          <Button
            onClick={(e) => {
              e.stopPropagation()
              onCreate(null)
            }}
          >
            빈 프로젝트
          </Button>
        </div>
        <p className="dropzone-sub">파일은 내 컴퓨터 밖으로 나가지 않아요.</p>
        <input
          ref={inputRef}
          type="file"
          accept="audio/*,video/*,.zip"
          hidden
          onChange={(e) => {
            void handleFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
      </div>

      <h2 className="home-section-title">최근 프로젝트</h2>
      {projects === null ? (
        <div className="home-empty">불러오는 중…</div>
      ) : projects.length === 0 ? (
        <div className="home-empty">
          만든 영상이 여기에 보관돼요. 위에 파일을 끌어다 놓고 첫 프로젝트를 시작해 보세요.
        </div>
      ) : (
        <div className="project-grid">
          {projects.map((p) => (
            <div key={p.id} className="project-card">
              <button className="project-thumb" onClick={() => onOpenProject(p.id)} title="이어서 작업">
                {thumbUrls.get(p.id) ? <img src={thumbUrls.get(p.id)} alt="" /> : <span className="project-thumb-icon">{p.hasVideo ? '▶' : '♪'}</span>}
              </button>
              <div className="project-card-body">
                {renamingId === p.id ? (
                  <input
                    className="project-name-input"
                    autoFocus
                    defaultValue={p.name}
                    onBlur={(e) => {
                      const v = e.target.value.trim()
                      setRenamingId(null)
                      if (v && v !== p.name) {
                        void renameProject(p.id, v).then(refresh)
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                      if (e.key === 'Escape') setRenamingId(null)
                    }}
                  />
                ) : (
                  <button className="project-card-name" onClick={() => onOpenProject(p.id)} title={p.name}>
                    {p.name}
                  </button>
                )}
                <div className="project-card-meta">
                  {formatDate(p.updatedAt)} · {formatSize(p.size)}
                </div>
              </div>
              <div className="card-menu-wrap">
                <button className="card-menu-btn" onClick={() => setMenuFor(menuFor === p.id ? null : p.id)} aria-label="프로젝트 메뉴">
                  ⋯
                </button>
                {menuFor === p.id && (
                  <>
                    <div className="menu-backdrop" onClick={() => setMenuFor(null)} />
                    <div className="card-menu">
                      <button
                        onClick={() => {
                          setMenuFor(null)
                          setRenamingId(p.id)
                        }}
                      >
                        이름 변경
                      </button>
                      <button
                        onClick={() => {
                          setMenuFor(null)
                          void handleExportZip(p)
                        }}
                      >
                        프로젝트 파일로 내보내기
                      </button>
                      <button
                        className="card-menu-danger"
                        onClick={() => {
                          setMenuFor(null)
                          setDeleting(p)
                        }}
                      >
                        삭제
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <h2 className="home-section-title">빠른 도구</h2>
      <button className="tool-card" onClick={onOpenLoudness}>
        <span className="tool-card-title">여러 영상 볼륨 맞추기</span>
        <span className="tool-card-desc">mp4 여러 개의 볼륨을 한 번에 같은 크기로 맞춰요 — 프로젝트 없이 바로 사용</span>
      </button>

      <Dialog
        open={!!deleting}
        title="프로젝트 삭제"
        onClose={() => setDeleting(null)}
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>취소</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (!deleting) return
                void deleteProject(deleting.id).then(() => {
                  setDeleting(null)
                  refresh()
                  toast('프로젝트를 삭제했어요.')
                })
              }}
            >
              삭제
            </Button>
          </>
        }
      >
        <p>
          '{deleting?.name}' 프로젝트를 삭제할까요?
          <br />
          삭제하면 되돌릴 수 없어요. ({deleting ? formatSize(deleting.size) : ''} 확보)
        </p>
      </Dialog>
    </div>
  )
}
