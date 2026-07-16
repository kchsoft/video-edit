import { useState } from 'react'
import type { ProjectSpec } from '../video/remux'
import { Button, Dialog, Select } from '../ui'

export type VideoAspect = 'original' | '9:16'

interface Props {
  open: boolean
  onClose: () => void
  /** 비디오 클립이 있거나(영상 프로젝트) 배경/자막이 있어(가사 영상) mp4를 만들 수 있는지 */
  canMp4: boolean
  spec: ProjectSpec | null
  exporting: boolean
  /** 0~1, 내보내는 중일 때만 의미 있음 */
  progress: number
  onExportVideo: (aspect: VideoAspect, targetHeight: number) => void
  onExportAudio: (format: 'wav' | 'mp3', kbps?: number) => void
  onCancelExport: () => void
}

type Preset = 'youtube' | 'reels' | 'audio'

const HEIGHTS = [
  { value: 0, label: '원본 해상도' },
  { value: 1080, label: '1080p' },
  { value: 720, label: '720p' },
]

export function ExportDialog(props: Props) {
  const [preset, setPreset] = useState<Preset>(props.canMp4 ? 'youtube' : 'audio')
  const [height, setHeight] = useState(0)
  const [format, setFormat] = useState<'wav' | 'mp3'>('mp3')
  const [kbps, setKbps] = useState(192)

  const isPortrait = !!props.spec && props.spec.height > props.spec.width

  if (props.exporting) {
    const pct = Math.round(props.progress * 100)
    return (
      <Dialog open={props.open} title="내보내는 중…" onClose={() => {}}>
        <div className="export-progress">
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="export-progress-row">
            <span>{pct}%</span>
            <Button onClick={props.onCancelExport}>취소</Button>
          </div>
        </div>
      </Dialog>
    )
  }

  return (
    <Dialog
      open={props.open}
      title="내보내기"
      onClose={props.onClose}
      footer={
        <>
          <Button onClick={props.onClose}>닫기</Button>
          <Button
            variant="primary"
            onClick={() => {
              if (preset === 'audio') props.onExportAudio(format, kbps)
              else props.onExportVideo(preset === 'reels' ? '9:16' : 'original', height)
            }}
          >
            내보내기
          </Button>
        </>
      }
    >
      <p className="export-question">어디에 쓸 결과물인가요?</p>
      <div className="export-presets">
        {props.canMp4 && (
          <button className={`export-preset${preset === 'youtube' ? ' export-preset-active' : ''}`} onClick={() => setPreset('youtube')}>
            <span className="export-preset-icon">▶</span>
            <span className="export-preset-name">유튜브·일반</span>
            <span className="export-preset-desc">{isPortrait ? '현재 규격 유지' : '가로 16:9'} mp4</span>
          </button>
        )}
        {props.canMp4 && (
          <button className={`export-preset${preset === 'reels' ? ' export-preset-active' : ''}`} onClick={() => setPreset('reels')}>
            <span className="export-preset-icon">▯</span>
            <span className="export-preset-name">릴스·쇼츠</span>
            <span className="export-preset-desc">세로 9:16 mp4</span>
          </button>
        )}
        <button className={`export-preset${preset === 'audio' ? ' export-preset-active' : ''}`} onClick={() => setPreset('audio')}>
          <span className="export-preset-icon">♪</span>
          <span className="export-preset-name">음원만</span>
          <span className="export-preset-desc">MP3 / WAV</span>
        </button>
      </div>

      {preset !== 'audio' ? (
        <>
          <div className="export-options">
            <span className="inspector-label">해상도</span>
            {HEIGHTS.map((h) => (
              <label key={h.value} className="inspector-check">
                <input type="radio" name="export-height" checked={height === h.value} onChange={() => setHeight(h.value)} />
                {h.label}
              </label>
            ))}
          </div>
          {preset === 'reels' && !isPortrait && (
            <p className="inspector-hint">
              프로젝트가 세로 9:16 규격으로 바뀌어요. 가로 영상은 흐린 배경 위에 배치되고, 프리뷰에서 확인할 수 있어요.
            </p>
          )}
        </>
      ) : (
        <div className="export-options">
          <label className="inspector-check">
            <input type="radio" name="export-format" checked={format === 'mp3'} onChange={() => setFormat('mp3')} />
            MP3
          </label>
          {format === 'mp3' && (
            <Select value={kbps} onChange={(e) => setKbps(Number(e.target.value))} title="MP3 비트레이트">
              <option value={128}>128k</option>
              <option value={192}>192k</option>
              <option value={320}>320k</option>
            </Select>
          )}
          <label className="inspector-check">
            <input type="radio" name="export-format" checked={format === 'wav'} onChange={() => setFormat('wav')} />
            WAV
          </label>
        </div>
      )}
    </Dialog>
  )
}
