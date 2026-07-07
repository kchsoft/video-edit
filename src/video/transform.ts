export type CropPreset = 'none' | 'square' | '9:16' | '16:9'

/** 프로젝트 전체에 한 번 적용되는 화면 변형(회전/크롭). 클립별 개별 설정은 지원하지 않는다. */
export interface VideoTransform {
  rotation: 0 | 90 | 180 | 270
  crop: CropPreset
}

export const DEFAULT_TRANSFORM: VideoTransform = { rotation: 0, crop: 'none' }

export function isDefaultTransform(t: VideoTransform): boolean {
  return t.rotation === 0 && t.crop === 'none'
}

const CROP_ASPECT: Record<Exclude<CropPreset, 'none'>, number> = {
  square: 1,
  '9:16': 9 / 16,
  '16:9': 16 / 9,
}

/** 회전과 크롭 프리셋을 적용한 뒤의 목표 해상도를 계산한다(원본 해상도 기준 회전 후 중앙 크롭). */
export function targetDimensions(srcWidth: number, srcHeight: number, t: VideoTransform): { width: number; height: number } {
  const rotated = t.rotation === 90 || t.rotation === 270
  const w = rotated ? srcHeight : srcWidth
  const h = rotated ? srcWidth : srcHeight
  if (t.crop === 'none') return { width: even(w), height: even(h) }

  const targetAspect = CROP_ASPECT[t.crop]
  if (w / h > targetAspect) {
    return { width: even(h * targetAspect), height: even(h) }
  }
  return { width: even(w), height: even(w / targetAspect) }
}

function even(n: number): number {
  const r = Math.round(n)
  return r % 2 === 0 ? r : r - 1
}
