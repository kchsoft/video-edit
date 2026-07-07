import { useState } from 'react'
import { DropZone } from './DropZone'
import type { CropPreset, VideoTransform } from '../video/transform'
import type { TextOverlay } from '../video/overlay'
import type { ColorAdjust } from '../video/color'

interface Props {
  fileName: string
  hasSelection: boolean
  canUndo: boolean
  canRedo: boolean
  canSplit: boolean
  canPaste: boolean
  exporting: boolean
  onFile: (file: File) => void
  onAddFile: (file: File) => void
  onCut: () => void
  onDelete: () => void
  onSplit: () => void
  onCopy: () => void
  onPaste: () => void
  onGain: (gain: number) => void
  onFadeIn: () => void
  onFadeOut: () => void
  onReverse: () => void
  onNormalize: () => void
  onUndo: () => void
  onRedo: () => void
  onExport: (format: 'wav' | 'mp3', kbps?: number) => void
  hasVideo: boolean
  onExportVideo: () => void
  bgmFileName: string | null
  onLoadBgm: (file: File) => void
  onBgmGain: (gain: number) => void
  onRemoveBgm: () => void
  transform: VideoTransform
  onRotate: () => void
  onCropChange: (crop: CropPreset) => void
  overlays: TextOverlay[]
  onAddOverlay: (text: string) => void
  onRemoveOverlay: (id: number) => void
  color: ColorAdjust
  onColorChange: (color: ColorAdjust) => void
  crossfade: boolean
  onCrossfadeChange: (value: boolean) => void
  speed: number
  onSpeedChange: (speed: number) => void
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = seconds - m * 60
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`
}

export function Toolbar(props: Props) {
  const [gainDb, setGainDb] = useState(0)
  const [kbps, setKbps] = useState(192)
  const [bgmGainDb, setBgmGainDb] = useState(0)
  const [overlayText, setOverlayText] = useState('')

  return (
    <div className="toolbar">
      <div className="toolbar-group">
        <DropZone onFile={props.onFile} compact label="열기" title="새 파일 열기 (현재 작업 대체)" />
        <DropZone onFile={props.onAddFile} compact label="＋ 추가" title="타임라인 끝에 다른 음원 추가" />
        <span className="file-name" title={props.fileName}>
          {props.fileName}
        </span>
      </div>

      <div className="toolbar-group">
        <button className="btn" disabled={!props.canUndo} onClick={props.onUndo} title="실행 취소 (⌘Z)">
          ↩ 취소
        </button>
        <button className="btn" disabled={!props.canRedo} onClick={props.onRedo} title="다시 실행 (⇧⌘Z)">
          ↪ 재실행
        </button>
      </div>

      <div className="toolbar-group">
        <button
          className="btn"
          disabled={!props.hasSelection}
          onClick={props.onCut}
          title="선택 구간을 잘라내고 빈 공간으로 남김 (Delete)"
        >
          ✂ 잘라내기
        </button>
        <button
          className="btn"
          disabled={!props.hasSelection}
          onClick={props.onDelete}
          title="선택 구간을 삭제하고 뒤쪽을 당겨서 이어붙임"
        >
          ⌫ 삭제
        </button>
        <button className="btn" disabled={!props.canSplit} onClick={props.onSplit} title="커서 위치에서 클립 분할 (⌘E)">
          ∥ 분할
        </button>
        <button className="btn" disabled={!props.hasSelection} onClick={props.onCopy} title="선택 구간 복사 (⌘C)">
          ⧉ 복사
        </button>
        <button className="btn" disabled={!props.canPaste} onClick={props.onPaste} title="커서 위치에 붙여넣기 (⌘V)">
          ⎘ 붙여넣기
        </button>
      </div>

      <div className="toolbar-group">
        <button className="btn" disabled={!props.hasSelection} onClick={props.onFadeIn} title="선택 구간 페이드 인">
          ◢ 페이드 인
        </button>
        <button className="btn" disabled={!props.hasSelection} onClick={props.onFadeOut} title="선택 구간 페이드 아웃">
          ◣ 페이드 아웃
        </button>
        <button className="btn" disabled={!props.hasSelection} onClick={props.onReverse} title="선택 구간 역재생 (거꾸로 뒤집기)">
          ⇄ 역재생
        </button>
        <button className="btn" onClick={props.onNormalize} title="전체 볼륨을 최대 피크 0dB에 맞춤">
          ⤒ 정규화
        </button>
      </div>

      <div className="toolbar-group">
        <label className="gain-label">
          볼륨
          <input
            type="range"
            min={-24}
            max={24}
            step={1}
            value={gainDb}
            onChange={(e) => setGainDb(Number(e.target.value))}
          />
          <span className="gain-value">{gainDb > 0 ? `+${gainDb}` : gainDb} dB</span>
        </label>
        <button
          className="btn"
          disabled={gainDb === 0}
          onClick={() => props.onGain(Math.pow(10, gainDb / 20))}
          title={props.hasSelection ? '선택 구간에 볼륨 적용' : '전체에 볼륨 적용'}
        >
          적용{props.hasSelection ? ' (선택)' : ' (전체)'}
        </button>
      </div>

      <div className="toolbar-group">
        <label className="gain-label" title="재생 속도(배속). 피치는 유지된다.">
          배속
          <input
            type="range"
            min={0.5}
            max={2}
            step={0.1}
            value={props.speed}
            onChange={(e) => props.onSpeedChange(Number(e.target.value))}
          />
          <span className="gain-value">{props.speed.toFixed(1)}x</span>
        </label>
        <button className="btn" disabled={props.speed === 1} onClick={() => props.onSpeedChange(1)} title="배속 초기화">
          초기화
        </button>
      </div>

      <div className="toolbar-group">
        <DropZone onFile={props.onLoadBgm} compact label="BGM" title="배경음악 보조 트랙 추가" />
        {props.bgmFileName && (
          <>
            <span className="file-name" title={props.bgmFileName}>
              {props.bgmFileName}
            </span>
            <label className="gain-label">
              볼륨
              <input
                type="range"
                min={-24}
                max={24}
                step={1}
                value={bgmGainDb}
                onChange={(e) => setBgmGainDb(Number(e.target.value))}
              />
              <span className="gain-value">{bgmGainDb > 0 ? `+${bgmGainDb}` : bgmGainDb} dB</span>
            </label>
            <button
              className="btn"
              disabled={bgmGainDb === 0}
              onClick={() => props.onBgmGain(Math.pow(10, bgmGainDb / 20))}
              title="BGM 볼륨 적용"
            >
              적용
            </button>
            <button className="btn" onClick={props.onRemoveBgm} title="BGM 트랙 제거">
              ✕ BGM 제거
            </button>
          </>
        )}
      </div>

      {props.hasVideo && (
        <div className="toolbar-group">
          <button className="btn" onClick={props.onRotate} title="화면 90도 회전 (프로젝트 전체에 적용)">
            ↻ 회전 {props.transform.rotation}°
          </button>
          <select
            className="bitrate-select"
            value={props.transform.crop}
            onChange={(e) => props.onCropChange(e.target.value as CropPreset)}
            title="화면 크롭 (프로젝트 전체에 적용)"
          >
            <option value="none">크롭 없음</option>
            <option value="square">1:1 정사각형</option>
            <option value="9:16">9:16 세로</option>
            <option value="16:9">16:9 가로</option>
          </select>
        </div>
      )}

      {props.hasVideo && (
        <div className="toolbar-group">
          <label className="gain-label" title="밝기">
            밝기
            <input
              type="range"
              min={-100}
              max={100}
              step={5}
              value={props.color.brightness}
              onChange={(e) => props.onColorChange({ ...props.color, brightness: Number(e.target.value) })}
            />
          </label>
          <label className="gain-label" title="대비">
            대비
            <input
              type="range"
              min={-100}
              max={100}
              step={5}
              value={props.color.contrast}
              onChange={(e) => props.onColorChange({ ...props.color, contrast: Number(e.target.value) })}
            />
          </label>
          <label className="gain-label" title="채도">
            채도
            <input
              type="range"
              min={-100}
              max={100}
              step={5}
              value={props.color.saturation}
              onChange={(e) => props.onColorChange({ ...props.color, saturation: Number(e.target.value) })}
            />
          </label>
          <button
            className="btn"
            onClick={() => props.onColorChange({ brightness: 0, contrast: 0, saturation: 0 })}
            title="색보정 초기화"
          >
            초기화
          </button>
          <label className="gain-label" title="인접한 클립 사이 경계를 크로스페이드로 자연스럽게 전환(고정 0.5초)">
            <input
              type="checkbox"
              checked={props.crossfade}
              onChange={(e) => props.onCrossfadeChange(e.target.checked)}
            />
            크로스페이드
          </label>
        </div>
      )}

      {props.hasVideo && (
        <div className="toolbar-group">
          <input
            className="overlay-input"
            type="text"
            placeholder="자막 텍스트"
            value={overlayText}
            onChange={(e) => setOverlayText(e.target.value)}
            title="선택 구간(없으면 커서~+2초)에 표시할 텍스트"
          />
          <button
            className="btn"
            disabled={!overlayText.trim()}
            onClick={() => {
              props.onAddOverlay(overlayText)
              setOverlayText('')
            }}
            title="자막 추가"
          >
            자막 추가
          </button>
          {props.overlays.map((o) => (
            <span key={o.id} className="overlay-chip" title={`${formatTime(o.start)} ~ ${formatTime(o.end)}`}>
              {o.text}
              <button className="overlay-chip-remove" onClick={() => props.onRemoveOverlay(o.id)} title="이 자막 삭제">
                ✕
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="toolbar-group toolbar-right">
        {props.hasVideo && (
          <button
            className="btn btn-primary"
            disabled={props.exporting}
            onClick={props.onExportVideo}
            title="편집한 오디오를 원본 화질 그대로의 영상에 합쳐 mp4로 저장"
          >
            {props.exporting ? '내보내는 중…' : 'MP4 저장'}
          </button>
        )}
        <button className="btn btn-primary" disabled={props.exporting} onClick={() => props.onExport('wav')}>
          WAV 저장
        </button>
        <select
          className="bitrate-select"
          value={kbps}
          onChange={(e) => setKbps(Number(e.target.value))}
          title="MP3 비트레이트"
        >
          <option value={128}>128k</option>
          <option value={192}>192k</option>
          <option value={320}>320k</option>
        </select>
        <button className="btn btn-primary" disabled={props.exporting} onClick={() => props.onExport('mp3', kbps)}>
          {props.exporting ? '인코딩 중…' : 'MP3 저장'}
        </button>
      </div>
    </div>
  )
}
