import assert from 'node:assert/strict'
import test from 'node:test'
import { looksLikeVideoFile, mediaAdditionError } from '../src/video/mediaPolicy.ts'

test('영상 프로젝트의 기본 타임라인에 오디오 파일을 추가하지 못하게 안내한다', () => {
  assert.match(mediaAdditionError(true, false) ?? '', /BGM/)
})

test('오디오 프로젝트에 영상을 추가해 비디오 정보가 조용히 버려지는 것을 막는다', () => {
  assert.match(mediaAdditionError(false, true) ?? '', /새 프로젝트/)
})

test('같은 미디어 종류끼리는 이어 붙일 수 있다', () => {
  assert.equal(mediaAdditionError(true, true), null)
  assert.equal(mediaAdditionError(false, false), null)
})

test('MIME이 비어 있어도 지원 영상 확장자를 영상으로 식별한다', () => {
  assert.equal(looksLikeVideoFile('camera.MOV', ''), true)
  assert.equal(looksLikeVideoFile('song.m4a', 'audio/mp4'), false)
})
