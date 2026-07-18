import { unzipSync, zipSync } from 'fflate'
import { clipEnd, makeClip, type Clip, type ClipProps, type Transition, type VideoRange } from '../audio/timeline'
import { encodeWav } from '../audio/encodeWav'
import { getAudioContext } from '../audio/decode'
import type { ProjectSpec } from '../video/remux'
import { makeSubtitle, type Subtitle, type SubtitleStyle } from '../video/subtitle'
import { makeImageOverlay, type ImageOverlay } from '../video/imageOverlay'
import { enqueueByKey } from './asyncQueue'

/**
 * 프로젝트 저장소 (OPFS).
 *
 * projects/{id}/
 *   meta.json     — 이름/규격/클립 배치/속성 등 편집 상태
 *   media-{n}     — 원본 동영상 파일 (불변, 한 번만 기록)
 *   audio-{key}.wav — 클립별 오디오 PCM (16-bit WAV). 파괴적 편집으로 버퍼가 바뀔 때만 새로 기록
 *   bgm.wav       — BGM 버퍼
 *   thumb.png     — 홈 카드 썸네일
 */

// TS 내장 lib에 아직 없는 OPFS 디렉토리 반복자 (Chrome/Safari 최신은 모두 지원)
declare global {
  interface FileSystemDirectoryHandle {
    keys(): AsyncIterableIterator<string>
    entries(): AsyncIterableIterator<[string, FileSystemHandle]>
  }
}

/** 가사 영상용 배경 (오디오 프로젝트 전용) */
export type ProjectBackground =
  | { type: 'color'; color: string }
  | { type: 'image'; file: File; fit: 'cover' | 'contain' }

export interface ProjectSnapshot {
  name: string
  spec: ProjectSpec | null
  subtitles: Subtitle[]
  images: ImageOverlay[]
  background: ProjectBackground | null
  bgm: { buffer: AudioBuffer; fileName: string } | null
  clips: Clip[]
  videoFiles: File[]
}

export interface ProjectListItem {
  id: string
  name: string
  updatedAt: number
  size: number
  hasVideo: boolean
  thumb: Blob | null
}

interface MetaJson {
  version: 1 | 2 | 3
  name: string
  updatedAt: number
  spec: ProjectSpec | null
  /** v2까지의 전역 크로스페이드 — v3에서 클립별 outTransition으로 이관 */
  crossfade?: boolean
  /** v1 시절 자막(스타일 없음). v2부터는 subtitles 사용 */
  overlays?: { text: string; start: number; end: number }[]
  subtitles?: { text: string; start: number; end: number; style: SubtitleStyle }[]
  /** v3: 이미지 오버레이 배치 (파일은 image-{n}) */
  images?: { x: number; y: number; width: number; opacity: number }[]
  background?: { type: 'color'; color: string } | { type: 'image'; fit: 'cover' | 'contain' } | null
  bgm: { fileName: string } | null
  clips: { start: number; videoRange?: VideoRange; props?: ClipProps; outTransition?: Transition; audioKey: string }[]
  videoFiles: { name: string; type: string }[]
}

// 이 세션에서 이미 OPFS에 기록한 버퍼/파일 추적 — 변경된 것만 다시 쓴다.
const bufferKeys = new WeakMap<AudioBuffer, string>()
const persistedFiles = new WeakSet<File>()
// 이미지 오버레이는 인덱스 기반 파일명(image-{n})이라, 삭제로 인덱스가 밀리면 같은 파일이라도 다시 기록해야 한다.
const persistedImageNames = new WeakMap<File, string>()

async function projectsRoot(): Promise<FileSystemDirectoryHandle> {
  const root = await navigator.storage.getDirectory()
  return root.getDirectoryHandle('projects', { create: true })
}

async function projectDir(id: string, create = false): Promise<FileSystemDirectoryHandle> {
  const root = await projectsRoot()
  return root.getDirectoryHandle(id, { create })
}

async function writeFile(dir: FileSystemDirectoryHandle, name: string, data: Blob | string): Promise<void> {
  const handle = await dir.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  await writable.write(data)
  await writable.close()
}

async function readFile(dir: FileSystemDirectoryHandle, name: string): Promise<File> {
  const handle = await dir.getFileHandle(name)
  return handle.getFile()
}

async function exists(dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name)
    return true
  } catch {
    return false
  }
}

function quotaError(e: unknown): never {
  if (e instanceof DOMException && e.name === 'QuotaExceededError') {
    throw new Error('브라우저 저장 공간이 부족해요. 홈에서 안 쓰는 프로젝트를 정리해 주세요.')
  }
  throw e
}

export function newProjectId(): string {
  return crypto.randomUUID()
}

