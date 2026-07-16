import { useCallback, useEffect, useRef, useState } from 'react'
import { applyGain, trim } from './audio/edit'
import { decodeFile } from './audio/decode'
import {
  canSplitAt,
  copyRange,
  cutRange,
  flatten,
  insertClips,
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
} from './audio/timeline'
import { encodeWav } from './audio/encodeWav'
import { encodeMp3 } from './audio/encodeMp3'
import { Player } from './audio/player'
import { DropZone } from './components/DropZone'
import { Toolbar } from './components/Toolbar'
import { TransportBar } from './components/TransportBar'
import { VideoPreview } from './components/VideoPreview'
import { Waveform, type Selection } from './components/Waveform'
import { hasSameSpec, hasVideoTrack, isUntouchedVideo, muxAudioIntoVideo, reencodeVideoWithClips } from './video/remux'
import { extractThumbnail } from './video/thumbnails'
import { DEFAULT_TRANSFORM, isDefaultTransform, type VideoTransform } from './video/transform'
import { makeOverlay, overlayAt, type TextOverlay } from './video/overlay'
import { DEFAULT_COLOR, isDefaultColor, type ColorAdjust } from './video/color'
import { timeStretch } from './audio/timestretch'
import { LoudnessMatch } from './components/LoudnessMatch'
import { ThemeToggle, useToast } from './ui'

const MAX_HISTORY = 30

export default function App() {
  const toast = useToast()
  const [mode, setMode] = useState<'editor' | 'loudness'>('editor')
  const [clips, setClips] = useState<Clip[] | null>(null)
  const [fileName, setFileName] = useState('')
  const [videoFiles, setVideoFiles] = useState<File[]>([])
  const [thumbnails, setThumbnails] = useState<Map<number, ImageBitmap>>(new Map())
  const [transform, setTransform] = useState<VideoTransform>(DEFAULT_TRANSFORM)
  const [overlays, setOverlays] = useState<TextOverlay[]>([])
  const [color, setColor] = useState<ColorAdjust>(DEFAULT_COLOR)
  const [crossfade, setCrossfade] = useState(false)
  const [speed, setSpeed] = useState(1)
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
        setBgm(null)
        setTransform(DEFAULT_TRANSFORM)
        setOverlays([])
        setColor(DEFAULT_COLOR)
        setCrossfade(false)
        setSpeed(1)
        setFileName(file.name)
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
        if (videoFiles.length > 0 && isVideo) {
          const sameSpec = await hasSameSpec(videoFiles[0], file)
          if (!sameSpec) {
            setError('추가하려는 영상의 해상도/코덱이 기존 영상과 달라 이어붙일 수 없습니다.')
            return
          }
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

  /** 현재 선택 구간(없으면 커서에서 2초)에 텍스트 오버레이를 추가한다. */
  const addOverlay = useCallback(
    (text: string) => {
      if (!text.trim()) return
      const start = selection ? selection.start : cursor
      const end = selection ? selection.end : cursor + 2
      setOverlays((prev) => [...prev, makeOverlay(text.trim(), start, end)])
    },
    [selection, cursor],
  )

  const removeOverlay = useCallback((id: number) => {
    setOverlays((prev) => prev.filter((o) => o.id !== id))
  }, [])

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
        const merged0 = flatten(withBgm(clips))
        const merged = speed === 1 ? merged0 : timeStretch(merged0, speed)
        const blob = format === 'wav' ? encodeWav(merged) : encodeMp3(merged, kbps)
        const base = fileName.replace(/\.[^.]+$/, '') || 'audio'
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
    [clips, fileName, withBgm, speed, toast],
  )

  const doExportVideo = useCallback(async () => {
    if (!clips || clips.length === 0 || videoFiles.length === 0) {
      setError('내보낼 동영상이 없습니다.')
      return
    }
    setExporting(true)
    setError('')
    try {
      await new Promise((r) => setTimeout(r, 30))
      // BGM이 영상보다 길어도 영상 트랙 길이(원본 클립 기준)에 맞춰 오디오를 자른다.
      const videoDuration = totalDuration(clips)
      const merged = trim(flatten(withBgm(clips)), 0, videoDuration)
      // 영상을 자르거나 재배치하지 않았고 회전/크롭/자막/색보정/크로스페이드/배속도 없다면 재인코딩 없이 원본 화질 그대로 mux, 그 외엔 재인코딩.
      const blob =
        isUntouchedVideo(clips) &&
        isDefaultTransform(transform) &&
        overlays.length === 0 &&
        isDefaultColor(color) &&
        !crossfade &&
        speed === 1
          ? await muxAudioIntoVideo(videoFiles[0], merged)
          : await reencodeVideoWithClips(videoFiles, clips, merged, transform, overlays, color, crossfade, speed)
      const base = fileName.replace(/\.[^.]+$/, '') || 'video'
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
  }, [clips, videoFiles, fileName, withBgm, transform, overlays, color, crossfade, speed, toast])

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
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [playPause, undo, redo, selection, clipboard, cutSelection, splitAtCursor, copySelection, pasteClipboard])

  return (
    <div className="app">
      <div className="app-header">
        <div className="mode-tabs">
          <button
            className={`mode-tab${mode === 'editor' ? ' mode-tab-active' : ''}`}
            onClick={() => setMode('editor')}
          >
            편집기
          </button>
          <button
            className={`mode-tab${mode === 'loudness' ? ' mode-tab-active' : ''}`}
            onClick={() => setMode('loudness')}
          >
            볼륨 맞추기
          </button>
        </div>
        <ThemeToggle />
      </div>
      {mode === 'loudness' ? (
        <LoudnessMatch />
      ) : clips ? (
        <>
          <Toolbar
            fileName={fileName}
            hasSelection={!!selection}
            canUndo={historySize > 0}
            canRedo={futureSize > 0}
            canSplit={canSplitAt(clips, cursor)}
            canPaste={clipboard.length > 0}
            exporting={exporting}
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
            onExport={doExport}
            hasVideo={videoFiles.length > 0}
            onExportVideo={doExportVideo}
            bgmFileName={bgm?.fileName ?? null}
            onLoadBgm={loadBgm}
            onBgmGain={applyBgmGain}
            onRemoveBgm={removeBgm}
            transform={transform}
            onRotate={() =>
              setTransform((t) => ({ ...t, rotation: ((t.rotation + 90) % 360) as VideoTransform['rotation'] }))
            }
            onCropChange={(crop) => setTransform((t) => ({ ...t, crop }))}
            overlays={overlays}
            onAddOverlay={addOverlay}
            onRemoveOverlay={removeOverlay}
            color={color}
            onColorChange={setColor}
            crossfade={crossfade}
            onCrossfadeChange={setCrossfade}
            speed={speed}
            onSpeedChange={setSpeed}
          />
          {error && <div className="error-bar">{error}</div>}
          {videoFiles[0] && (
            <VideoPreview
              file={videoFiles[0]}
              cursor={cursor}
              playing={playing}
              transform={transform}
              overlayText={overlayAt(overlays, cursor)?.text}
              color={color}
            />
          )}
          <Waveform
            clips={clips}
            selection={selection}
            cursor={cursor}
            resetKey={loadCount}
            thumbnails={thumbnails}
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
            <h1>Music Edit</h1>
            <p>브라우저에서 바로 쓰는 간단한 음원 편집기 — 동영상에서 오디오만 뽑아낼 수도 있습니다. 파일은 어디에도 업로드되지 않습니다.</p>
          </header>
          {error && <div className="error-bar">{error}</div>}
          <DropZone onFile={openFile} />
        </>
      )}
    </div>
  )
}
