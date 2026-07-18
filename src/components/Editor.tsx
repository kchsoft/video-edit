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
  moveClips,
  normalize,
  removeClips,
  rippleDelete,
  splitAt,
  totalDuration,
  type Clip,
  type ClipProps,
  type Transition,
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
  getVideoDuration,
  hasVideoTrack,
  isUntouchedVideo,
  muxAudioIntoVideo,
  reencodeVideoWithClips,
  renderBackgroundVideo,
  type ExportControl,
  type ProjectSpec,
} from '../video/remux'
import { extractThumbnail } from '../video/thumbnails'
import { makeSubtitle, type Subtitle, type SubtitleStyle } from '../video/subtitle'
import { LyricsPanel } from './LyricsPanel'
import { ExportDialog, type VideoAspect } from './ExportDialog'
import { makeImageOverlay, type ImageOverlay } from '../video/imageOverlay'
import { timeStretch } from '../audio/timestretch'
import { fitBufferToDuration } from '../audio/mix'
import { closeResources, retainResources } from '../video/resourceMap'
import { looksLikeVideoFile, mediaAdditionError } from '../video/mediaPolicy'
import { Button, ThemeToggle, useToast } from '../ui'
import { loadProject, saveProject, type ProjectBackground, type ProjectSnapshot } from '../store/projectStore'
import { CoachMarks, COACH_STEPS, isTourDone, markTourDone } from './CoachMarks'
import { ShortcutsDialog } from './ShortcutsDialog'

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
  const [selectedClipIds, setSelectedClipIds] = useState<number[]>([])
  const [subtitles, setSubtitles] = useState<Subtitle[]>([])
  const [selectedSubtitleId, setSelectedSubtitleId] = useState<number | null>(null)
  const [background, setBackground] = useState<ProjectBackground | null>(null)
  const [images, setImages] = useState<ImageOverlay[]>([])
  const [lyricsMode, setLyricsMode] = useState(false)
  const [exportOpen, setExportOpen] = useState(false)
  const [exportProgress, setExportProgress] = useState(0)
  const exportSignalRef = useRef<{ cancelled: boolean } | null>(null)
  const [bgm, setBgm] = useState<{ buffer: AudioBuffer; fileName: string } | null>(null)
  const [loadCount, setLoadCount] = useState(0)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [cursor, setCursor] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [loop, setLoop] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')
  const [clipboard, setClipboard] = useState<Clip[]>([])
  const [snap, setSnap] = useState(true)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [tourOpen, setTourOpen] = useState(false)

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
    (cl: Clip[]) => {
      if (!bgm) return cl
      const buffer = fitBufferToDuration(bgm.buffer, totalDuration(cl))
      // 임시 재생/렌더 목록이므로 영구 클립 id 카운터를 소비하지 않는다.
      return [...cl, { id: 0, buffer, start: 0 }]
    },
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
        if (!isVideo && looksLikeVideoFile(file.name, file.type)) throw new Error('지원되지 않는 비디오 코덱')
        setClips([makeClip(decoded, 0, isVideo ? { start: 0, end: decoded.duration, fileIndex: 0 } : undefined)])
        setThumbnails((prev) => {
          closeResources(prev)
          return new Map()
        })
        setVideoFiles(isVideo ? [file] : [])
        // 프로젝트 규격은 첫 영상 기준 (짝수 해상도로 보정 — AVC 인코딩 제약)
        if (isVideo) {
          const spec = await getVideoSpec(file)
          setProjectSpec({ width: spec.width - (spec.width % 2), height: spec.height - (spec.height % 2) })
        } else {
          setProjectSpec(null)
        }
        setSelectedClipIds([])
        setSelectedSubtitleId(null)
        setBgm(null)
        setSubtitles([])
        setBackground(null)
        setImages([])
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

  /** 현재 작업을 유지한 채 같은 미디어 종류의 파일을 타임라인 끝에 추가한다. */
  const addFile = useCallback(
    async (file: File) => {
      if (!clips) return openFile(file)
      stopPlayback()
      setError('')
      try {
        const isVideo = await hasVideoTrack(file)
        if (!isVideo && looksLikeVideoFile(file.name, file.type)) {
          setError(`"${file.name}"의 비디오 코덱을 이 브라우저에서 디코딩할 수 없습니다.`)
          return
        }
        const policyError = mediaAdditionError(videoFiles.length > 0, isVideo)
        if (policyError) {
          setError(policyError)
          return
        }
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
      setSelectedClipIds([])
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

  /** 클립/자막 선택은 상호 배타적이다. additive=true면 Shift 클릭으로 집합에 토글. */
  const selectClip = useCallback((id: number | null, additive?: boolean) => {
    setSelectedClipIds((cur) => {
      if (id === null) return []
      if (additive) return cur.includes(id) ? cur.filter((v) => v !== id) : [...cur, id]
      return [id]
    })
    if (id !== null) setSelectedSubtitleId(null)
  }, [])

  const selectSubtitle = useCallback((id: number | null) => {
    setSelectedSubtitleId(id)
    if (id !== null) setSelectedClipIds([])
  }, [])

  const addImage = useCallback((file: File) => {
    setImages((prev) => [...prev, makeImageOverlay(file)])
  }, [])

  const updateImage = useCallback((id: number, partial: Partial<ImageOverlay>) => {
    setImages((prev) => prev.map((img) => (img.id === id ? { ...img, ...partial } : img)))
  }, [])

  const removeImage = useCallback((id: number) => {
    setImages((prev) => prev.filter((img) => img.id !== id))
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

  /** 클립 경계 전환 설정 (undo 가능) */
  const setClipTransition = useCallback(
    (id: number, transition: Transition | null) => {
      applyEdit((cl) => cl.map((c) => (c.id === id ? { ...c, outTransition: transition ?? undefined } : c)), {
        clearSelection: false,
      })
    },
    [applyEdit],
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
        setExportOpen(false)
        toast('내보내기 완료! 파일이 다운로드됐어요.')
      } catch {
        setError('내보내기에 실패했습니다.')
      } finally {
        setExporting(false)
      }
    },
    [clips, projectName, withBgm, toast],
  )

  /** 짝수 해상도로 보정 (AVC 제약) */
  const evenSpec = (w: number, h: number): ProjectSpec => ({
    width: Math.round(w) - (Math.round(w) % 2),
    height: Math.round(h) - (Math.round(h) % 2),
  })

  const runExportVideo = useCallback(
    async (aspect: VideoAspect, targetHeight: number) => {
      if (!clips || clips.length === 0) {
        setError('내보낼 내용이 없습니다.')
        return
      }
      setExporting(true)
      setExportProgress(0)
      setError('')
      const signal = { cancelled: false }
      exportSignalRef.current = signal
      const control: ExportControl = { onProgress: setExportProgress, signal }
      try {
        await new Promise((r) => setTimeout(r, 30))

        // 규격 결정: 9:16 선택 시 프로젝트 규격 자체를 세로로 전환하고(프리뷰 반영),
        // 가로 클립은 흐린 배경 배치로 바꾼다.
        let base = projectSpec ?? { width: 1920, height: 1080 }
        let workingClips = clips
        if (aspect === '9:16' && base.width > base.height) {
          base = evenSpec((base.height * 9) / 16, base.height)
          setProjectSpec(base)
          workingClips = clips.map((c) =>
            c.videoRange && clipProps(c).fit === 'contain'
              ? { ...c, props: { ...clipProps(c), fit: 'blur' as const } }
              : c,
          )
          setClips(workingClips)
        }
        const scale = targetHeight > 0 ? targetHeight / base.height : 1
        const exportSpec = evenSpec(base.width * scale, base.height * scale)

        let blob: Blob
        if (videoFiles.length === 0) {
          // 오디오 프로젝트: 배경 + 자막 + 이미지로 가사 영상
          const merged = flatten(withBgm(workingClips))
          blob = await renderBackgroundVideo(merged, exportSpec, background, { subtitles, images }, control)
        } else {
          const [srcSpec, sourceDuration] = await Promise.all([
            getVideoSpec(videoFiles[0]),
            getVideoDuration(videoFiles[0]),
          ])
          const specMatches =
            Math.abs(srcSpec.width - exportSpec.width) <= 1 && Math.abs(srcSpec.height - exportSpec.height) <= 1
          const passthrough =
            isUntouchedVideo(workingClips, sourceDuration) &&
            workingClips.every((c) => isDefaultClipProps(c.props) && !c.outTransition) &&
            subtitles.length === 0 &&
            images.length === 0 &&
            specMatches
          if (passthrough) {
            const merged = trim(flatten(withBgm(workingClips)), 0, totalDuration(workingClips))
            blob = await muxAudioIntoVideo(videoFiles[0], merged, control)
          } else {
            blob = await reencodeVideoWithClips(
              videoFiles,
              workingClips,
              bgm?.buffer ?? null,
              exportSpec,
              { subtitles, images },
              control,
            )
          }
        }
        const base2 = projectName || 'video'
        const a = document.createElement('a')
        a.href = URL.createObjectURL(blob)
        a.download = `${base2}.mp4`
        a.click()
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
        setExportOpen(false)
        toast('내보내기 완료! 파일이 다운로드됐어요.')
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') {
          toast('내보내기를 취소했어요.')
        } else {
          setError(e instanceof Error ? e.message : '동영상 내보내기에 실패했습니다.')
          setExportOpen(false)
        }
      } finally {
        setExporting(false)
        exportSignalRef.current = null
      }
    },
    [clips, videoFiles, projectName, withBgm, projectSpec, subtitles, images, background, bgm, toast],
  )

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

  /** 선택된 클립들을 삭제한다 (자리는 빈 공간으로, undo 가능). */
  const deleteSelectedClips = useCallback(() => {
    if (selectedClipIds.length === 0) return
    applyEdit((cl) => removeClips(cl, selectedClipIds), { clearSelection: false })
    setSelectedClipIds([])
  }, [selectedClipIds, applyEdit])

  /** 멀티 선택 드래그: 선택된 클립들을 delta초만큼 함께 이동 */
  const moveSelectedClips = useCallback(
    (ids: number[], delta: number) => {
      applyEdit((cl) => moveClips(cl, ids, delta), { clearSelection: false })
    },
    [applyEdit],
  )

  /** 커서를 delta초만큼 이동 (←/→ 단축키) */
  const nudgeCursor = useCallback(
    (delta: number) => {
      stopPlayback()
      setCursor((c) => Math.min(duration, Math.max(0, c + delta)))
    },
    [stopPlayback, duration],
  )

  /** ⌘A: 타임라인 전체를 구간 선택 */
  const selectAll = useCallback(() => {
    if (duration > 0) {
      stopPlayback()
      setSelection({ start: 0, end: duration })
    }
  }, [duration, stopPlayback])

  // 분할/undo 등으로 사라진 클립 id가 선택 목록에 남지 않게 정리한다.
  useEffect(() => {
    if (!clips) return
    setSelectedClipIds((prev) => {
      const alive = new Set(clips.map((c) => c.id))
      const next = prev.filter((id) => alive.has(id))
      return next.length === prev.length ? prev : next
    })
  }, [clips])

  // 비디오와 연결된 클립마다 썸네일을 하나씩 추출해 파형 위 클립 그립 바에 표시한다.
  useEffect(() => {
    if (!clips) return
    const alive = new Set(clips.map((c) => c.id))
    setThumbnails((prev) => retainResources(prev, alive))
  }, [clips])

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
        if (!bitmap) continue
        if (cancelled) {
          bitmap.close()
          continue
        }
        setThumbnails((prev) => new Map(prev).set(clip.id, bitmap))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [clips, videoFiles, thumbnails])

  const thumbnailsRef = useRef(thumbnails)
  thumbnailsRef.current = thumbnails
  useEffect(() => () => closeResources(thumbnailsRef.current), [])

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
        setSubtitles(snap.subtitles)
        setBackground(snap.background)
        setImages(snap.images)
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
    const firstVideoClip = clips?.find((c) => c.videoRange && thumbnails.has(c.id))
    const bitmap = firstVideoClip ? thumbnails.get(firstVideoClip.id) : undefined
    if (!bitmap) return null
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    return canvas.convertToBlob({ type: 'image/png' })
  }, [clips, thumbnails])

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
            subtitles,
            images,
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
  }, [clips, subtitles, images, background, bgm, projectSpec, projectName, videoFiles, loading, projectId, makeThumbBlob])

  // 키보드 단축키 — 입력 요소·다이얼로그·투어가 열려 있으면 건드리지 않는다
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.isContentEditable || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return
      if (target.tagName === 'INPUT' && (target as HTMLInputElement).type !== 'range') return
      if (exportOpen || exporting || shortcutsOpen || tourOpen) return
      const mod = e.metaKey || e.ctrlKey
      // 가사 타이밍 찍기 중엔 편집 단축키를 막는다 (Backspace는 가사 패널의 '한 줄 되돌리기')
      if (lyricsMode && (mod || e.key === 'Delete' || e.key === 'Backspace')) return
      if (e.code === 'Space') {
        e.preventDefault()
        playPause()
      } else if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      } else if (mod && e.key.toLowerCase() === 'e') {
        e.preventDefault()
        splitAtCursor()
      } else if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault()
        selectAll()
      } else if (mod && e.key.toLowerCase() === 'c' && selection) {
        e.preventDefault()
        copySelection()
      } else if (mod && e.key.toLowerCase() === 'x' && selection) {
        e.preventDefault()
        copySelection()
        cutSelection()
      } else if (mod && e.key.toLowerCase() === 'v' && clipboard.length > 0) {
        e.preventDefault()
        pasteClipboard()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
        e.preventDefault()
        cutSelection()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedSubtitleId !== null) {
        e.preventDefault()
        removeSubtitle(selectedSubtitleId)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedClipIds.length > 0) {
        e.preventDefault()
        deleteSelectedClips()
      } else if (e.key === 'ArrowLeft' && !mod) {
        e.preventDefault()
        nudgeCursor(e.shiftKey ? -5 : -1)
      } else if (e.key === 'ArrowRight' && !mod) {
        e.preventDefault()
        nudgeCursor(e.shiftKey ? 5 : 1)
      } else if (e.key === 'Home') {
        e.preventDefault()
        stopPlayback()
        setCursor(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        stopPlayback()
        setCursor(duration)
      } else if (e.key.toLowerCase() === 's' && !mod) {
        setSnap((v) => !v)
      } else if (e.key.toLowerCase() === 'l' && !mod) {
        setLoop((v) => !v)
      } else if (e.key === '?') {
        setShortcutsOpen(true)
      } else if (e.key === 'Escape') {
        setSelectedClipIds([])
        setSelectedSubtitleId(null)
        setSelection(null)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [playPause, undo, redo, selection, clipboard, cutSelection, splitAtCursor, copySelection, pasteClipboard, selectedSubtitleId, removeSubtitle, selectedClipIds, deleteSelectedClips, nudgeCursor, selectAll, duration, stopPlayback, exportOpen, exporting, shortcutsOpen, tourOpen, lyricsMode])

  // 코치마크 투어: 클립이 처음 로드됐을 때 1회만 (완료/스킵 후 재표시 안 함)
  const tourShownRef = useRef(false)
  useEffect(() => {
    if (loading || !clips || tourShownRef.current || isTourDone()) return
    tourShownRef.current = true
    const t = window.setTimeout(() => setTourOpen(true), 400)
    return () => window.clearTimeout(t)
  }, [loading, clips])

  const selectedClip =
    selectedClipIds.length === 1 ? (clips?.find((c) => c.id === selectedClipIds[0]) ?? null) : null
  const selectedSubtitle = subtitles.find((o) => o.id === selectedSubtitleId) ?? null
  const activeClip = clips?.find((c) => cursor >= c.start && cursor < clipEnd(c)) ?? null
  const previewFile = activeClip?.videoRange ? (videoFiles[activeClip.videoRange.fileIndex] ?? null) : null
  const canExportMp4 = videoFiles.length > 0 || subtitles.length > 0 || background !== null || images.length > 0
  const clipHasAdjacentNext = selectedClip
    ? (clips ?? []).some((c) => Math.abs(c.start - clipEnd(selectedClip)) < 1e-3)
    : false

  return (
    <div className="app">
      <div className="narrow-notice">화면이 좁아요 — 1280px 이상 창에서 편하게 쓸 수 있어요.</div>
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
              <Button variant="primary" disabled={exporting} onClick={() => setExportOpen(true)}>
                {exporting ? '내보내는 중…' : '내보내기'}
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
                file={previewFile}
                cursor={cursor}
                playing={playing}
                spec={projectSpec}
                activeClip={activeClip}
                background={background}
                subtitles={subtitles}
                selectedSubtitleId={selectedSubtitleId}
                onSelectSubtitle={selectSubtitle}
                onSubtitleOffset={(id, offsetX, offsetY) => updateSubtitleStyle(id, { offsetX, offsetY })}
                images={images}
                onImageMove={(id, x, y) => updateImage(id, { x, y })}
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
                multiClipCount={selectedClipIds.length}
                onDeleteSelectedClips={deleteSelectedClips}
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
                images={images}
                onAddImage={addImage}
                onUpdateImage={updateImage}
                onRemoveImage={removeImage}
                clipHasAdjacentNext={clipHasAdjacentNext}
                onTransitionChange={setClipTransition}
                bgmFileName={bgm?.fileName ?? null}
                onLoadBgm={loadBgm}
                onBgmGain={applyBgmGain}
                onRemoveBgm={removeBgm}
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
            snap={snap}
            onToggleSnap={() => setSnap((v) => !v)}
            onShowShortcuts={() => setShortcutsOpen(true)}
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
            selectedClipIds={selectedClipIds}
            snapEnabled={snap}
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
            onMoveClips={moveSelectedClips}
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
          <ExportDialog
            open={exportOpen || exporting}
            onClose={() => setExportOpen(false)}
            canMp4={canExportMp4}
            spec={projectSpec}
            exporting={exporting}
            progress={exportProgress}
            onExportVideo={(aspect, height) => void runExportVideo(aspect, height)}
            onExportAudio={(format, kbps) => void doExport(format, kbps)}
            onCancelExport={() => {
              if (exportSignalRef.current) exportSignalRef.current.cancelled = true
            }}
          />
          <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
          {tourOpen && (
            <CoachMarks
              steps={COACH_STEPS}
              onFinish={() => {
                markTourDone()
                setTourOpen(false)
              }}
            />
          )}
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
