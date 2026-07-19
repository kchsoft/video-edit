import { useCallback, useEffect, useRef, useState } from 'react'
import { clipEnd, totalDuration, type Clip } from '../audio/timeline'
import type { Subtitle } from '../video/subtitle'

export interface Selection {
  start: number
  end: number
}

interface Props {
  clips: Clip[]
  selection: Selection | null
  cursor: number
  /** 값이 바뀌면 줌/스크롤을 초기화한다 (새 파일 로드 시). */
  resetKey: number
  /** 비디오와 연결된 클립의 썸네일. clip.id로 조회한다. */
  thumbnails?: Map<number, ImageBitmap>
  /** 선택된 클립들 (속성 패널과 연동). 강조 테두리로 표시된다. */
  selectedClipIds?: number[]
  /** 드래그 시 클립/자막 경계에 자석처럼 붙이기 */
  snapEnabled?: boolean
  /** 자막 트랙 (있으면 눈금 아래에 레인이 나타난다) */
  subtitles?: Subtitle[]
  selectedSubtitleId?: number | null
  onSelect: (selection: Selection | null) => void
  onSeek: (seconds: number) => void
  /** 선택된 클립들을 delta초만큼 함께 이동 */
  onMoveClips: (ids: number[], delta: number) => void
  /** additive=true면 Shift/⌘ 클릭으로 선택 집합에 토글 */
  onSelectClip?: (id: number | null, additive?: boolean) => void
  onSelectSubtitle?: (id: number | null) => void
  /** 자막 블록 드래그/리사이즈 (라이브 반영) */
  onChangeSubtitleTime?: (id: number, start: number, end: number) => void
}

const RULER_HEIGHT = 22
const SUB_LANE_HEIGHT = 20
const GRIP_HEIGHT = 14
const THUMB_HEIGHT = 40
const MAX_PPS = 4000 // 최대 줌: 1초당 픽셀
const SNAP_PX = 8
const EDGE_PX = 6 // 선택 가장자리 잡기 허용 범위

