import assert from 'node:assert/strict'
import test from 'node:test'
import { retainResources } from '../src/video/resourceMap.ts'

test('사라진 클립의 썸네일만 닫고 Map에서 제거한다', () => {
  const closed: number[] = []
  const resources = new Map([
    [1, { close: () => closed.push(1) }],
    [2, { close: () => closed.push(2) }],
  ])

  const next = retainResources(resources, new Set([2]))

  assert.deepEqual([...next.keys()], [2])
  assert.deepEqual(closed, [1])
})

test('제거할 리소스가 없으면 같은 Map을 반환한다', () => {
  const resources = new Map([[1, { close() {} }]])
  assert.equal(retainResources(resources, new Set([1])), resources)
})
