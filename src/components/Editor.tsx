import { useCallback, useEffect, useRef, useState } from 'react'
import { applyGain, trim } from '../audio/edit'
import { decodeFile } from '../audio/decode'
import {
  canSplitAt,
  clipEnd,
  clipProps,
  copyRange,
  cutRange,
  flatten,
  insertClips,
  isDefaultClipProps,
  makeClip,
  mapFade,
  mapGain,
  mapReverse,
  moveClip,
  normalize,
  rippleDelete,
  splitAt,
  totalDuration,
  type Clip,
  type ClipProps,
} from '../audio/timeline'
import { encodeWav } from '../audio/encodeWav'
import { encodeMp3 } from '../audio/encodeMp3'
import { Player } from '../audio/player'
import { DropZone } from './DropZone'
import { TimelineBar } from './TimelineBar'
import { Inspector } from './Inspector'
import { TransportBar } from './TransportBar'
import { VideoPreview } from './VideoPreview'
import { Waveform, type Selection } from './Waveform'
import {
  getVideoSpec,
  hasVideoTrack,
  isUntouchedVideo,
  muxAudioIntoVideo,
  reencodeVideoWithClips,
  renderBackgroundVideo,
  type ProjectSpec,
} from '../video/remux'
import { extractThumbnail } from '../video/thumbnails'
import { makeSubtitle, type Subtitle, type SubtitleStyle } from '../video/subtitle'
import { LyricsPanel } from './LyricsPanel'
import { timeStretch } from '../audio/timestretch'
import { Button, Select, ThemeToggle, useToast } from '../ui'
import { loadProject, saveProject, type ProjectBackground, type ProjectSnapshot } from '../store/projectStore'

const MAX_HISTORY = 30

interface EditorProps {
  projectId: string
  /** 홈에서 파일 드롭으로 새 프로젝트를 만든 경우, 그 파일. 없으면 저장된 프로젝트를 복원한다. */
  initialFile?: File | null
  onInitialFileConsumed?: () => void
  onBack: () => void
}

