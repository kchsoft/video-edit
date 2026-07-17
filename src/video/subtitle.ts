import type { CSSProperties } from 'react'

/** 자막 v2 — 스타일/9구역 위치를 갖는 자막 항목. 프리뷰(DOM)와 내보내기(캔버스)가 같은 규칙으로 그린다. */

export type SubtitlePosition =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'middle-center'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'

export interface SubtitleStyle {
  /** SUBTITLE_FONTS의 key */
  font: string
  /** 화면 높이 대비 글자 크기 (%) */
  size: number
  color: string
  outline: boolean
  /** 반투명 배경 박스 */
  background: boolean
  position: SubtitlePosition
  /** 9구역 기준 미세조정 (화면 크기 대비 %) — 프리뷰에서 드래그로 조정 */
  offsetX: number
  offsetY: number
}

export interface Subtitle {
  id: number
  text: string
  start: number
  end: number
  style: SubtitleStyle
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  font: 'system',
  size: 6,
  color: '#ffffff',
  outline: true,
  background: false,
  position: 'bottom-center',
  offsetX: 0,
  offsetY: 0,
}

let nextSubtitleId = 1

export function makeSubtitle(text: string, start: number, end: number, style?: Partial<SubtitleStyle>): Subtitle {
  return { id: nextSubtitleId++, text, start, end, style: { ...DEFAULT_SUBTITLE_STYLE, ...style } }
}

export function subtitlesAt(subtitles: Subtitle[], t: number): Subtitle[] {
  return subtitles.filter((s) => t >= s.start && t < s.end)
}

/* ── 폰트 ─────────────────────────────────────────────
 * 전부 무료(OFL 또는 자체 무료 라이선스) 한글 폰트. 선택 시점에 지연 로딩한다. */

export interface SubtitleFont {
  key: string
  label: string
  family: string
  /** CSS(@font-face)를 로드한다. 번들에는 unicode-range 분할 서브셋이 포함돼 필요한 글리프만 받는다. */
  load: () => Promise<unknown>
}

export const SUBTITLE_FONTS: SubtitleFont[] = [
  { key: 'system', label: '시스템 기본', family: 'system-ui, sans-serif', load: () => Promise.resolve() },
  {
    key: 'pretendard',
    label: '프리텐다드',
    family: "'Pretendard Variable', sans-serif",
    load: () => import('pretendard/dist/web/variable/pretendardvariable-dynamic-subset.css'),
  },
  {
    key: 'black-han-sans',
    label: '검은고딕 (임팩트)',
    family: "'Black Han Sans', sans-serif",
    load: () => import('@fontsource/black-han-sans/index.css'),
  },
  {
    key: 'do-hyeon',
    label: '도현 (굵은 제목)',
    family: "'Do Hyeon', sans-serif",
    load: () => import('@fontsource/do-hyeon/index.css'),
  },
  {
    key: 'nanum-myeongjo',
    label: '나눔명조 (세리프)',
    family: "'Nanum Myeongjo', serif",
    load: () => import('@fontsource/nanum-myeongjo/index.css'),
  },
  { key: 'jua', label: '주아 (라운드)', family: "'Jua', sans-serif", load: () => import('@fontsource/jua/index.css') },
  {
    key: 'nanum-pen',
    label: '나눔손글씨 펜',
    family: "'Nanum Pen Script', cursive",
    load: () => import('@fontsource/nanum-pen-script/index.css'),
  },
]

export function fontFamily(key: string): string {
  return SUBTITLE_FONTS.find((f) => f.key === key)?.family ?? 'system-ui, sans-serif'
}

const loadedFonts = new Set<string>(['system'])

/** 자막에 쓰인 폰트의 @font-face 등록 + 해당 글리프 로드를 보장한다 (프리뷰/내보내기 공용). */
export async function ensureFontsLoaded(subtitles: Subtitle[]): Promise<void> {
  // 폰트가 새로 로드되면 글리프 폭이 바뀔 수 있으니 줄바꿈 캐시를 비운다
  wrapCache.clear()
  const keys = [...new Set(subtitles.map((s) => s.style.font))]
  for (const key of keys) {
    const font = SUBTITLE_FONTS.find((f) => f.key === key)
    if (!font || loadedFonts.has(key)) continue
    await font.load()
    loadedFonts.add(key)
  }
  // 실제 사용할 글리프가 준비될 때까지 대기 (unicode-range 서브셋은 텍스트별로 로드됨)
  await Promise.all(
    subtitles.map((s) => document.fonts.load(`700 32px ${fontFamily(s.style.font)}`, s.text).catch(() => {})),
  )
}

