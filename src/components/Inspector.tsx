import { useEffect, useState } from 'react'
import { clipProps, type Clip, type ClipProps } from '../audio/timeline'
import type { ProjectSpec } from '../video/remux'
import type { TextOverlay } from '../video/overlay'
import { Button } from '../ui'
import { DropZone } from './DropZone'

interface Props {
  /** 선택된 클립 (없으면 프로젝트 패널 표시) */
  clip: Clip | null
  spec: ProjectSpec | null
  hasVideo: boolean
  /** 색보정 등 라이브 변경. commit=true면 undo 히스토리에 기록된다. */
  onClipPropsChange: (id: number, partial: Partial<ClipProps>, commit: boolean) => void
  /** 배속 변경(버퍼 스트레치 포함, 항상 커밋) */
  onClipSpeedChange: (id: number, speed: number) => void
  bgmFileName: string | null
  onLoadBgm: (file: File) => void
  onBgmGain: (gain: number) => void
  onRemoveBgm: () => void
  overlays: TextOverlay[]
  onAddOverlay: (text: string) => void
  onRemoveOverlay: (id: number) => void
  crossfade: boolean
  onCrossfadeChange: (value: boolean) => void
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`
}

const COLOR_LABELS = [
  ['brightness', '밝기'],
  ['contrast', '대비'],
  ['saturation', '채도'],
] as const

export function Inspector(props: Props) {
  return (
    <aside className="inspector">
      {props.clip ? <ClipPanel key={props.clip.id} {...props} clip={props.clip} /> : <ProjectPanel {...props} />}
    </aside>
  )
}

/** 클립 선택 시: 클립별 속성 (색보정/배속/회전/배치) */
function ClipPanel(props: Props & { clip: Clip }) {
  const { clip } = props
  const p = clipProps(clip)
  const isVideoClip = !!clip.videoRange
  // 배속은 커밋 비용(오디오 스트레치)이 커서 놓을 때만 적용한다
  const [speedDraft, setSpeedDraft] = useState(p.speed)
  useEffect(() => setSpeedDraft(p.speed), [p.speed])

  return (
    <>
      <div className="inspector-section">
        <h3 className="inspector-title">클립</h3>
        <div className="inspector-row inspector-meta">
          <span>{isVideoClip ? '영상 클립' : '오디오 클립'}</span>
          <span>
            {formatTime(clip.start)} ~ {formatTime(clip.start + clip.buffer.duration)}
          </span>
        </div>
      </div>

      {isVideoClip && (
        <div className="inspector-section">
          <h3 className="inspector-title">색보정</h3>
          {COLOR_LABELS.map(([key, label]) => (
            <label key={key} className="inspector-row">
              <span className="inspector-label">{label}</span>
              <input
                type="range"
                min={-100}
                max={100}
                step={5}
                value={p.color[key]}
                onChange={(e) =>
                  props.onClipPropsChange(clip.id, { color: { ...p.color, [key]: Number(e.target.value) } }, false)
                }
                onPointerUp={() => props.onClipPropsChange(clip.id, {}, true)}
              />
              <span className="inspector-value">{p.color[key]}</span>
            </label>
          ))}
        </div>
      )}

      <div className="inspector-section">
        <h3 className="inspector-title">배속</h3>
        <label className="inspector-row" title="이 클립만 배속 재생. 피치는 유지된다.">
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.1}
            value={speedDraft}
            onChange={(e) => setSpeedDraft(Number(e.target.value))}
            onPointerUp={() => props.onClipSpeedChange(clip.id, speedDraft)}
          />
          <span className="inspector-value">{speedDraft.toFixed(1)}x</span>
        </label>
      </div>

      {isVideoClip && (
        <div className="inspector-section">
          <h3 className="inspector-title">화면</h3>
          <div className="inspector-row">
            <Button
              onClick={() =>
                props.onClipPropsChange(clip.id, { rotation: (((p.rotation + 90) % 360) as ClipProps['rotation']) }, true)
              }
              title="이 클립을 90도씩 회전"
            >
              ↻ 회전 {p.rotation}°
            </Button>
          </div>
          <div className="inspector-row">
            <span className="inspector-label">배치</span>
            <Button toggled={p.fit === 'contain'} onClick={() => props.onClipPropsChange(clip.id, { fit: 'contain' }, true)}>
              맞춤
            </Button>
            <Button toggled={p.fit === 'cover'} onClick={() => props.onClipPropsChange(clip.id, { fit: 'cover' }, true)}>
              채움
            </Button>
          </div>
        </div>
      )}
    </>
  )
}

/** 선택 없음: 프로젝트 규격 / BGM / 자막 / 크로스페이드 */
function ProjectPanel(props: Props) {
  const [bgmGainDb, setBgmGainDb] = useState(0)
  const [overlayText, setOverlayText] = useState('')

  return (
    <>
      <div className="inspector-section">
        <h3 className="inspector-title">프로젝트</h3>
        <div className="inspector-row inspector-meta">
          {props.spec ? (
            <span>
              규격 {props.spec.width}×{props.spec.height}
            </span>
          ) : (
            <span>오디오 프로젝트</span>
          )}
        </div>
        <p className="inspector-hint">클립을 클릭하면 색보정·배속 등 클립별 설정이 여기에 표시돼요.</p>
      </div>

      <div className="inspector-section">
        <h3 className="inspector-title">배경음악 (BGM)</h3>
        {props.bgmFileName ? (
          <>
            <div className="inspector-row inspector-meta">
              <span className="file-name" title={props.bgmFileName}>
                {props.bgmFileName}
              </span>
            </div>
            <label className="inspector-row">
              <span className="inspector-label">볼륨</span>
              <input
                type="range"
                min={-24}
                max={24}
                step={1}
                value={bgmGainDb}
                onChange={(e) => setBgmGainDb(Number(e.target.value))}
              />
              <span className="inspector-value">{bgmGainDb > 0 ? `+${bgmGainDb}` : bgmGainDb} dB</span>
            </label>
            <div className="inspector-row">
              <Button disabled={bgmGainDb === 0} onClick={() => props.onBgmGain(Math.pow(10, bgmGainDb / 20))}>
                볼륨 적용
              </Button>
              <Button onClick={props.onRemoveBgm}>✕ 제거</Button>
            </div>
          </>
        ) : (
          <DropZone onFile={props.onLoadBgm} compact label="＋ BGM 추가" title="배경음악 보조 트랙 추가" />
        )}
      </div>

      {props.hasVideo && (
        <>
          <div className="inspector-section">
            <h3 className="inspector-title">자막</h3>
            <div className="inspector-row">
              <input
                className="overlay-input"
                type="text"
                placeholder="자막 텍스트"
                value={overlayText}
                onChange={(e) => setOverlayText(e.target.value)}
                title="선택 구간(없으면 커서~+2초)에 표시할 텍스트"
              />
              <Button
                disabled={!overlayText.trim()}
                onClick={() => {
                  props.onAddOverlay(overlayText)
                  setOverlayText('')
                }}
              >
                추가
              </Button>
            </div>
            {props.overlays.map((o) => (
              <span key={o.id} className="overlay-chip" title={`${formatTime(o.start)} ~ ${formatTime(o.end)}`}>
                {o.text}
                <button className="overlay-chip-remove" onClick={() => props.onRemoveOverlay(o.id)} title="이 자막 삭제">
                  ✕
                </button>
              </span>
            ))}
          </div>

          <div className="inspector-section">
            <h3 className="inspector-title">전환</h3>
            <label className="inspector-row" title="인접한 클립 사이 경계를 크로스페이드로 자연스럽게 전환(고정 0.5초)">
              <input type="checkbox" checked={props.crossfade} onChange={(e) => props.onCrossfadeChange(e.target.checked)} />
              클립 경계 크로스페이드
            </label>
          </div>
        </>
      )}
    </>
  )
}
