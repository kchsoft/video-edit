import { useEffect, useRef, useState } from 'react'
import { clipProps, type Clip } from '../audio/timeline'
import type { ProjectSpec } from '../video/remux'
import { toCssFilter } from '../video/color'

interface Props {
  file: File
  cursor: number
  playing: boolean
  /** 프리뷰 프레임의 비율을 결정하는 프로젝트 규격 */
  spec: ProjectSpec | null
  /** 커서 위치의 클립. 그 클립의 색보정/회전/배치를 프리뷰에 반영한다. */
  activeClip: Clip | null
  overlayText?: string | null
}

/** 비디오 프리뷰. 소리는 항상 WebAudio 재생 엔진(Player)이 담당하므로 muted로 화면만 동기화한다. */
export function VideoPreview({ file, cursor, playing, spec, activeClip, overlayText }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [url, setUrl] = useState('')
  const [containerSize, setContainerSize] = useState({ width: 1, height: 1 })

  // objectURL은 생성과 해제를 같은 effect 안에서 짝지어야 한다(StrictMode의 마운트-정리-재마운트 시
  // useMemo로 만든 URL만 밖에서 revoke하면, 재마운트 시 새 URL이 생기지 않아 이미 revoke된 URL이 남는다).
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (Math.abs(video.currentTime - cursor) > 0.1) video.currentTime = cursor
  }, [cursor])

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    if (playing) void video.play()
    else video.pause()
  }, [playing])

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver(() => setContainerSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const p = activeClip ? clipProps(activeClip) : null
  const rotation = p?.rotation ?? 0
  const fit = p?.fit ?? 'contain'
  const containerAspect = spec ? `${spec.width} / ${spec.height}` : undefined

  // 회전된 상태로 컨테이너에 배치되도록, 회전 전 비디오 박스 크기를 컨테이너 기준으로 맞바꿔 계산한다.
  const rotated90 = rotation === 90 || rotation === 270
  const videoBoxWidth = rotated90 ? containerSize.height : containerSize.width
  const videoBoxHeight = rotated90 ? containerSize.width : containerSize.height

  return (
    <div className="video-preview">
      <div ref={containerRef} className="video-preview-frame" style={{ aspectRatio: containerAspect }}>
        <video
          ref={videoRef}
          src={url}
          muted
          playsInline
          style={{
            width: `${videoBoxWidth}px`,
            height: `${videoBoxHeight}px`,
            objectFit: fit,
            transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
            filter: p ? toCssFilter(p.color) : 'none',
          }}
        />
        {overlayText && <div className="video-overlay-text">{overlayText}</div>}
      </div>
    </div>
  )
}
