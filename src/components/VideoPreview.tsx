import { useEffect, useRef, useState } from 'react'
import { clipProps, type Clip } from '../audio/timeline'
import type { ProjectSpec } from '../video/remux'
import type { ProjectBackground } from '../store/projectStore'
import { toCssFilter } from '../video/color'
import { subtitleCss, subtitlesAt, type Subtitle } from '../video/subtitle'
import type { ImageOverlay } from '../video/imageOverlay'
import { mapTimelineToSourceTime } from '../video/timing'

interface Props {
  /** 비디오 소스. 없으면 배경(색/이미지)만 그리는 가사 영상 스테이지가 된다. */
  file: File | null
  cursor: number
  playing: boolean
  spec: ProjectSpec | null
  /** 커서 위치의 클립. 그 클립의 색보정/회전/배치를 프리뷰에 반영한다. */
  activeClip: Clip | null
  background?: ProjectBackground | null
  subtitles: Subtitle[]
  selectedSubtitleId: number | null
  onSelectSubtitle: (id: number | null) => void
  /** 프리뷰에서 자막 드래그 → 9구역 기준 오프셋(%) 미세조정 */
  onSubtitleOffset: (id: number, offsetX: number, offsetY: number) => void
  images: ImageOverlay[]
  /** 프리뷰에서 이미지 드래그 → 중심 위치(%) 이동 */
  onImageMove: (id: number, x: number, y: number) => void
}