/** 캔버스 색은 테마 토큰(tokens.css의 --canvas-*)에서 읽는다. */
function canvasPalette() {
  const style = getComputedStyle(document.documentElement)
  const v = (name: string) => style.getPropertyValue(name).trim()
  return {
    rulerBg: v('--canvas-ruler-bg'),
    rulerTick: v('--canvas-ruler-tick'),
    rulerText: v('--canvas-ruler-text'),
    midline: v('--canvas-midline'),
    clipBg: v('--canvas-clip-bg'),
    clipBorder: v('--canvas-clip-border'),
    wave: v('--canvas-wave'),
    grip: v('--canvas-grip'),
    gripActive: v('--canvas-grip-active'),
    gripDots: v('--canvas-grip-dots'),
    selectionFill: v('--canvas-selection-fill'),
    selectionEdge: v('--canvas-selection-edge'),
    cursor: v('--canvas-cursor'),
    thumbBg: v('--canvas-thumb-bg'),
  }
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(s % 1 === 0 ? 0 : 1)}`
}

/** 눈금 간격(초): 라벨이 겹치지 않게 캔버스 폭 기준으로 개수를 정한다 (좁은 화면은 더 성기게) */
function pickTickStep(visibleDuration: number, width: number): number {
  const maxTicks = Math.min(12, Math.max(3, Math.floor(width / 64)))
  const steps = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]
  for (const step of steps) {
    if (visibleDuration / step <= maxTicks) return step
  }
  return 600
}

interface View {
  offset: number // 화면 왼쪽 끝의 타임라인 시각(초)
  pps: number // 1초당 픽셀 (줌 레벨)
}

/** 드래그 중인 클립 집합의 미리보기 상태 */
interface ClipDrag {
  ids: number[]
  delta: number
  /** 스냅이 걸린 시각 — 가이드라인으로 표시 */
  snapLine: number | null
}

export function Waveform({ clips, selection, cursor, resetKey, thumbnails, selectedClipIds, snapEnabled = true, subtitles, selectedSubtitleId, onSelect, onSeek, onMoveClips, onSelectClip, onSelectSubtitle, onChangeSubtitleTime }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  // null = 전체 파형이 화면에 맞도록 자동 조정
  const [view, setView] = useState<View | null>(null)
  const [dragClip, setDragClip] = useState<ClipDrag | null>(null)
  // draw()가 계산한 실제(클램프된) 뷰. 마우스/휠 핸들러가 좌표 변환에 사용한다.
  const geomRef = useRef({ offset: 0, pps: 1, width: 1, duration: 1, laneH: 0 })
  const dragClipRef = useRef<typeof dragClip>(null)
  dragClipRef.current = dragClip
  const selectedIds = selectedClipIds ?? []
  // 터치 멀티포인터 추적 (핀치 줌) + 진행 중인 단일 제스처 취소 훅
  const pointersRef = useRef(new Map<number, { x: number; y: number }>())
  const cancelGestureRef = useRef<(() => void) | null>(null)

  useEffect(() => setView(null), [resetKey])

  // 어디서 손을 떼든 멀티포인터 목록에서 정리한다 (핀치 판정용)
  useEffect(() => {
    const clear = (ev: PointerEvent) => pointersRef.current.delete(ev.pointerId)
    window.addEventListener('pointerup', clear)
    window.addEventListener('pointercancel', clear)
    return () => {
      window.removeEventListener('pointerup', clear)
      window.removeEventListener('pointercancel', clear)
    }
  }, [])

  const pxToTime = useCallback((clientX: number) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    const { offset, pps } = geomRef.current
    return offset + (Math.min(rect.width, Math.max(0, clientX - rect.left)) / pps)
  }, [])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const container = containerRef.current
    if (!canvas || !container) return

    const dpr = window.devicePixelRatio || 1
    const width = container.clientWidth
    const height = container.clientHeight
    canvas.width = width * dpr
    canvas.height = height * dpr
    canvas.style.width = `${width}px`
    canvas.style.height = `${height}px`

    const duration = Math.max(totalDuration(clips), 0.001)
    const fitPps = width / duration
    let pps = view ? Math.min(MAX_PPS, Math.max(fitPps, view.pps)) : fitPps
    let offset = view ? view.offset : 0
    offset = Math.min(Math.max(0, duration - width / pps), Math.max(0, offset))
    const laneH = subtitles && subtitles.length > 0 ? SUB_LANE_HEIGHT : 0
    geomRef.current = { offset, pps, width, duration, laneH }

    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.clearRect(0, 0, width, height)
    const pal = canvasPalette()

    const hasVideo = clips.some((c) => c.videoRange)
    const gripTop = RULER_HEIGHT + laneH
    const thumbTop = gripTop + GRIP_HEIGHT
    const waveTop = thumbTop + (hasVideo ? THUMB_HEIGHT : 0)
    const waveHeight = height - waveTop
    const mid = waveTop + waveHeight / 2
    const timeToX = (t: number) => (t - offset) * pps

    // 시간 눈금
    ctx.fillStyle = pal.rulerBg
    ctx.fillRect(0, 0, width, RULER_HEIGHT)
    ctx.strokeStyle = pal.rulerTick
    ctx.fillStyle = pal.rulerText
    ctx.font = '10px system-ui, sans-serif'
    ctx.textBaseline = 'middle'
    const visibleDur = width / pps
    const step = pickTickStep(visibleDur, width)
    for (let t = Math.floor(offset / step) * step; t <= offset + visibleDur; t += step) {
      if (t < 0) continue
      const x = timeToX(t)
      ctx.beginPath()
      ctx.moveTo(x, RULER_HEIGHT - 6)
      ctx.lineTo(x, RULER_HEIGHT)
      ctx.stroke()
      ctx.fillText(formatTime(t), x + 3, RULER_HEIGHT / 2)
    }

    // 중앙선 (빈 공간 포함 전체)
    ctx.fillStyle = pal.midline
    ctx.fillRect(0, mid, width, 1)

    // 클립 (드래그 중이면 미리보기 위치 사용)
    const dragging = dragClip ? new Set(dragClip.ids) : null
    for (const clip of clips) {
      const start = dragging?.has(clip.id) ? clip.start + dragClip!.delta : clip.start
      const dur = clip.buffer.duration
      const x0 = timeToX(start)
      const x1 = timeToX(start + dur)
      if (x1 < 0 || x0 > width) continue

      // 클립 몸체 배경 + 테두리 (선택된 클립은 포인트 색 강조)
      const isSelected = selectedIds.includes(clip.id)
      ctx.fillStyle = pal.clipBg
      ctx.fillRect(x0, waveTop, x1 - x0, waveHeight)
      ctx.strokeStyle = isSelected ? pal.grip : pal.clipBorder
      ctx.lineWidth = isSelected ? 2 : 1
      ctx.strokeRect(x0 + 0.5, waveTop + 0.5, x1 - x0 - 1, waveHeight - 1)
      ctx.lineWidth = 1

      // 그립 바 (이동 핸들)
      const active = dragging?.has(clip.id) ?? false
      ctx.fillStyle = active ? pal.gripActive : pal.grip
      ctx.fillRect(x0, gripTop, x1 - x0, GRIP_HEIGHT)
      ctx.fillStyle = pal.gripDots
      const gripMidY = gripTop + GRIP_HEIGHT / 2
      const gripCenterX = (Math.max(0, x0) + Math.min(width, x1)) / 2
      for (const dx of [-8, 0, 8]) {
        ctx.fillRect(gripCenterX + dx - 1.25, gripMidY - 1.25, 2.5, 2.5)
      }

      // 비디오 썸네일 트랙
      if (hasVideo) {
        const thumb = thumbnails?.get(clip.id)
        ctx.fillStyle = pal.thumbBg
        ctx.fillRect(x0, thumbTop, x1 - x0, THUMB_HEIGHT)
        if (thumb) {
          const tileW = Math.max(1, (thumb.width / thumb.height) * THUMB_HEIGHT)
          ctx.save()
          ctx.beginPath()
          ctx.rect(Math.max(0, x0), thumbTop, Math.min(width, x1) - Math.max(0, x0), THUMB_HEIGHT)
          ctx.clip()
          // 클립 폭만큼 같은 대표 프레임을 반복 타일링해 필름스트립처럼 보여준다.
          for (let tx = x0; tx < x1; tx += tileW) {
            ctx.drawImage(thumb, tx, thumbTop, tileW, THUMB_HEIGHT)
          }
          ctx.restore()
        }
        ctx.strokeStyle = pal.clipBorder
        ctx.strokeRect(x0 + 0.5, thumbTop + 0.5, x1 - x0 - 1, THUMB_HEIGHT - 1)
      }

      // 파형 피크
      const data = clip.buffer.getChannelData(0)
      const data2 = clip.buffer.numberOfChannels > 1 ? clip.buffer.getChannelData(1) : null
      const sr = clip.buffer.sampleRate
      const amp = (waveHeight / 2) * 0.9
      const xs = Math.max(0, Math.floor(x0))
      const xe = Math.min(width, Math.ceil(x1))
      ctx.fillStyle = pal.wave
      for (let x = xs; x < xe; x++) {
        const tA = offset + x / pps - start
        const from = Math.max(0, Math.floor(tA * sr))
        const to = Math.min(clip.buffer.length, Math.max(from + 1, Math.ceil((tA + 1 / pps) * sr)))
        if (from >= clip.buffer.length) break
        let min = 0
        let max = 0
        const stride = Math.max(1, Math.floor((to - from) / 200))
        for (let i = from; i < to; i += stride) {
          const v = data2 ? (data[i] + data2[i]) / 2 : data[i]
          if (v < min) min = v
          if (v > max) max = v
        }
        const y1 = mid - max * amp
        const y2 = mid - min * amp
        ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1))
      }
    }

    // 자막 트랙 레인
    if (laneH > 0 && subtitles) {
      ctx.fillStyle = pal.rulerBg
      ctx.fillRect(0, RULER_HEIGHT, width, laneH)
      ctx.font = `10px system-ui, sans-serif`
      ctx.textBaseline = 'middle'
      for (const sub of subtitles) {
        const sx0 = timeToX(sub.start)
        const sx1 = timeToX(sub.end)
        if (sx1 < 0 || sx0 > width) continue
        const isSel = sub.id === selectedSubtitleId
        ctx.fillStyle = pal.clipBg
        ctx.strokeStyle = isSel ? pal.gripActive : pal.grip
        ctx.lineWidth = isSel ? 2 : 1
        ctx.beginPath()
        ctx.roundRect(sx0 + 0.5, RULER_HEIGHT + 2, Math.max(2, sx1 - sx0 - 1), laneH - 4, 4)
        ctx.fill()
        ctx.stroke()
        ctx.lineWidth = 1
        ctx.save()
        ctx.beginPath()
        ctx.rect(sx0 + 4, RULER_HEIGHT, Math.max(0, sx1 - sx0 - 8), laneH)
        ctx.clip()
        ctx.fillStyle = pal.rulerText
        ctx.fillText(sub.text.split('\n')[0], sx0 + 6, RULER_HEIGHT + laneH / 2)
        ctx.restore()
      }
    }

    // 선택 영역
    if (selection) {
      const sx0 = timeToX(selection.start)
      const sx1 = timeToX(selection.end)
      ctx.fillStyle = pal.selectionFill
      ctx.fillRect(sx0, RULER_HEIGHT, sx1 - sx0, height - RULER_HEIGHT)
      ctx.fillStyle = pal.selectionEdge
      ctx.fillRect(sx0 - 0.5, RULER_HEIGHT, 1, height - RULER_HEIGHT)
      ctx.fillRect(sx1 - 0.5, RULER_HEIGHT, 1, height - RULER_HEIGHT)
    }

    // 스냅 가이드라인 (드래그 중 스냅이 걸린 지점)
    if (dragClip && dragClip.snapLine !== null) {
      const gx = timeToX(dragClip.snapLine)
      ctx.strokeStyle = pal.gripActive
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(gx + 0.5, RULER_HEIGHT)
      ctx.lineTo(gx + 0.5, height)
      ctx.stroke()
      ctx.setLineDash([])
    }

    // 재생 커서
    const cursorX = timeToX(cursor)
    ctx.fillStyle = pal.cursor
    ctx.fillRect(cursorX - 0.5, RULER_HEIGHT, 1.5, height - RULER_HEIGHT)
  }, [clips, selection, cursor, view, dragClip, thumbnails, selectedIds, subtitles, selectedSubtitleId])

  useEffect(() => {
    draw()
  }, [draw])

  useEffect(() => {
    const observer = new ResizeObserver(draw)
    if (containerRef.current) observer.observe(containerRef.current)
    return () => observer.disconnect()
  }, [draw])

  // 테마 전환(data-theme 변경) 시 캔버스 색을 다시 읽어 그린다
  useEffect(() => {
    const observer = new MutationObserver(draw)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => observer.disconnect()
  }, [draw])

  // 휠: Ctrl/⌘+스크롤 = 마우스 위치 중심 줌, 일반 스크롤 = 좌우 이동
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const { offset, pps, width, duration } = geomRef.current
      const fitPps = width / duration
      if (e.ctrlKey || e.metaKey) {
        const rect = el.getBoundingClientRect()
        const x = Math.min(width, Math.max(0, e.clientX - rect.left))
        const t = offset + x / pps
        const newPps = Math.min(MAX_PPS, Math.max(fitPps, pps * Math.exp(-e.deltaY * 0.0022)))
        setView({ pps: newPps, offset: t - x / newPps })
      } else {
        const deltaPx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
        setView({ pps, offset: offset + deltaPx / pps })
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  /** 그립 바 영역에서 클립을 찾는다. 터치는 손가락이 굵으니 세로 허용 범위를 넓힌다. */
  const clipAtGrip = useCallback(
    (clientX: number, clientY: number, touch = false): Clip | null => {
      const rect = canvasRef.current!.getBoundingClientRect()
      const y = clientY - rect.top
      const slack = touch ? 8 : 0
      const gripTop = RULER_HEIGHT + geomRef.current.laneH
      if (y < gripTop - slack || y > gripTop + GRIP_HEIGHT + slack) return null
      const t = pxToTime(clientX)
      return clips.find((c) => t >= c.start && t <= clipEnd(c)) ?? null
    },
    [clips, pxToTime],
  )

  /** 그립 아래(썸네일/파형) 영역에서 클립을 찾는다. Shift 클릭 토글용. */
  const clipAtBody = useCallback(
    (clientX: number, clientY: number): Clip | null => {
      const rect = canvasRef.current!.getBoundingClientRect()
      const y = clientY - rect.top
      const bodyTop = RULER_HEIGHT + geomRef.current.laneH + GRIP_HEIGHT
      if (y < bodyTop) return null
      const t = pxToTime(clientX)
      return clips.find((c) => t >= c.start && t <= clipEnd(c)) ?? null
    },
    [clips, pxToTime],
  )

  /** 이동 중이 아닌 클립들의 경계 + 0초 + 커서를 스냅 후보로 모은다. */
  const snapCandidates = useCallback(
    (excludeIds: Set<number>): number[] => {
      const candidates = [0, cursor]
      for (const c of clips) {
        if (excludeIds.has(c.id)) continue
        candidates.push(c.start, clipEnd(c))
      }
      if (subtitles) {
        for (const s of subtitles) candidates.push(s.start, s.end)
      }
      return candidates
    },
    [clips, cursor, subtitles],
  )

  /** 이동 delta를 스냅 후보에 맞춰 보정한다. 걸린 지점(가이드라인용)도 돌려준다. */
  const snapDelta = useCallback(
    (rawDelta: number, anchor: Clip, movingIds: Set<number>): { delta: number; line: number | null } => {
      if (!snapEnabled) return { delta: rawDelta, line: null }
      const tol = SNAP_PX / geomRef.current.pps
      const candidates = snapCandidates(movingIds)
      const start = anchor.start + rawDelta
      const end = clipEnd(anchor) + rawDelta
      let best = rawDelta
      let bestDist = tol
      let line: number | null = null
      for (const cand of candidates) {
        if (Math.abs(cand - start) < bestDist) {
          best = rawDelta + (cand - start)
          bestDist = Math.abs(cand - start)
          line = cand
        }
        if (Math.abs(cand - end) < bestDist) {
          best = rawDelta + (cand - end)
          bestDist = Math.abs(cand - end)
          line = cand
        }
      }
      return { delta: best, line }
    },
    [snapEnabled, snapCandidates],
  )

  /** 자막 드래그용: 시각 하나를 후보(0/커서/클립 경계/다른 자막 경계)에 스냅한다. */
  const snapTime = useCallback(
    (t: number, excludeSubId: number): number => {
      if (!snapEnabled) return t
      const tol = SNAP_PX / geomRef.current.pps
      const candidates = [0, cursor]
      for (const c of clips) candidates.push(c.start, clipEnd(c))
      if (subtitles) {
        for (const s of subtitles) {
          if (s.id === excludeSubId) continue
          candidates.push(s.start, s.end)
        }
      }
      let best = t
      let bestDist = tol
      for (const cand of candidates) {
        if (Math.abs(cand - t) < bestDist) {
          best = cand
          bestDist = Math.abs(cand - t)
        }
      }
      return best
    },
    [snapEnabled, clips, cursor, subtitles],
  )

  /** 선택 영역 가장자리 근처면 반대쪽 끝(고정점)을 돌려준다. */
  const selectionEdgeAt = useCallback(
    (clientX: number, clientY: number): number | null => {
      if (!selection) return null
      const rect = canvasRef.current!.getBoundingClientRect()
      if (clientY - rect.top <= RULER_HEIGHT) return null
      const { offset, pps } = geomRef.current
      const x = clientX - rect.left
      if (Math.abs(x - (selection.start - offset) * pps) <= EDGE_PX) return selection.end
      if (Math.abs(x - (selection.end - offset) * pps) <= EDGE_PX) return selection.start
      return null
    },
    [selection],
  )

  /** 자막 레인 히트 테스트: 블록이면 {sub, edge}를 반환 */
  const subtitleAt = useCallback(
    (clientX: number, clientY: number, touch = false): { sub: Subtitle; edge: 'start' | 'end' | null } | null => {
      const { laneH, pps } = geomRef.current
      if (laneH === 0 || !subtitles) return null
      const rect = canvasRef.current!.getBoundingClientRect()
      const y = clientY - rect.top
      if (y < RULER_HEIGHT || y > RULER_HEIGHT + laneH) return null
      const t = pxToTime(clientX)
      const tol = (touch ? 10 : 5) / pps
      for (const sub of subtitles) {
        if (t < sub.start - tol || t > sub.end + tol) continue
        if (Math.abs(t - sub.start) <= tol) return { sub, edge: 'start' }
        if (Math.abs(t - sub.end) <= tol) return { sub, edge: 'end' }
        if (t >= sub.start && t <= sub.end) return { sub, edge: null }
      }
      return null
    },
    [subtitles, pxToTime],
  )

  /** 단일 포인터 제스처: pointerId가 일치하는 move/up만 전달하고, 핀치 시작 시 취소할 수 있게 등록한다. */
  const trackPointer = (
    e: React.PointerEvent,
    onMove: (ev: PointerEvent) => void,
    onUp?: (ev: PointerEvent) => void,
  ) => {
    const id = e.pointerId
    const move = (ev: PointerEvent) => {
      if (ev.pointerId === id) onMove(ev)
    }
    const detach = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      cancelGestureRef.current = null
    }
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return
      detach()
      onUp?.(ev)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    cancelGestureRef.current = detach
  }

  /** 두 손가락 핀치: 시간축 줌 + 팬 (⌃/⌘+휠의 터치 대응) */
  const startPinch = () => {
    const rect = canvasRef.current!.getBoundingClientRect()
    const [a, b] = [...pointersRef.current.values()]
    const dist0 = Math.max(20, Math.hypot(a.x - b.x, a.y - b.y))
    const midX0 = (a.x + b.x) / 2 - rect.left
    const g0 = geomRef.current
    const t0 = g0.offset + midX0 / g0.pps
    const pps0 = g0.pps
    const fitPps = g0.width / g0.duration

    const move = (ev: PointerEvent) => {
      if (!pointersRef.current.has(ev.pointerId)) return
      pointersRef.current.set(ev.pointerId, { x: ev.clientX, y: ev.clientY })
      if (pointersRef.current.size < 2) return
      const [p, q] = [...pointersRef.current.values()]
      const dist = Math.max(20, Math.hypot(p.x - q.x, p.y - q.y))
      const midX = (p.x + q.x) / 2 - rect.left
      const newPps = Math.min(MAX_PPS, Math.max(fitPps, (pps0 * dist) / dist0))
      setView({ pps: newPps, offset: t0 - midX / newPps })
    }
    const up = (ev: PointerEvent) => {
      pointersRef.current.delete(ev.pointerId)
      if (pointersRef.current.size < 2) {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const handlePointerDown = (e: React.PointerEvent) => {
    const touch = e.pointerType === 'touch'
    if (touch) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
      // 두 번째 손가락 → 진행 중인 제스처를 버리고 핀치 줌으로 전환
      if (pointersRef.current.size === 2) {
        cancelGestureRef.current?.()
        setDragClip(null)
        startPinch()
        return
      }
    }

    // 0) Shift/⌘ 클릭 → 클립 멀티 선택 토글 (그립·몸체 어디든)
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      const hit = clipAtGrip(e.clientX, e.clientY, touch) ?? clipAtBody(e.clientX, e.clientY)
      if (hit) {
        onSelectClip?.(hit.id, true)
        return
      }
    }

    // 1) 자막 레인: 블록 선택/이동/리사이즈
    const subHit = subtitleAt(e.clientX, e.clientY, touch)
    if (subHit) {
      const { sub, edge } = subHit
      onSelectSubtitle?.(sub.id)
      const grabT = pxToTime(e.clientX)
      const orig = { start: sub.start, end: sub.end }
      const MIN = 0.2
      trackPointer(e, (ev) => {
        const t = pxToTime(ev.clientX)
        if (edge === 'start') {
          const snapped = snapTime(t, sub.id)
          onChangeSubtitleTime?.(sub.id, Math.max(0, Math.min(snapped, orig.end - MIN)), orig.end)
        } else if (edge === 'end') {
          const snapped = snapTime(t, sub.id)
          onChangeSubtitleTime?.(sub.id, orig.start, Math.max(orig.start + MIN, snapped))
        } else {
          const delta = t - grabT
          let start = Math.max(0, orig.start + delta)
          const len = orig.end - orig.start
          // 양쪽 끝 중 더 가깝게 걸리는 쪽으로 스냅
          const s1 = snapTime(start, sub.id)
          const s2 = snapTime(start + len, sub.id) - len
          if (Math.abs(s1 - start) <= Math.abs(s2 - start)) start = s1
          else start = s2
          start = Math.max(0, start)
          onChangeSubtitleTime?.(sub.id, start, start + len)
        }
      })
      return
    }
    // 자막 레인의 빈 곳 클릭 → 자막 선택 해제만
    const { laneH } = geomRef.current
    if (laneH > 0) {
      const rect = canvasRef.current!.getBoundingClientRect()
      const y = e.clientY - rect.top
      if (y >= RULER_HEIGHT && y <= RULER_HEIGHT + laneH) {
        onSelectSubtitle?.(null)
        return
      }
    }

    // 2) 선택 가장자리 드래그 → 선택 구간 미세 조정
    const anchor = selectionEdgeAt(e.clientX, e.clientY)
    if (anchor !== null) {
      trackPointer(e, (ev) => {
        const cur = pxToTime(ev.clientX)
        onSelect({ start: Math.min(anchor, cur), end: Math.max(anchor, cur) })
      })
      return
    }

    // 3) 그립 바 드래그 → 클립 이동 (멀티 선택에 포함된 클립이면 함께 이동)
    const grip = clipAtGrip(e.clientX, e.clientY, touch)
    if (grip) {
      // 분할/undo로 사라진 클립 id가 선택 목록에 남아 있을 수 있으니 실제 존재하는 것만 이동한다
      const ids = (selectedIds.includes(grip.id) && selectedIds.length > 1 ? selectedIds : [grip.id]).filter(
        (id) => clips.some((c) => c.id === id),
      )
      if (!selectedIds.includes(grip.id)) onSelectClip?.(grip.id, false)
      const movingSet = new Set(ids)
      const grabT = pxToTime(e.clientX)
      // 어떤 클립도 0초 앞으로 못 나가게 delta 하한을 둔다
      const minDelta = -Math.min(...ids.map((id) => clips.find((c) => c.id === id)!.start))
      let moved = false

      trackPointer(
        e,
        (ev) => {
          moved = true
          const raw = Math.max(minDelta, pxToTime(ev.clientX) - grabT)
          const { delta, line } = snapDelta(raw, grip, movingSet)
          setDragClip({ ids, delta: Math.max(minDelta, delta), snapLine: line })
        },
        () => {
          const finalDrag = dragClipRef.current
          setDragClip(null)
          if (moved && finalDrag && Math.abs(finalDrag.delta) > 1e-6) {
            onMoveClips(finalDrag.ids, finalDrag.delta)
          }
        },
      )
      return
    }

    // 4) 일반 드래그 → 구간 선택, 클릭/탭 → 커서 이동
    const startT = pxToTime(e.clientX)
    // 터치는 손떨림이 있으니 탭 판정을 후하게 준다
    const tapTolPx = touch ? 8 : 3
    const movedEnough = (t: number) => Math.abs(t - startT) * geomRef.current.pps > tapTolPx

    trackPointer(
      e,
      (ev) => {
        const cur = pxToTime(ev.clientX)
        if (movedEnough(cur)) {
          onSelect({ start: Math.min(startT, cur), end: Math.max(startT, cur) })
        }
      },
      (ev) => {
        const cur = pxToTime(ev.clientX)
        if (!movedEnough(cur)) {
          onSelect(null)
          onSeek(startT)
          const hit = clips.find((c) => startT >= c.start && startT < clipEnd(c)) ?? null
          onSelectClip?.(hit ? hit.id : null, false)
          onSelectSubtitle?.(null)
        }
      },
    )
  }

  const handleMouseMove = (e: React.MouseEvent) => {
    if (dragClip) return
    const container = containerRef.current
    if (!container) return
    const subHover = subtitleAt(e.clientX, e.clientY)
    container.style.cursor = subHover
      ? subHover.edge
        ? 'col-resize'
        : 'grab'
      : selectionEdgeAt(e.clientX, e.clientY) !== null
        ? 'col-resize'
        : clipAtGrip(e.clientX, e.clientY)
          ? 'grab'
          : 'text'
  }

  return (
    <div ref={containerRef} className="waveform" onPointerDown={handlePointerDown} onMouseMove={handleMouseMove}>
      <canvas ref={canvasRef} />
    </div>
  )
}