export function Editor({ projectId, initialFile, onInitialFileConsumed, onBack }: EditorProps) {
  const toast = useToast()
  const [clips, setClips] = useState<Clip[] | null>(null)
  const [projectName, setProjectName] = useState('')
  const [editingName, setEditingName] = useState(false)
  const [loading, setLoading] = useState(!initialFile)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle')
  const [videoFiles, setVideoFiles] = useState<File[]>([])
  const [thumbnails, setThumbnails] = useState<Map<number, ImageBitmap>>(new Map())
  const [projectSpec, setProjectSpec] = useState<ProjectSpec | null>(null)
  const [selectedClipId, setSelectedClipId] = useState<number | null>(null)
  const [subtitles, setSubtitles] = useState<Subtitle[]>([])
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<number | null>(null)
  const [background, setBackground] = useState<ProjectBackground | null>(null)
  const [lyricsMode, setLyricsMode] = useState(false)
  const [crossfade, setCrossfade] = useState(false)
  const [kbps, setKbps] = useState(192)
  const [bgm, setBgm] = useState<{ buffer: AudioBuffer; fileName: string } | null>(null)
  const [loadCount, setLoadCount] = useState(0)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [cursor, setCursor] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const [clipboard, setClipboard] = useState<Clip[]>([])

  const historyRef = useRef<Clip[][]>([])
  const futureRef = useRef<Clip[][]>([])
  const [historySize, setHistorySize] = useState(0)
  const [futureSize, setFutureSize] = useState(0)

  const playerRef = useRef<Player | null>(null)
  if (!playerRef.current) {
    playerRef.current = new Player(
      (pos) => setCursor(pos),
      () => setPlaying(false),
    )
  }
  const player = playerRef.current

  const duration = clips ? totalDuration(clips) : 0

  /** 재생/내보내기용으로 BGM을 0초 위치의 보조 클립으로 얹은 임시 목록을 만든다. */
  const withBgm = useCallback(
    (cl: Clip[]) => (bgm ? [...cl, makeClip(bgm.buffer, 0)] : cl),
    [bgm],
  )

  const stopPlayback = useCallback(() => {
    player.stop()
    setPlaying(false)
  }, [player])

  const openFile = useCallback(
    async (file: File) => {
      stopPlayback()
      setError('')
      try {
        const decoded = await decodeFile(file)
        const isVideo = await hasVideoTrack(file)
        setClips([makeClip(decoded, 0, isVideo ? { start: 0, end: decoded.duration, fileIndex: 0 } : undefined)])
        setVideoFiles(isVideo ? [file] : [])
        // 프로젝트 규격은 첫 영상 기준 (짝수 해상도로 보정 — AVC 인코딩 제약)
        if (isVideo) {
          const spec = await getVideoSpec(file)
          setProjectSpec({ width: spec.width - (spec.width % 2), height: spec.height - (spec.height % 2) })
        } else {
          setProjectSpec(null)
        }
        setSelectedClipId(null)
        setSelectedSubtitleId(null)
        setBgm(null)
        setSubtitles([])
        setBackground(null)
        setCrossfade(false)
        setProjectName(file.name.replace(/\.[^.]+$/, ''))
        setLoadCount((n) => n + 1)
        setSelection(null)
        setCursor(0)
        historyRef.current = []
        futureRef.current = []
        setHistorySize(0)
        setFutureSize(0)
      } catch {
        setError(`"${file.name}" 파일을 디코딩할 수 없습니다. 지원되는 오디오/동영상 포맷(MP3, WAV, MP4, MOV, WEBM 등)인지 확인해 주세요.`)
      }
    },
    [stopPlayback],
  )

  /** 현재 작업을 유지한 채 새 음원(또는 같은 규격의 동영상)을 타임라인 끝에 클립으로 추가한다. */
  const addFile = useCallback(
    async (file: File) => {
      if (!clips) return openFile(file)
      stopPlayback()
      setError('')
      try {
        const isVideo = await hasVideoTrack(file)
        const decoded = await decodeFile(file)
        const at = totalDuration(clips)
        const fileIndex = videoFiles.length > 0 && isVideo ? videoFiles.length : -1
        const videoRange = fileIndex >= 0 ? { start: 0, end: decoded.duration, fileIndex } : undefined
        // applyEdit은 클로저의 clips를 쓰므로 히스토리 기록을 직접 처리
        historyRef.current.push(clips)
        if (historyRef.current.length > MAX_HISTORY) historyRef.current.shift()
        futureRef.current = []
        setHistorySize(historyRef.current.length)
        setFutureSize(0)
        setClips([...clips, makeClip(decoded, at, videoRange)])
        if (fileIndex >= 0) setVideoFiles((files) => [...files, file])
      } catch {
        setError(`"${file.name}" 파일을 디코딩할 수 없습니다. 지원되는 오디오/동영상 포맷(MP3, WAV, MP4, MOV, WEBM 등)인지 확인해 주세요.`)
      }
    },
    [clips, videoFiles, openFile, stopPlayback],
  )

  /** 배경음악을 보조 트랙으로 불러온다(기존 프로젝트 오디오와 독립적으로 볼륨 조절 후 믹싱). */
  const loadBgm = useCallback(async (file: File) => {
    setError('')
    try {
      const decoded = await decodeFile(file)
      setBgm({ buffer: decoded, fileName: file.name })
    } catch {
      setError(`"${file.name}" 파일을 디코딩할 수 없습니다. 지원되는 오디오 포맷인지 확인해 주세요.`)
    }
  }, [])

  const applyBgmGain = useCallback((gain: number) => {
    setBgm((cur) => (cur ? { ...cur, buffer: applyGain(cur.buffer, 0, cur.buffer.duration, gain) } : cur))
  }, [])

  const removeBgm = useCallback(() => setBgm(null), [])

  /** 현재 선택 구간(없으면 커서에서 3초)에 자막을 추가하고 선택한다. 스타일은 마지막 자막을 따른다. */
  const addSubtitle = useCallback(
    (text: string) => {
      if (!text.trim()) return
      const start = selection ? selection.start : cursor
      const end = selection ? selection.end : cursor + 3
      const lastStyle = subtitles[subtitles.length - 1]?.style
      const sub = makeSubtitle(text.trim(), start, end, lastStyle)
      setSubtitles((prev) => [...prev, sub])
      setSelectedSubtitleId(sub.id)
      setSelectedClipId(null)
    },
    [selection, cursor, subtitles],
  )

  const removeSubtitle = useCallback((id: number) => {
    setSubtitles((prev) => prev.filter((o) => o.id !== id))
    setSelectedSubtitleId((cur) => (cur === id ? null : cur))
  }, [])

  const updateSubtitle = useCallback((id: number, partial: Partial<Subtitle>) => {
    setSubtitles((prev) => prev.map((o) => (o.id === id ? { ...o, ...partial } : o)))
  }, [])

  const updateSubtitleStyle = useCallback((id: number, partial: Partial<SubtitleStyle>) => {
    setSubtitles((prev) => prev.map((o) => (o.id === id ? { ...o, style: { ...o.style, ...partial } } : o)))
  }, [])

  /** 클립/자막 선택은 상호 배타적이다. */
  const selectClip = useCallback((id: number | null) => {
    setSelectedClipId(id)
    if (id !== null) setSelectedSubtitleId(null)
  }, [])

  const selectSubtitle = useCallback((id: number | null) => {
    setSelectedSubtitleId(id)
    if (id !== null) setSelectedClipId(null)
  }, [])

  /** 가사 모드 완료: 찍힌 줄들을 자막으로 일괄 생성 */
  const completeLyrics = useCallback(
    (lines: { text: string; start: number; end: number }[]) => {
      const lastStyle = subtitles[subtitles.length - 1]?.style
      setSubtitles((prev) => [...prev, ...lines.map((l) => makeSubtitle(l.text, l.start, l.end, lastStyle))])
      setLyricsMode(false)
    },
    [subtitles],
  )

  /** 편집 연산을 적용하고 undo 히스토리에 기록한다. */
  const applyEdit = useCallback(
    (fn: (clips: Clip[]) => Clip[], opts?: { clearSelection?: boolean }) => {
      if (!clips) return
      stopPlayback()
      const next = fn(clips)
      historyRef.current.push(clips)
      if (historyRef.current.length > MAX_HISTORY) historyRef.current.shift()
      futureRef.current = []
      setHistorySize(historyRef.current.length)
      setFutureSize(0)
      setClips(next)
      if (opts?.clearSelection !== false) setSelection(null)
      setCursor((c) => Math.min(c, totalDuration(next)))
    },
    [clips, stopPlayback],
  )

  // 색보정 등 라이브 드래그: 히스토리 없이 갱신하고, 드래그를 놓을 때(commit) 시작 시점 스냅샷을 기록한다.
  const propsBaseRef = useRef<Clip[] | null>(null)
  const changeClipProps = useCallback(
    (id: number, partial: Partial<ClipProps>, commit: boolean) => {
      setClips((cur) => {
        if (!cur) return cur
        if (!propsBaseRef.current) propsBaseRef.current = cur
        return cur.map((c) => (c.id === id ? { ...c, props: { ...clipProps(c), ...partial } } : c))
      })
      if (commit) {
        const base = propsBaseRef.current
        propsBaseRef.current = null
        if (base) {
          historyRef.current.push(base)
          if (historyRef.current.length > MAX_HISTORY) historyRef.current.shift()
          futureRef.current = []
          setHistorySize(historyRef.current.length)
          setFutureSize(0)
        }
      }
    },
    [],
  )

  /** 클립 배속 변경: 오디오는 즉시 피치 보정 스트레치, 뒤쪽 클립은 길이 변화만큼 리플 이동. */
  const setClipSpeed = useCallback(
    (id: number, newSpeed: number) => {
      applyEdit(
        (cl) => {
          const target = cl.find((c) => c.id === id)
          if (!target) return cl
          const oldSpeed = clipProps(target).speed
          if (Math.abs(newSpeed - oldSpeed) < 1e-3) return cl
          const buffer = timeStretch(target.buffer, newSpeed / oldSpeed)
          const delta = buffer.duration - target.buffer.duration
          const oldEnd = clipEnd(target)
          return cl.map((c) => {
            if (c.id === id) return { ...c, buffer, props: { ...clipProps(c), speed: newSpeed } }
            if (c.start >= oldEnd - 1e-6) return { ...c, start: Math.max(0, c.start + delta) }
            return c
          })
        },
        { clearSelection: false },
      )
    },
    [applyEdit],
  )

  const undo = useCallback(() => {
    if (!clips || historyRef.current.length === 0) return
    stopPlayback()
    const prev = historyRef.current.pop()!
    futureRef.current.push(clips)
    setHistorySize(historyRef.current.length)
    setFutureSize(futureRef.current.length)
    setClips(prev)
    setSelection(null)
    setCursor((c) => Math.min(c, totalDuration(prev)))
  }, [clips, stopPlayback])

  const redo = useCallback(() => {
    if (!clips || futureRef.current.length === 0) return
    stopPlayback()
    const next = futureRef.current.pop()!
    historyRef.current.push(clips)
    setHistorySize(historyRef.current.length)
    setFutureSize(futureRef.current.length)
    setClips(next)
    setSelection(null)
    setCursor((c) => Math.min(c, totalDuration(next)))
  }, [clips, stopPlayback])

  const playPause = useCallback(() => {
    if (!clips) return
    if (player.isPlaying) {
      const pos = player.position()
      if (pos !== null) setCursor(pos)
      stopPlayback()
    } else {
      const from = selection ? selection.start : cursor >= duration - 0.01 ? 0 : cursor
      const until = selection ? selection.end : undefined
      player.play(withBgm(clips), from, until, loop)
      setPlaying(true)
    }
  }, [clips, player, selection, cursor, duration, loop, stopPlayback, withBgm])

  const stopToStart = useCallback(() => {
    stopPlayback()
    setCursor(selection ? selection.start : 0)
  }, [stopPlayback, selection])

  const doExport = useCallback(
    async (format: 'wav' | 'mp3', kbps?: number) => {
      if (!clips || clips.length === 0) {
        setError('내보낼 오디오가 없습니다.')
        return
      }
      setExporting(true)
      setError('')
      try {
        // UI가 "인코딩 중" 상태를 그릴 시간을 준다 (인코딩은 메인 스레드에서 동기 실행)
        await new Promise((r) => setTimeout(r, 30))
        const merged = flatten(withBgm(clips))
        const blob = format === 'wav' ? encodeWav(merged) : encodeMp3(merged, kbps)
        const base = projectName || 'audio'
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `${base}-edited.${format}`
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        toast('내보내기 완료! 파일이 다운로드됐어요.')
      } catch {
        setError('내보내기에 실패했습니다.')
      } finally {
        setExporting(false)
      }
    },
    [clips, projectName, withBgm, toast],
  )

  const doExportVideo = useCallback(async () => {
    if (!clips || clips.length === 0) {
      setError('내보낼 내용이 없습니다.')
      return
    }
    setExporting(true)
    setError('')
    try {
      await new Promise((r) => setTimeout(r, 30))
      // 오디오 프로젝트: 배경(색/이미지) + 자막으로 가사 영상을 만든다
      if (videoFiles.length === 0) {
        const merged = flatten(withBgm(clips))
        const spec = projectSpec ?? { width: 1920, height: 1080 }
        const blob = await renderBackgroundVideo(merged, spec, background, subtitles)
        const base = projectName || 'video'
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `${base}.mp4`
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        toast('내보내기 완료! 파일이 다운로드됐어요.')
        return
      }
      // BGM이 영상보다 길어도 영상 트랙 길이(원본 클립 기준)에 맞춰 오디오를 자른다.
      const videoDuration = totalDuration(clips)
      const merged = trim(flatten(withBgm(clips)), 0, videoDuration)
      // 스마트 패스스루: 영상을 자르거나 재배치하지 않았고 클립별 속성/자막/크로스페이드도 없고
      // 프로젝트 규격이 원본과 같으면 재인코딩 없이 원본 화질 그대로 mux, 그 외엔 규격 통합 재인코딩.
      const srcSpec = await getVideoSpec(videoFiles[0])
      const specMatches =
        !!projectSpec &&
        Math.abs(srcSpec.width - projectSpec.width) <= 1 &&
        Math.abs(srcSpec.height - projectSpec.height) <= 1
      const blob =
        isUntouchedVideo(clips) &&
        clips.every((c) => isDefaultClipProps(c.props)) &&
        subtitles.length === 0 &&
        !crossfade &&
        specMatches
          ? await muxAudioIntoVideo(videoFiles[0], merged)
          : await reencodeVideoWithClips(videoFiles, clips, merged, projectSpec!, subtitles, crossfade)
      const base = projectName || 'video'
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `${base}-edited.mp4`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
      toast('내보내기 완료! 파일이 다운로드됐어요.')
    } catch (e) {
      setError(e instanceof Error ? e.message : '동영상 내보내기에 실패했습니다.')
    } finally {
      setExporting(false)
    }
  }, [clips, videoFiles, projectName, withBgm, projectSpec, subtitles, background, crossfade, toast])

  const cutSelection = useCallback(() => {
    if (selection) applyEdit((cl) => cutRange(cl, selection.start, selection.end))
  }, [selection, applyEdit])

  const deleteSelection = useCallback(() => {
    if (selection) applyEdit((cl) => rippleDelete(cl, selection.start, selection.end))
  }, [selection, applyEdit])

  const splitAtCursor = useCallback(() => {
    if (clips && canSplitAt(clips, cursor)) {
      applyEdit((cl) => splitAt(cl, cursor), { clearSelection: false })
    }
  }, [clips, cursor, applyEdit])

  const copySelection = useCallback(() => {
    if (clips && selection) setClipboard(copyRange(clips, selection.start, selection.end))
  }, [clips, selection])

  const pasteClipboard = useCallback(() => {
    if (clipboard.length === 0) return
    const span = totalDuration(clipboard)
    const at = cursor
    applyEdit((cl) => insertClips(cl, clipboard, at), { clearSelection: false })
    setCursor(at + span)
  }, [clipboard, cursor, applyEdit])

  // 비디오와 연결된 클립마다 썸네일을 하나씩 추출해 파형 위 클립 그립 바에 표시한다.
  useEffect(() => {
    if (!clips) return
    const targets = clips.filter((c) => c.videoRange && !thumbnails.has(c.id))
    if (targets.length === 0) return
    let cancelled = false
    void (async () => {
      for (const clip of targets) {
        const range = clip.videoRange!
        const file = videoFiles[range.fileIndex]
        if (!file) continue
        const at = (range.start + range.end) / 2
        const bitmap = await extractThumbnail(file, at).catch(() => null)
        if (cancelled || !bitmap) continue
        setThumbnails((prev) => new Map(prev).set(clip.id, bitmap))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [clips, videoFiles, thumbnails])

  // 프로젝트 초기화: 파일로 시작하거나 저장분을 복원한다 (StrictMode 이중 실행 가드)
  const initializedRef = useRef(false)
  useEffect(() => {
    if (initializedRef.current) return
    initializedRef.current = true
    if (initialFile) {
      onInitialFileConsumed?.()
      void openFile(initialFile)
      return
    }
    void (async () => {
      try {
        const snap = await loadProject(projectId)
        setProjectName(snap.name)
        setProjectSpec(snap.spec)
        setCrossfade(snap.crossfade)
        setSubtitles(snap.subtitles)
        setBackground(snap.background)
        setBgm(snap.bgm)
        setVideoFiles(snap.videoFiles)
        setClips(snap.clips.length > 0 ? snap.clips : null)
        setLoadCount((n) => n + 1)
      } catch {
        setError('프로젝트를 불러오지 못했어요. 저장 데이터가 손상됐을 수 있어요.')
      } finally {
        setLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** 홈 카드용 썸네일 — 첫 비디오 클립의 대표 프레임 */
  const makeThumbBlob = useCallback(async (): Promise<Blob | null> => {
    const bitmap: ImageBitmap | undefined = thumbnails.values().next().value
    if (!bitmap) return null
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    return canvas.convertToBlob({ type: 'image/png' })
  }, [thumbnails])

  // 자동 저장: 편집이 멈추고 1.2초 뒤 OPFS에 기록
  const saveTimerRef = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (loading || !initializedRef.current) return
    setSaveState('saving')
    window.clearTimeout(saveTimerRef.current)
    saveTimerRef.current = window.setTimeout(() => {
      void (async () => {
        try {
          const snapshot: ProjectSnapshot = {
            name: projectName,
            spec: projectSpec,
            crossfade,
            subtitles,
            background,
            bgm,
            clips: clips ?? [],
            videoFiles,
          }
          await saveProject(projectId, snapshot, await makeThumbBlob())
          setSaveState('saved')
        } catch (e) {
          setSaveState('idle')
          setError(e instanceof Error ? e.message : '저장에 실패했어요.')
        }
      })()
    }, 1200)
    return () => window.clearTimeout(saveTimerRef.current)
  }, [clips, subtitles, background, bgm, crossfade, projectSpec, projectName, videoFiles, loading, projectId, makeThumbBlob])

  // 키보드 단축키
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range') return
      if (e.code === 'Space') {
        e.preventDefault()
        playPause()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        splitAtCursor()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c' && selection) {
        e.preventDefault()
        copySelection()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v' && clipboard.length > 0) {
        e.preventDefault()
        pasteClipboard()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
        e.preventDefault()
        cutSelection()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedSubtitleId !== null) {
        e.preventDefault()
        removeSubtitle(selectedSubtitleId)
      } else if (e.key === 'Escape') {
        setSelectedClipId(null)
        setSelectedSubtitleId(null)
        setSelection(null)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [playPause, undo, redo, selection, clipboard, cutSelection, splitAtCursor, copySelection, pasteClipboard, selectedSubtitleId, removeSubtitle])

  const selectedClip = clips?.find((c) => c.id === selectedClipId) ?? null
  const selectedSubtitle = subtitles.find((o) => o.id === selectedSubtitleId) ?? null
  const activeClip = clips?.find((c) => cursor >= c.start && cursor < clipEnd(c)) ?? null
  const canExportMp4 = videoFiles.length > 0 || subtitles.length > 0 || background !== null

  return (
    <div className="app">
      <div className="app-header">
        <Button variant="ghost" onClick={onBack} title="홈으로">
          ←
        </Button>
        {editingName ? (
          <input
            className="project-name-input"
            autoFocus
            defaultValue={projectName}
            onBlur={(e) => {
              const v = e.target.value.trim()
              if (v) setProjectName(v)
              setEditingName(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') setEditingName(false)
            }}
          />
        ) : (
          <button className="project-name" onClick={() => setEditingName(true)} title="클릭해서 이름 변경">
            {projectName || '이름 없는 프로젝트'}
          </button>
        )}
        <span className={`save-status`}>
          {saveState === 'saving' ? '저장 중…' : saveState === 'saved' ? '저장됨' : ''}
        </span>
        <div className="header-right">
          {clips && (
            <div className="header-actions">
              {canExportMp4 && (
                <Button variant="primary" disabled={exporting} onClick={doExportVideo} title="편집 결과를 mp4로 저장">
                  {exporting ? '내보내는 중…' : 'MP4 저장'}
                </Button>
              )}
              <Button variant="primary" disabled={exporting} onClick={() => doExport('wav')}>
                WAV
              </Button>
              <Select value={kbps} onChange={(e) => setKbps(Number(e.target.value))} title="MP3 비트레이트">
                <option value={128}>128k</option>
                <option value={192}>192k</option>
                <option value={320}>320k</option>
              </Select>
              <Button variant="primary" disabled={exporting} onClick={() => doExport('mp3', kbps)}>
                MP3
              </Button>
            </div>
          )}
          <ThemeToggle />
        </div>
      </div>
      {loading ? (
        <div className="editor-loading">불러오는 중…</div>
      ) : clips ? (
        <>
          {error && <div className="error-bar">{error}</div>}
          <div className="editor-main">
            <div className="editor-stage">
              <VideoPreview
                file={videoFiles[0] ?? null}
                cursor={cursor}
                playing={playing}
                spec={projectSpec}
                activeClip={activeClip}
                background={background}
                subtitles={subtitles}
                selectedSubtitleId={selectedSubtitleId}
                onSelectSubtitle={selectSubtitle}
                onSubtitleOffset={(id, offsetX, offsetY) => updateSubtitleStyle(id, { offsetX, offsetY })}
              />
            </div>
            {lyricsMode ? (
              <LyricsPanel
                cursor={cursor}
                playing={playing}
                duration={duration}
                onPlayFromStart={() => {
                  stopPlayback()
                  setCursor(0)
                  if (clips) {
                    player.play(withBgm(clips), 0, undefined, false)
                    setPlaying(true)
                  }
                }}
                onStop={stopPlayback}
                onComplete={completeLyrics}
                onCancel={() => setLyricsMode(false)}
              />
            ) : (
              <Inspector
                clip={selectedClip}
                subtitle={selectedSubtitle}
                spec={projectSpec}
                hasVideo={videoFiles.length > 0}
                onClipPropsChange={changeClipProps}
                onClipSpeedChange={setClipSpeed}
                subtitles={subtitles}
                onAddSubtitle={addSubtitle}
                onUpdateSubtitle={updateSubtitle}
                onUpdateSubtitleStyle={updateSubtitleStyle}
                onRemoveSubtitle={removeSubtitle}
                onSelectSubtitle={selectSubtitle}
                onStartLyrics={() => setLyricsMode(true)}
                background={background}
                onBackgroundChange={setBackground}
                bgmFileName={bgm?.fileName ?? null}
                onLoadBgm={loadBgm}
                onBgmGain={applyBgmGain}
                onRemoveBgm={removeBgm}
                crossfade={crossfade}
                onCrossfadeChange={setCrossfade}
              />
            )}
          </div>
          <TimelineBar
            fileName={projectName}
            hasSelection={!!selection}
            canUndo={historySize > 0}
            canRedo={futureSize > 0}
            canSplit={canSplitAt(clips, cursor)}
            canPaste={clipboard.length > 0}
            onFile={openFile}
            onAddFile={addFile}
            onCut={cutSelection}
            onDelete={deleteSelection}
            onSplit={splitAtCursor}
            onCopy={copySelection}
            onPaste={pasteClipboard}
            onReverse={() =>
              selection && applyEdit((cl) => mapReverse(cl, selection.start, selection.end), { clearSelection: false })
            }
            onNormalize={() => applyEdit((cl) => normalize(cl), { clearSelection: false })}
            onGain={(gain) =>
              applyEdit(
                (cl) => mapGain(cl, selection?.start ?? 0, selection?.end ?? totalDuration(cl), gain),
                { clearSelection: false },
              )
            }
            onFadeIn={() =>
              selection &&
              applyEdit((cl) => mapFade(cl, selection.start, selection.end, true), { clearSelection: false })
            }
            onFadeOut={() =>
              selection &&
              applyEdit((cl) => mapFade(cl, selection.start, selection.end, false), { clearSelection: false })
            }
            onUndo={undo}
            onRedo={redo}
          />
          <Waveform
            clips={clips}
            selection={selection}
            cursor={cursor}
            resetKey={loadCount}
            thumbnails={thumbnails}
            selectedClipId={selectedClipId}
            subtitles={subtitles}
            selectedSubtitleId={selectedSubtitleId}
            onSelect={(sel) => {
              stopPlayback()
              setSelection(sel)
              if (sel) setCursor(sel.start)
            }}
            onSeek={(t) => {
              stopPlayback()
              setCursor(t)
            }}
            onMoveClip={(id, newStart) =>
              applyEdit((cl) => moveClip(cl, id, newStart), { clearSelection: false })
            }
            onSelectClip={selectClip}
            onSelectSubtitle={selectSubtitle}
            onChangeSubtitleTime={(id, start, end) => updateSubtitle(id, { start, end })}
          />
          <TransportBar
            playing={playing}
            loop={loop}
            cursor={cursor}
            duration={duration}
            selection={selection}
            onPlayPause={playPause}
            onStop={stopToStart}
            onToggleLoop={() => setLoop((v) => !v)}
          />
        </>
      ) : (
        <>
          <header className="landing-header">
            <h1>빈 프로젝트</h1>
            <p>영상이나 음악 파일을 열면 편집이 시작돼요. 파일은 내 컴퓨터 밖으로 나가지 않아요.</p>
          </header>
          {error && <div className="error-bar">{error}</div>}
          <DropZone onFile={openFile} />
        </>
      )}
    </div>
  )
}