export function loadFont(key: string): Promise<void> {
  const font = SUBTITLE_FONTS.find((f) => f.key === key)
  if (!font || loadedFonts.has(key)) return Promise.resolve()
  loadedFonts.add(key)
  return font.load().then(() => undefined)
}

/* ── 배치 계산 (프리뷰 CSS와 캔버스가 동일 규칙 공유) ── */

const MARGIN = 4 // 화면 크기 대비 % 여백

export function anchorFor(position: SubtitlePosition): { h: 'left' | 'center' | 'right'; v: 'top' | 'middle' | 'bottom' } {
  const [v, h] = position.split('-') as ['top' | 'middle' | 'bottom', 'left' | 'center' | 'right']
  return { h, v }
}

/** 프리뷰 DOM 오버레이용 CSS. 프레임 크기(px) 기준. */
export function subtitleCss(style: SubtitleStyle, frameW: number, frameH: number): CSSProperties {
  const { h, v } = anchorFor(style.position)
  const fontSize = (style.size / 100) * frameH
  const css: CSSProperties = {
    position: 'absolute',
    maxWidth: '92%',
    fontFamily: fontFamily(style.font),
    fontWeight: 700,
    fontSize,
    lineHeight: 1.3,
    color: style.color,
    whiteSpace: 'pre-wrap',
    // 공백 없는 긴 토큰(URL 등)도 캔버스 내보내기(wrapLines의 글자 단위 폴백)와 같게 줄바꿈되도록
    overflowWrap: 'break-word',
    textAlign: h === 'left' ? 'left' : h === 'right' ? 'right' : 'center',
    pointerEvents: 'auto',
    cursor: 'grab',
  }
  if (style.outline) {
    const w = Math.max(1, fontSize * 0.06)
    css.WebkitTextStroke = undefined
    css.textShadow = `-${w}px -${w}px 0 rgba(0,0,0,.85), ${w}px -${w}px 0 rgba(0,0,0,.85), -${w}px ${w}px 0 rgba(0,0,0,.85), ${w}px ${w}px 0 rgba(0,0,0,.85)`
  }
  if (style.background) {
    css.background = 'rgba(0,0,0,0.55)'
    css.padding = `${fontSize * 0.15}px ${fontSize * 0.4}px`
    css.borderRadius = fontSize * 0.15
  }
  const ox = (style.offsetX / 100) * frameW
  const oy = (style.offsetY / 100) * frameH
  const mx = (MARGIN / 100) * frameW
  const my = (MARGIN / 100) * frameH
  if (h === 'left') css.left = mx + ox
  else if (h === 'right') css.right = mx - ox
  else {
    css.left = `calc(50% + ${ox}px)`
    css.transform = 'translateX(-50%)'
  }
  if (v === 'top') css.top = my + oy
  else if (v === 'bottom') css.bottom = my - oy
  else {
    css.top = `calc(50% + ${oy}px)`
    css.transform = (css.transform ? css.transform + ' ' : '') + 'translateY(-50%)'
  }
  return css
}

/** 프리뷰 DOM(max-width 92%, pre-wrap)과 같은 폭에서 줄바꿈되도록 텍스트를 캔버스 기준으로 감싼다.
 *  공백 단위로 채우고, 한 단어(공백 없는 한국어 문장 등)가 폭을 넘으면 글자 단위로 쪼갠다. */
function wrapLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  maxW: number,
): string[] {
  const result: string[] = []
  for (const raw of text.split('\n')) {
    if (ctx.measureText(raw).width <= maxW) {
      result.push(raw)
      continue
    }
    let cur = ''
    const flush = () => {
      if (cur) {
        result.push(cur)
        cur = ''
      }
    }
    for (const word of raw.split(' ')) {
      const candidate = cur ? `${cur} ${word}` : word
      if (ctx.measureText(candidate).width <= maxW) {
        cur = candidate
      } else if (ctx.measureText(word).width > maxW) {
        flush()
        for (const ch of word) {
          if (cur && ctx.measureText(cur + ch).width > maxW) {
            result.push(cur)
            cur = ch
          } else {
            cur += ch
          }
        }
      } else {
        flush()
        cur = word
      }
    }
    flush()
  }
  // 전부 공백뿐인 초과 폭 라인 등에서 빈 배열이 되면 이후 Math.max(...widths)가 -Infinity가 되므로 막는다
  if (result.length === 0) result.push('')
  return result
}

// 줄바꿈 결과 캐시 — drawSubtitles는 내보내기 프레임마다 불리므로, 같은 (폰트|폭|텍스트)의
// measureText 반복을 자막당 1회로 줄인다. 폰트 로드 시(ensureFontsLoaded) 비운다.
const wrapCache = new Map<string, { lines: string[]; widths: number[] }>()

function wrappedLines(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  maxW: number,
): { lines: string[]; widths: number[] } {
  const key = `${ctx.font}|${maxW}|${text}`
  const hit = wrapCache.get(key)
  if (hit) return hit
  const lines = wrapLines(ctx, text, maxW)
  const entry = { lines, widths: lines.map((line) => ctx.measureText(line).width) }
  if (wrapCache.size > 300) wrapCache.clear()
  wrapCache.set(key, entry)
  return entry
}

/** 내보내기 프레임(캔버스)에 t 시점의 자막들을 그린다. */
export function drawSubtitles(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  subtitles: Subtitle[],
  t: number,
  width: number,
  height: number,
) {
  for (const sub of subtitlesAt(subtitles, t)) {
    const style = sub.style
    const fontSize = Math.round((style.size / 100) * height)
    const lineHeight = fontSize * 1.3
    ctx.font = `700 ${fontSize}px ${fontFamily(style.font)}`
    ctx.textBaseline = 'top'

    // 프리뷰 DOM은 border-box(max-width 92%에 패딩 포함)라, 배경 박스가 있으면 실질 텍스트 폭이 좁아진다
    const maxW = width * 0.92 - (style.background ? 2 * fontSize * 0.4 : 0)
    const { lines, widths } = wrappedLines(ctx, sub.text, maxW)
    const blockW = Math.max(...widths)
    const blockH = lines.length * lineHeight

    const { h, v } = anchorFor(style.position)
    const mx = (MARGIN / 100) * width
    const my = (MARGIN / 100) * height
    const ox = (style.offsetX / 100) * width
    const oy = (style.offsetY / 100) * height

    let x0: number
    if (h === 'left') x0 = mx + ox
    else if (h === 'right') x0 = width - mx - blockW + ox
    else x0 = (width - blockW) / 2 + ox

    let y0: number
    if (v === 'top') y0 = my + oy
    else if (v === 'bottom') y0 = height - my - blockH + oy
    else y0 = (height - blockH) / 2 + oy

    if (style.background) {
      const padX = fontSize * 0.4
      const padY = fontSize * 0.15
      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      ctx.beginPath()
      ctx.roundRect(x0 - padX, y0 - padY, blockW + padX * 2, blockH + padY * 2, fontSize * 0.15)
      ctx.fill()
    }

    for (let i = 0; i < lines.length; i++) {
      const lineX = h === 'left' ? x0 : h === 'right' ? x0 + blockW - widths[i] : x0 + (blockW - widths[i]) / 2
      const lineY = y0 + i * lineHeight + (lineHeight - fontSize) / 2
      if (style.outline) {
        ctx.lineWidth = Math.max(2, fontSize * 0.12)
        ctx.strokeStyle = 'rgba(0,0,0,0.85)'
        ctx.lineJoin = 'round'
        ctx.strokeText(lines[i], lineX, lineY)
      }
      ctx.fillStyle = style.color
      ctx.fillText(lines[i], lineX, lineY)
    }
  }
}
