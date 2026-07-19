import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '../ui'

export interface CoachStep {
  /** 스포트라이트 대상. 쉼표로 여러 셀렉터를 주면 합집합 영역을 비춘다. */
  target: string
  title: string
  body: string
}

const TOUR_KEY = 've-coach-tour-v1'

export function isTourDone(): boolean {
  try {
    return localStorage.getItem(TOUR_KEY) === '1'
  } catch {
    return true
  }
}

export function markTourDone(): void {
  try {
    localStorage.setItem(TOUR_KEY, '1')
  } catch {
    // 저장 불가 환경이면 세션 내에서만 안 보이면 된다
  }
}

/** 첫 편집기 진입 투어 4단계 (uiux기획 §4-1) */
export const COACH_STEPS: CoachStep[] = [
  {
    target: '.editor-stage',
    title: '① 프리뷰',
    body: '편집 결과를 여기서 바로 확인해요. 자막과 로고 이미지는 화면에서 직접 끌어서 옮길 수 있어요.',
  },
  {
    target: '.timeline-bar, .waveform',
    title: '② 타임라인',
    body: '아래 타임라인에서 자르고 붙여요. [＋ 추가]로 영상·음악을 이어 붙이고, 클립은 위쪽 파란 손잡이를 끌어 옮겨요.',
  },
  {
    target: '.inspector',
    title: '③ 속성 패널',
    body: '무엇을 선택했는지에 따라 이 패널이 바뀌어요. 클립은 색·배속, 자막은 글꼴·스타일을 여기서 조절해요.',
  },
  {
    target: '.header-actions',
    title: '④ 내보내기',
    body: '다 만들었으면 여기! 유튜브(16:9)·쇼츠(9:16) 영상이나 음원(MP3/WAV)으로 저장할 수 있어요.',
  },
]

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

/** 셀렉터(쉼표로 복수 가능)에 걸리는 요소들의 합집합 사각형 */
function measure(target: string): Rect | null {
  const els = document.querySelectorAll(target)
  if (els.length === 0) return null
  let l = Infinity
  let t = Infinity
  let r = -Infinity
  let b = -Infinity
  els.forEach((el) => {
    const rect = el.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0) return
    l = Math.min(l, rect.left)
    t = Math.min(t, rect.top)
    r = Math.max(r, rect.right)
    b = Math.max(b, rect.bottom)
  })
  if (!isFinite(l)) return null
  return { left: l, top: t, width: r - l, height: b - t }
}

interface Props {
  steps: CoachStep[]
  /** 완료·건너뛰기 공통 — 재표시 방지는 호출부가 처리한다 */
  onFinish: () => void
}

/** 코치마크 투어: 대상 요소를 스포트라이트로 비추고 안내 카드를 띄운다. */
export function CoachMarks({ steps, onFinish }: Props) {
  // 화면에 실제로 존재하는 대상만 단계로 삼는다 (예: 가사 모드로 패널이 없을 때)
  const activeSteps = useMemo(() => steps.filter((s) => measure(s.target) !== null), [steps])
  const [idx, setIdx] = useState(0)
  const [rect, setRect] = useState<Rect | null>(() => (activeSteps[0] ? measure(activeSteps[0].target) : null))

  const step = activeSteps[idx]
  const last = idx === activeSteps.length - 1

  useEffect(() => {
    if (!step) return
    const update = () => setRect(measure(step.target))
    // 모바일 세로 스택에서는 대상이 화면 밖일 수 있으니 먼저 보이게 스크롤한다
    document.querySelector(step.target.split(',')[0].trim())?.scrollIntoView({ block: 'nearest' })
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [step])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onFinish()
      } else if (e.key === 'Enter' || e.key === 'ArrowRight') {
        e.stopPropagation()
        setIdx((i) => {
          if (i >= activeSteps.length - 1) {
            onFinish()
            return i
          }
          return i + 1
        })
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [activeSteps.length, onFinish])

  // 비출 대상이 없으면 투어를 조용히 끝낸다 (렌더 중 부수효과 방지)
  const missing = !step || !rect
  useEffect(() => {
    if (missing) onFinish()
  }, [missing, onFinish])
  if (!step || !rect) return null

  const PAD = 8
  const spot = {
    left: rect.left - PAD,
    top: rect.top - PAD,
    width: rect.width + PAD * 2,
    height: rect.height + PAD * 2,
  }

  // 카드 위치: 대상 아래가 기본, 화면 아래로 넘치면 위로
  const CARD_W = 320
  const CARD_H = 170
  const below = spot.top + spot.height + 12
  const cardTop = below + CARD_H < window.innerHeight ? below : Math.max(12, spot.top - CARD_H - 12)
  const cardLeft = Math.max(12, Math.min(window.innerWidth - CARD_W - 12, spot.left + spot.width / 2 - CARD_W / 2))

  return createPortal(
    <div className="coach-overlay" role="dialog" aria-modal="true" aria-label="사용법 안내">
      <div
        className="coach-spotlight"
        style={{ left: spot.left, top: spot.top, width: spot.width, height: spot.height }}
      />
      <div className="coach-card" style={{ left: cardLeft, top: cardTop, width: CARD_W }}>
        <div className="coach-title">{step.title}</div>
        <div className="coach-body">{step.body}</div>
        <div className="coach-footer">
          <span className="coach-progress">
            {idx + 1} / {activeSteps.length}
          </span>
          <div className="coach-actions">
            <Button variant="ghost" onClick={onFinish}>
              건너뛰기
            </Button>
            <Button variant="primary" onClick={() => (last ? onFinish() : setIdx(idx + 1))}>
              {last ? '시작하기!' : '다음 →'}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}