/** 실제 OPFS 쓰기. 동일 프로젝트에서 동시에 실행되지 않도록 saveProject가 직렬화한다. */
async function saveProjectNow(id: string, snap: ProjectSnapshot, thumb?: Blob | null): Promise<void> {
  try {
    const dir = await projectDir(id, true)

    // 원본 동영상 (불변 — 없을 때만 기록)
    for (let i = 0; i < snap.videoFiles.length; i++) {
      const file = snap.videoFiles[i]
      if (persistedFiles.has(file) && (await exists(dir, `media-${i}`))) continue
      await writeFile(dir, `media-${i}`, file)
      persistedFiles.add(file)
    }

    // 클립 오디오 — 버퍼 객체가 바뀐 것만 새 키로 기록
    const clipEntries: MetaJson['clips'] = []
    for (const clip of snap.clips) {
      let key = bufferKeys.get(clip.buffer)
      if (!key) {
        key = crypto.randomUUID()
        await writeFile(dir, `audio-${key}.wav`, encodeWav(clip.buffer))
        bufferKeys.set(clip.buffer, key)
      }
      clipEntries.push({
        start: clip.start,
        videoRange: clip.videoRange,
        props: clip.props,
        outTransition: clip.outTransition,
        audioKey: key,
      })
    }

    if (snap.bgm) {
      let key = bufferKeys.get(snap.bgm.buffer)
      if (!key) {
        key = 'bgm-' + crypto.randomUUID()
        await writeFile(dir, 'bgm.wav', encodeWav(snap.bgm.buffer))
        bufferKeys.set(snap.bgm.buffer, key)
      }
    }

    if (thumb) await writeFile(dir, 'thumb.png', thumb)

    for (let i = 0; i < snap.images.length; i++) {
      const img = snap.images[i].file
      const name = `image-${i}`
      if (persistedImageNames.get(img) === name && (await exists(dir, name))) continue
      await writeFile(dir, name, img)
      persistedImageNames.set(img, name)
    }

    if (snap.background?.type === 'image') {
      const bg = snap.background.file
      if (!persistedFiles.has(bg) || !(await exists(dir, 'bg-image'))) {
        await writeFile(dir, 'bg-image', bg)
        persistedFiles.add(bg)
      }
    }

    const meta: MetaJson = {
      version: 3,
      name: snap.name,
      updatedAt: Date.now(),
      spec: snap.spec,
      subtitles: snap.subtitles.map((s) => ({ text: s.text, start: s.start, end: s.end, style: s.style })),
      images: snap.images.map((i) => ({ x: i.x, y: i.y, width: i.width, opacity: i.opacity })),
      background:
        snap.background?.type === 'image'
          ? { type: 'image', fit: snap.background.fit }
          : snap.background ?? null,
      bgm: snap.bgm ? { fileName: snap.bgm.fileName } : null,
      clips: clipEntries,
      videoFiles: snap.videoFiles.map((f) => ({ name: f.name, type: f.type })),
    }
    await writeFile(dir, 'meta.json', JSON.stringify(meta))

    // 더 이상 참조되지 않는 클립 오디오/이미지 정리
    const referenced = new Set(clipEntries.map((c) => `audio-${c.audioKey}.wav`))
    for await (const name of dir.keys()) {
      if (name.startsWith('audio-') && !referenced.has(name)) {
        await dir.removeEntry(name).catch(() => {})
      }
      if (name.startsWith('image-') && Number(name.slice('image-'.length)) >= snap.images.length) {
        await dir.removeEntry(name).catch(() => {})
      }
    }
  } catch (e) {
    quotaError(e)
  }
}

/** 현재 편집 상태를 저장한다. 같은 프로젝트의 저장은 순서대로 실행해 과거 스냅샷의 역덮어쓰기를 막는다. */
export function saveProject(id: string, snap: ProjectSnapshot, thumb?: Blob | null): Promise<void> {
  return enqueueByKey(id, () => saveProjectNow(id, snap, thumb))
}