/** 비디오/배경 프리뷰. 소리는 항상 WebAudio 재생 엔진(Player)이 담당하므로 muted로 화면만 동기화한다. */
export function VideoPreview({
  file,
  cursor,
  playing,
  spec,
  activeClip,
  background,
  subtitles,
  selectedSubtitleId,
  onSelectSubtitle,
  onSubtitleOffset,
  images,
  onImageMove,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const bgVideoRef = useRef<HTMLVideoElement>(null)
  const [url, setUrl] = useState('')
  const [bgUrl, setBgUrl] = useState('')
  const [containerSize, setContainerSize] = useState({ width: 1, height: 1 })

  // objectURL은 생성과 해제를 같은 effect 안에서 짝지어야 한다(StrictMode의 마운트-정리-재마운트 시
  // useMemo로 만든 URL만 밖에서 revoke하면, 재마운트 시 새 URL이 생기지 않아 이미 revoke된 URL이 남는다).
  useEffect(() => {
    if (!file) {
      setUrl('')
      return
    }
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  useEffect(() => {
    if (background?.type !== 'image') {
      setBgUrl('')
      return
    }
    const objectUrl = URL.createObjectURL(background.file)
    setBgUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [background])

  const p = activeClip ? clipProps(activeClip) : null
  const clipSpeed = p?.speed ?? 1

  // 컷/재배치/배속 후에도 내보내기와 같은 프레임이 보이도록, 커서를 클립의 videoRange로
  // 원본(1x) 시간에 매핑한다. file은 호출부에서 activeClip.fileIndex에 맞춰 전달된다.
  const range = activeClip?.videoRange
  const sourceTime =
    activeClip && range ? mapTimelineToSourceTime(cursor, activeClip.start, range.start, clipSpeed) : cursor

  useEffect(() => {
    for (const video of [videoRef.current, bgVideoRef.current]) {
      if (video && Math.abs(video.currentTime - sourceTime) > 0.1) video.currentTime = sourceTime
    }
  }, [sourceTime, url])

  useEffect(() => {
    for (const video of [videoRef.current, bgVideoRef.current]) {
      if (!video) continue
      video.playbackRate = clipSpeed
      if (playing) void video.play()
      else video.pause()
    }
  }, [playing, url, clipSpeed])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setContainerSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const rotation = p?.rotation ?? 0
  const fit = p?.fit ?? 'contain'
  const containerAspect = spec ? `${spec.width} / ${spec.height}` : '16 / 9'

  // 회전된 상태로 컨테이너에 배치되도록, 회전 전 비디오 박스 크기를 컨테이너 기준으로 맞바꿔 계산한다.
  const rotated90 = rotation === 90 || rotation === 270
  const videoBoxWidth = rotated90 ? containerSize.height : containerSize.width
  const videoBoxHeight = rotated90 ? containerSize.width : containerSize.height

  // 이미지 오버레이 objectURL — images 변경 시 재생성/해제
  const [imageUrls, setImageUrls] = useState<Map<number, string>>(new Map())
  useEffect(() => {
    const urls = new Map<number, string>()
    for (const img of images) urls.set(img.id, URL.createObjectURL(img.file))
    setImageUrls(urls)
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url)
    }
  }, [images])

  const handleImagePointerDown = (e: React.PointerEvent, img: ImageOverlay) => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startY = e.clientY
    const { width, height } = containerSize
    const origX = img.x
    const origY = img.y
    const handleMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - startX) / width) * 100
      const dy = ((ev.clientY - startY) / height) * 100
      onImageMove(img.id, Math.round((origX + dx) * 10) / 10, Math.round((origY + dy) * 10) / 10)
    }
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
  }

  const activeSubtitles = subtitlesAt(subtitles, cursor)

  const handleSubtitlePointerDown = (e: React.PointerEvent, sub: Subtitle) => {
    e.preventDefault()
    e.stopPropagation()
    onSelectSubtitle(sub.id)
    const startX = e.clientX
    const startY = e.clientY
    const origX = sub.style.offsetX
    const origY = sub.style.offsetY
    const { width, height } = containerSize
    const handleMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - startX) / width) * 100
      const dy = ((ev.clientY - startY) / height) * 100
      onSubtitleOffset(sub.id, Math.round((origX + dx) * 10) / 10, Math.round((origY + dy) * 10) / 10)
    }
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove)
      window.removeEventListener('pointerup', handleUp)
    }
    window.addEventListener('pointermove', handleMove)
    window.addEventListener('pointerup', handleUp)
  }

  return (
    <div className="video-preview">
      <div
        ref={containerRef}
        className="video-preview-frame"
        style={{
          aspectRatio: containerAspect,
          background: background?.type === 'color' ? background.color : '#000',
        }}
      >
        {file && url && fit === 'blur' && (
          <video
            ref={bgVideoRef}
            src={url}
            muted
            playsInline
            className="preview-blur-bg"
            style={{
              width: `${videoBoxWidth}px`,
              height: `${videoBoxHeight}px`,
              transform: `translate(-50%, -50%) rotate(${rotation}deg) scale(1.4)`,
            }}
          />
        )}
        {file && url && (
          <video
            ref={videoRef}
            src={url}
            muted
            playsInline
            style={{
              width: `${videoBoxWidth}px`,
              height: `${videoBoxHeight}px`,
              objectFit: fit === 'cover' ? 'cover' : 'contain',
              transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
              filter: p ? toCssFilter(p.color) : 'none',
            }}
          />
        )}
        {!file && bgUrl && background?.type === 'image' && (
          <img className="preview-bg-image" src={bgUrl} alt="" style={{ objectFit: background.fit }} />
        )}
        {images.map((img) =>
          imageUrls.get(img.id) ? (
            <img
              key={img.id}
              className="preview-image-overlay"
              src={imageUrls.get(img.id)}
              alt=""
              title="드래그해서 위치 조정"
              style={{
                left: `${img.x}%`,
                top: `${img.y}%`,
                width: `${img.width}%`,
                opacity: img.opacity,
              }}
              onPointerDown={(e) => handleImagePointerDown(e, img)}
            />
          ) : null,
        )}
        {activeSubtitles.map((sub) => (
          <div
            key={sub.id}
            className={`preview-subtitle${sub.id === selectedSubtitleId ? ' preview-subtitle-selected' : ''}`}
            style={subtitleCss(sub.style, containerSize.width, containerSize.height)}
            onPointerDown={(e) => handleSubtitlePointerDown(e, sub)}
            title="드래그해서 위치 조정"
          >
            {sub.text}
          </div>
        ))}
      </div>
    </div>
  )
}
