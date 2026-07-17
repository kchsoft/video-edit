import { useEffect, useRef, useState } from 'react'
import { clipProps, type Clip, type ClipProps, type Transition, type TransitionType } from '../audio/timeline'
import type { ProjectSpec } from '../video/remux'
import {
  loadFont,
  SUBTITLE_FONTS,
  type Subtitle,
  type SubtitlePosition,
  type SubtitleStyle,
} from '../video/subtitle'
import type { ProjectBackground } from '../store/projectStore'
import type { ImageOverlay } from '../video/imageOverlay'
import { Button, Select } from '../ui'
import { DropZone } from './DropZone'

interface Props {
  /** 선택된 클립 (자막 선택보다 우선순위 낮음). 멀티 선택 시에는 null. */
  clip: Clip | null
  /** 선택된 클립 수 — 2개 이상이면 멀티 선택 패널을 보여준다 */
  multiClipCount?: number
  onDeleteSelectedClips?: () => void
  /** 선택된 자막 — 있으면 자막 패널 표시 */
  subtitle: Subtitle | null
  spec: ProjectSpec | null
  hasVideo: boolean
  onClipPropsChange: (id: number, partial: Partial<ClipProps>, commit: boolean) => void
  onClipSpeedChange: (id: number, speed: number) => void
  subtitles: Subtitle[]
  onAddSubtitle: (text: string) => void
  onUpdateSubtitle: (id: number, partial: Partial<Subtitle>) => void
  onUpdateSubtitleStyle: (id: number, partial: Partial<SubtitleStyle>) => void
  onRemoveSubtitle: (id: number) => void
  onSelectSubtitle: (id: number | null) => void
  onStartLyrics: () => void
  background: ProjectBackground | null
  onBackgroundChange: (bg: ProjectBackground | null) => void
  images: ImageOverlay[]
  onAddImage: (file: File) => void
  onUpdateImage: (id: number, partial: Partial<ImageOverlay>) => void
  onRemoveImage: (id: number) => void
  /** 선택 클립이 다음 클립과 맞닿아 있어 전환을 설정할 수 있는지 */
  clipHasAdjacentNext: boolean
  onTransitionChange: (id: number, transition: Transition | null) => void
  bgmFileName: string | null
  onLoadBgm: (file: File) => void
  onBgmGain: (gain: number) => void
  onRemoveBgm: () => void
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

const TRANSITION_LABELS: [TransitionType | '', string][] = [
  ['', '없음'],
  ['dissolve', '디졸브 (겹치며 전환)'],
  ['fade-black', '검정 페이드'],
  ['fade-white', '흰색 페이드'],
  ['slide', '밀기'],
  ['zoom', '줌'],
]

const POSITIONS: SubtitlePosition[] = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'middle-center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
]

export function Inspector(props: Props) {
  return (
    <aside className="inspector">
      {props.subtitle ? (
        <SubtitlePanel key={props.subtitle.id} {...props} subtitle={props.subtitle} />
      ) : (props.multiClipCount ?? 0) > 1 ? (
        <MultiClipPanel count={props.multiClipCount!} onDelete={props.onDeleteSelectedClips} />
      ) : props.clip ? (
        <ClipPanel key={props.clip.id} {...props} clip={props.clip} />
      ) : (
        <ProjectPanel {...props} />
      )}
    </aside>
  )
}

/** 클립 여러 개 선택 시: 개수 안내 + 일괄 동작 */
function MultiClipPanel({ count, onDelete }: { count: number; onDelete?: () => void }) {
  return (
    <div className="inspector-section">
      <h3 className="inspector-title">클립 {count}개 선택됨</h3>
      <p className="inspector-hint">
        위쪽 파란 손잡이를 끌면 선택한 클립이 함께 움직여요. Shift+클릭으로 선택을 더하거나 뺄 수 있어요.
      </p>
      <Button variant="danger" onClick={onDelete} title="선택한 클립 삭제 (Delete)">
        🗑 선택한 클립 삭제
      </Button>
    </div>
  )
}