/** 저장된 프로젝트를 편집 가능한 상태로 복원한다. */
export async function loadProject(id: string): Promise<ProjectSnapshot> {
  const dir = await projectDir(id)
  const meta: MetaJson = JSON.parse(await (await readFile(dir, 'meta.json')).text())

  const videoFiles: File[] = []
  for (let i = 0; i < meta.videoFiles.length; i++) {
    const stored = await readFile(dir, `media-${i}`)
    const file = new File([stored], meta.videoFiles[i].name, { type: meta.videoFiles[i].type })
    persistedFiles.add(file)
    videoFiles.push(file)
  }

  const ctx = getAudioContext()
  const decoded = new Map<string, AudioBuffer>()
  const clips: Clip[] = []
  for (const entry of meta.clips) {
    let buffer = decoded.get(entry.audioKey)
    if (!buffer) {
      const wav = await readFile(dir, `audio-${entry.audioKey}.wav`)
      buffer = await ctx.decodeAudioData(await wav.arrayBuffer())
      decoded.set(entry.audioKey, buffer)
      bufferKeys.set(buffer, entry.audioKey)
    }
    clips.push(makeClip(buffer, entry.start, entry.videoRange, entry.props, entry.outTransition))
  }

  // v2 이하: 전역 크로스페이드를 인접 경계의 디졸브 전환으로 이관
  if (meta.crossfade) {
    const sorted = [...clips].sort((a, b) => a.start - b.start)
    for (let i = 0; i < sorted.length - 1; i++) {
      if (Math.abs(sorted[i + 1].start - clipEnd(sorted[i])) < 1e-3) {
        sorted[i].outTransition = { type: 'dissolve', duration: 0.5 }
      }
    }
  }

  let bgm: ProjectSnapshot['bgm'] = null
  if (meta.bgm) {
    const wav = await readFile(dir, 'bgm.wav')
    const buffer = await ctx.decodeAudioData(await wav.arrayBuffer())
    bufferKeys.set(buffer, 'bgm-loaded')
    bgm = { buffer, fileName: meta.bgm.fileName }
  }

  // 자막은 id 카운터 충돌을 피해 새로 발급한다 (v1 overlays는 기본 스타일로 승격)
  const subtitles: Subtitle[] = (
    meta.subtitles ?? meta.overlays?.map((o) => ({ ...o, style: undefined })) ?? []
  ).map((sub) => makeSubtitle(sub.text, sub.start, sub.end, sub.style))

  let background: ProjectBackground | null = null
  if (meta.background?.type === 'color') background = meta.background
  else if (meta.background?.type === 'image') {
    const stored = await readFile(dir, 'bg-image')
    const file = new File([stored], 'background', { type: stored.type })
    persistedFiles.add(file)
    background = { type: 'image', file, fit: meta.background.fit }
  }

  const images: ImageOverlay[] = []
  for (let i = 0; i < (meta.images?.length ?? 0); i++) {
    const stored = await readFile(dir, `image-${i}`)
    const file = new File([stored], `image-${i}`, { type: stored.type })
    persistedImageNames.set(file, `image-${i}`)
    images.push({ ...makeImageOverlay(file), ...meta.images![i] })
  }

  return {
    name: meta.name,
    spec: meta.spec,
    subtitles,
    images,
    background,
    bgm,
    clips,
    videoFiles,
  }
}

export async function listProjects(): Promise<ProjectListItem[]> {
  const root = await projectsRoot()
  const items: ProjectListItem[] = []
  for await (const [id, handle] of root.entries()) {
    if (handle.kind !== 'directory') continue
    const dir = handle as FileSystemDirectoryHandle
    try {
      const meta: MetaJson = JSON.parse(await (await readFile(dir, 'meta.json')).text())
      let size = 0
      for await (const [, entry] of dir.entries()) {
        if (entry.kind === 'file') size += (await (entry as FileSystemFileHandle).getFile()).size
      }
      const thumb = (await exists(dir, 'thumb.png')) ? await readFile(dir, 'thumb.png') : null
      items.push({ id, name: meta.name, updatedAt: meta.updatedAt, size, hasVideo: meta.videoFiles.length > 0, thumb })
    } catch {
      // meta가 깨진 디렉토리는 목록에서 제외 (첫 저장 전 중단된 프로젝트 등)
    }
  }
  return items.sort((a, b) => b.updatedAt - a.updatedAt)
}

export async function deleteProject(id: string): Promise<void> {
  const root = await projectsRoot()
  await root.removeEntry(id, { recursive: true })
}

export async function renameProject(id: string, name: string): Promise<void> {
  const dir = await projectDir(id)
  const meta: MetaJson = JSON.parse(await (await readFile(dir, 'meta.json')).text())
  meta.name = name
  meta.updatedAt = Date.now()
  await writeFile(dir, 'meta.json', JSON.stringify(meta))
}

/** 프로젝트 전체(미디어 포함)를 단일 zip으로 묶는다. 미디어는 이미 압축돼 있어 무압축 보관. */
export async function exportProjectZip(id: string): Promise<Blob> {
  const dir = await projectDir(id)
  const entries: Record<string, Uint8Array> = {}
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind !== 'file') continue
    const file = await (handle as FileSystemFileHandle).getFile()
    entries[name] = new Uint8Array(await file.arrayBuffer())
  }
  const zipped = zipSync(entries, { level: 0 })
  return new Blob([zipped], { type: 'application/zip' })
}

/** 프로젝트 zip을 새 프로젝트로 가져온다. 새 id를 반환한다. */
export async function importProjectZip(file: File): Promise<string> {
  const entries = unzipSync(new Uint8Array(await file.arrayBuffer()))
  const metaBytes = entries['meta.json']
  if (!metaBytes) throw new Error('프로젝트 파일이 아니에요. 이 앱에서 내보낸 zip 파일인지 확인해 주세요.')
  JSON.parse(new TextDecoder().decode(metaBytes)) // 형식 검증

  const id = newProjectId()
  try {
    const dir = await projectDir(id, true)
    for (const [name, bytes] of Object.entries(entries)) {
      if (name.endsWith('/')) continue
      await writeFile(dir, name, new Blob([bytes.slice()]))
    }
    return id
  } catch (e) {
    quotaError(e)
  }
}

/** 프로젝트가 존재하는지 (라우팅 가드용) */
export async function projectExists(id: string): Promise<boolean> {
  try {
    const dir = await projectDir(id)
    await dir.getFileHandle('meta.json')
    return true
  } catch {
    return false
  }
}
