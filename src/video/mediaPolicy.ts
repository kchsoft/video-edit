/** 기본 타임라인은 단일 미디어 종류만 허용한다. 오디오는 영상 프로젝트의 BGM 트랙으로 추가한다. */
export function mediaAdditionError(projectHasVideo: boolean, addedHasVideo: boolean): string | null {
  if (projectHasVideo === addedHasVideo) return null
  if (projectHasVideo) return '오디오 파일은 기본 타임라인이 아니라 우측 속성 패널의 BGM 영역에서 추가해 주세요.'
  return '오디오 프로젝트에 영상은 이어 붙일 수 없습니다. 홈에서 새 프로젝트를 만들고 영상을 열어 주세요.'
}

/** canDecode 실패를 오디오 파일로 오인하지 않도록 MIME과 지원 확장자로 영상 의도를 판별한다. */
export function looksLikeVideoFile(name: string, type: string): boolean {
  return type.toLowerCase().startsWith('video/') || /\.(mp4|mov|webm)$/i.test(name)
}