/** 자막 선택 시: 텍스트/스타일/위치 */
function SubtitlePanel(props: Props & { subtitle: Subtitle }) {
  const { subtitle } = props
  const style = subtitle.style

  return (
    <>
      <div className="inspector-section">
        <h3 className="inspector-title">자막</h3>
        <textarea
          className="subtitle-textarea"
          value={subtitle.text}
          rows={2}
          placeholder="자막 내용 (줄바꿈 가능)"
          onChange={(e) => props.onUpdateSubtitle(subtitle.id, { text: e.target.value })}
        />
        <div className="inspector-row inspector-meta">
          <span>
            {formatTime(subtitle.start)} ~ {formatTime(subtitle.end)}
          </span>
          <span>타임라인에서 드래그로 조정</span>
        </div>
      </div>

      <div className="inspector-section">
        <h3 className="inspector-title">글꼴</h3>
        <Select
          value={style.font}
          onChange={(e) => {
            const key = e.target.value
            void loadFont(key)
            props.onUpdateSubtitleStyle(subtitle.id, { font: key })
          }}
        >
          {SUBTITLE_FONTS.map((f) => (
            <option key={f.key} value={f.key}>
              {f.label}
            </option>
          ))}
        </Select>
        <label className="inspector-row">
          <span className="inspector-label">크기</span>
          <input
            type="range"
            min={3}
            max={14}
            step={0.5}
            value={style.size}
            onChange={(e) => props.onUpdateSubtitleStyle(subtitle.id, { size: Number(e.target.value) })}
          />
          <span className="inspector-value">{style.size}%</span>
        </label>
        <div className="inspector-row">
          <span className="inspector-label">색상</span>
          <input
            type="color"
            value={style.color}
            onChange={(e) => props.onUpdateSubtitleStyle(subtitle.id, { color: e.target.value })}
          />
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={style.outline}
              onChange={(e) => props.onUpdateSubtitleStyle(subtitle.id, { outline: e.target.checked })}
            />
            외곽선
          </label>
          <label className="inspector-check">
            <input
              type="checkbox"
              checked={style.background}
              onChange={(e) => props.onUpdateSubtitleStyle(subtitle.id, { background: e.target.checked })}
            />
            배경
          </label>
        </div>
      </div>

      <div className="inspector-section">
        <h3 className="inspector-title">위치</h3>
        <div className="position-grid">
          {POSITIONS.map((pos) => (
            <button
              key={pos}
              className={`position-cell${style.position === pos ? ' position-cell-active' : ''}`}
              onClick={() => props.onUpdateSubtitleStyle(subtitle.id, { position: pos, offsetX: 0, offsetY: 0 })}
              title={pos}
            />
          ))}
        </div>
        <p className="inspector-hint">프리뷰에서 자막을 직접 끌어 미세 조정할 수 있어요.</p>
      </div>

      <div className="inspector-section">
        <div className="inspector-row">
          <Button onClick={() => props.onSelectSubtitle(null)}>완료</Button>
          <Button variant="danger" onClick={() => props.onRemoveSubtitle(subtitle.id)}>
            자막 삭제
          </Button>
        </div>
      </div>
    </>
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
            <Button
              toggled={p.fit === 'blur'}
              onClick={() => props.onClipPropsChange(clip.id, { fit: 'blur' }, true)}
              title="빈 영역을 흐린 배경으로 채움 (릴스 스타일)"
            >
              블러
            </Button>
            <Button toggled={p.fit === 'cover'} onClick={() => props.onClipPropsChange(clip.id, { fit: 'cover' }, true)}>
              채움
            </Button>
          </div>
        </div>
      )}

      {isVideoClip && props.clipHasAdjacentNext && (
        <div className="inspector-section">
          <h3 className="inspector-title">다음 클립으로 전환</h3>
          <Select
            value={clip.outTransition?.type ?? ''}
            onChange={(e) => {
              const type = e.target.value as TransitionType | ''
              props.onTransitionChange(
                clip.id,
                type === '' ? null : { type, duration: clip.outTransition?.duration ?? 0.5 },
              )
            }}
          >
            {TRANSITION_LABELS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
          {clip.outTransition && (
            <label className="inspector-row">
              <span className="inspector-label">길이</span>
              <input
                type="range"
                min={0.25}
                max={2}
                step={0.25}
                value={clip.outTransition.duration}
                onChange={(e) =>
                  props.onTransitionChange(clip.id, { ...clip.outTransition!, duration: Number(e.target.value) })
                }
              />
              <span className="inspector-value">{clip.outTransition.duration}s</span>
            </label>
          )}
          <p className="inspector-hint">소리도 같은 구간에서 자연스럽게 섞여요.</p>
        </div>
      )}
    </>
  )
}

