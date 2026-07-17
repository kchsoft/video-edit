import { useState } from 'react'
import { Button } from '../ui'
import { DropZone } from './DropZone'

interface Props {
  fileName: string
  hasSelection: boolean
  canUndo: boolean
  canRedo: boolean
  canSplit: boolean
  canPaste: boolean
  snap: boolean
  onToggleSnap: () => void
  onShowShortcuts: () => void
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
}

/** 타임라인 바로 위의 도구 미니바. 대상별 설정(색/속도 등)은 우측 속성 패널이 담당한다. */
export function TimelineBar(props: Props) {
  const [gainDb, setGainDb] = useState(0)

  return (
    <div className="toolbar timeline-bar">
      <div className="toolbar-group">
        <DropZone onFile={props.onFile} compact label="열기" title="새 파일 열기 (현재 작업 대체)" />
        <DropZone onFile={props.onAddFile} compact label="＋ 추가" title="타임라인 끝에 다른 파일 추가" />
        <span className="file-name" title={props.fileName}>
          {props.fileName}
        </span>
      </div>

      <div className="toolbar-group">
        <Button disabled={!props.canUndo} onClick={props.onUndo} title="실행 취소 (⌘Z)">
          ↩
        </Button>
        <Button disabled={!props.canRedo} onClick={props.onRedo} title="다시 실행 (⇧⌘Z)">
          ↪
        </Button>
        <Button
          toggled={props.snap}
          onClick={props.onToggleSnap}
          aria-pressed={props.snap}
          title="드래그할 때 클립·자막 경계에 자석처럼 붙이기 (S)"
        >
          🧲 스냅
        </Button>
      </div>

      <div className="toolbar-group">
        <Button disabled={!props.hasSelection} onClick={props.onCut} title="선택 구간을 잘라내고 빈 공간으로 남김 (Delete)">
          ✂ 잘라내기
        </Button>
        <Button disabled={!props.hasSelection} onClick={props.onDelete} title="선택 구간을 삭제하고 뒤쪽을 당겨서 이어붙임">
          ⌫ 삭제
        </Button>
        <Button disabled={!props.canSplit} onClick={props.onSplit} title="커서 위치에서 클립 분할 (⌘E)">
          ∥ 분할
        </Button>
        <Button disabled={!props.hasSelection} onClick={props.onCopy} title="선택 구간 복사 (⌘C)">
          ⧉
        </Button>
        <Button disabled={!props.canPaste} onClick={props.onPaste} title="커서 위치에 붙여넣기 (⌘V)">
          ⎘
        </Button>
      </div>

      <div className="toolbar-group">
        <Button disabled={!props.hasSelection} onClick={props.onFadeIn} title="선택 구간 페이드 인">
          ◢
        </Button>
        <Button disabled={!props.hasSelection} onClick={props.onFadeOut} title="선택 구간 페이드 아웃">
          ◣
        </Button>
        <Button disabled={!props.hasSelection} onClick={props.onReverse} title="선택 구간 역재생 (거꾸로 뒤집기)">
          ⇄
        </Button>
        <Button onClick={props.onNormalize} title="전체 볼륨을 최대 피크 0dB에 맞춤">
          ⤒ 정규화
        </Button>
      </div>

      <div className="toolbar-group toolbar-right">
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
        <Button
          disabled={gainDb === 0}
          onClick={() => {
            // 적용은 버퍼에 파괴적으로 반영되므로, 중복 적용을 막기 위해 슬라이더를 0으로 되돌린다
            props.onGain(Math.pow(10, gainDb / 20))
            setGainDb(0)
          }}
          title={props.hasSelection ? '선택 구간에 볼륨 적용' : '전체에 볼륨 적용'}
        >
          적용{props.hasSelection ? ' (선택)' : ' (전체)'}
        </Button>
        <Button variant="ghost" onClick={props.onShowShortcuts} title="단축키 도움말 (?)" aria-label="단축키 도움말">
          ⌨
        </Button>
      </div>
    </div>
  )
}
