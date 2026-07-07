/** 프로젝트 전체에 적용되는 기본 색보정. 각 값은 -100~100, 0이 기본값. */
export interface ColorAdjust {
  brightness: number
  contrast: number
  saturation: number
}

export const DEFAULT_COLOR: ColorAdjust = { brightness: 0, contrast: 0, saturation: 0 }

export function isDefaultColor(c: ColorAdjust): boolean {
  return c.brightness === 0 && c.contrast === 0 && c.saturation === 0
}

/** CSS/Canvas filter 문자열로 변환한다. 미리보기(video 엘리먼트)와 내보내기(canvas) 양쪽에 그대로 쓴다. */
export function toCssFilter(c: ColorAdjust): string {
  if (isDefaultColor(c)) return 'none'
  const b = 1 + c.brightness / 100
  const k = 1 + c.contrast / 100
  const s = 1 + c.saturation / 100
  return `brightness(${b}) contrast(${k}) saturate(${s})`
}
