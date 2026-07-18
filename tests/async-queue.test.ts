import assert from 'node:assert/strict'
import test from 'node:test'
import { enqueueByKey } from '../src/store/asyncQueue.ts'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test('같은 프로젝트의 저장은 호출 순서대로 하나씩 실행한다', async () => {
  const gate = deferred()
  const order: string[] = []
  const first = enqueueByKey('project-a', async () => {
    order.push('first:start')
    await gate.promise
    order.push('first:end')
  })
  const second = enqueueByKey('project-a', async () => {
    order.push('second:start')
  })

  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(order, ['first:start'])
  gate.resolve()
  await Promise.all([first, second])
  assert.deepEqual(order, ['first:start', 'first:end', 'second:start'])
})

test('앞 저장이 실패해도 다음 저장은 실행한다', async () => {
  const order: string[] = []
  const first = enqueueByKey('project-b', async () => {
    order.push('first')
    throw new Error('disk error')
  })
  const second = enqueueByKey('project-b', async () => {
    order.push('second')
  })

  await assert.rejects(first, /disk error/)
  await second
  assert.deepEqual(order, ['first', 'second'])
})