/** 선택 없음: 프로젝트 규격 / 자막 / 배경 / BGM / 전환 */
function ProjectPanel(props: Props) {
  const [bgmGainDb, setBgmGainDb] = useState(0)
  const [subtitleText, setSubtitleText] = useState('')
  const bgImageRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)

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
            <span>규격 1920×1080 (기본)</span>
          )}
        </div>
        <p className="inspector-hint">클립이나 자막을 클릭하면 세부 설정이 여기에 표시돼요.</p>
      </div>

      <div className="inspector-section">
        <h3 className="inspector-title">자막</h3>
        <div className="inspector-row">
          <input
            className="overlay-input"
            type="text"
            placeholder="자막 텍스트"
            value={subtitleText}
            onChange={(e) => setSubtitleText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && subtitleText.trim()) {
                props.onAddSubtitle(subtitleText)
                setSubtitleText('')
              }
            }}
            title="선택 구간(없으면 커서~+3초)에 표시할 자막"
          />
          <Button
            disabled={!subtitleText.trim()}
            onClick={() => {
              props.onAddSubtitle(subtitleText)
              setSubtitleText('')
            }}
          >
            추가
          </Button>
        </div>
        <div className="inspector-row">
          <Button onClick={props.onStartLyrics} title="가사 전체를 붙여넣고 재생하면서 타이밍을 찍어요">
            ♪ 가사 넣기
          </Button>
        </div>
        {props.subtitles.length > 0 && (
          <p className="inspector-hint">
            자막 {props.subtitles.length}개 — 타임라인의 자막 트랙에서 클릭해 편집해요.
          </p>
        )}
      </div>

      {!props.hasVideo && (
        <div className="inspector-section">
          <h3 className="inspector-title">배경 (가사 영상)</h3>
          <div className="inspector-row">
            <span className="inspector-label">색상</span>
            <input
              type="color"
              value={props.background?.type === 'color' ? props.background.color : '#000000'}
              onChange={(e) => props.onBackgroundChange({ type: 'color', color: e.target.value })}
            />
            <Button
              onClick={() => bgImageRef.current?.click()}
              toggled={props.background?.type === 'image'}
              title="배경 이미지 선택"
            >
              이미지…
            </Button>
            <input
              ref={bgImageRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) props.onBackgroundChange({ type: 'image', file, fit: 'cover' })
                e.target.value = ''
              }}
            />
          </div>
          {props.background?.type === 'image' && (
            <div className="inspector-row">
              <span className="inspector-label">배치</span>
              <Button
                toggled={props.background.fit === 'cover'}
                onClick={() => props.onBackgroundChange({ ...props.background!, type: 'image', fit: 'cover' } as ProjectBackground)}
              >
                채움
              </Button>
              <Button
                toggled={props.background.fit === 'contain'}
                onClick={() => props.onBackgroundChange({ ...props.background!, type: 'image', fit: 'contain' } as ProjectBackground)}
              >
                맞춤
              </Button>
            </div>
          )}
          <p className="inspector-hint">배경과 자막으로 가사 영상을 만들고 MP4로 저장할 수 있어요.</p>
        </div>
      )}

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
              <Button
                disabled={bgmGainDb === 0}
                onClick={() => {
                  // 적용은 버퍼에 파괴적으로 반영되므로, 중복 적용을 막기 위해 슬라이더를 0으로 되돌린다
                  props.onBgmGain(Math.pow(10, bgmGainDb / 20))
                  setBgmGainDb(0)
                }}
              >
                볼륨 적용
              </Button>
              <Button onClick={props.onRemoveBgm}>✕ 제거</Button>
            </div>
          </>
        ) : (
          <DropZone onFile={props.onLoadBgm} compact label="＋ BGM 추가" title="배경음악 보조 트랙 추가" />
        )}
      </div>

      <div className="inspector-section">
        <h3 className="inspector-title">이미지 / 로고</h3>
        <div className="inspector-row">
          <Button onClick={() => imageInputRef.current?.click()} title="영상 전체에 표시될 로고/이미지 추가">
            ＋ 이미지 추가
          </Button>
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            data-role="overlay-image"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) props.onAddImage(file)
              e.target.value = ''
            }}
          />
        </div>
        {props.images.map((img) => (
          <div key={img.id} className="inspector-image-item">
            <label className="inspector-row">
              <span className="inspector-label">크기</span>
              <input
                type="range"
                min={4}
                max={60}
                step={1}
                value={img.width}
                onChange={(e) => props.onUpdateImage(img.id, { width: Number(e.target.value) })}
              />
              <span className="inspector-value">{img.width}%</span>
            </label>
            <div className="inspector-row">
              <span className="inspector-label">투명도</span>
              <input
                type="range"
                min={0.1}
                max={1}
                step={0.05}
                value={img.opacity}
                onChange={(e) => props.onUpdateImage(img.id, { opacity: Number(e.target.value) })}
              />
              <Button onClick={() => props.onRemoveImage(img.id)} title="이미지 제거">
                ✕
              </Button>
            </div>
          </div>
        ))}
        {props.images.length > 0 && <p className="inspector-hint">프리뷰에서 이미지를 끌어 위치를 옮길 수 있어요.</p>}
      </div>

      {props.hasVideo && (
        <p className="inspector-hint">
          클립 사이 전환 효과는 앞 클립을 선택하면 설정할 수 있어요.
        </p>
      )}
    </>
  )
}
