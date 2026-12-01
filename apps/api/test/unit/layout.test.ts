import assert from 'node:assert/strict'
import test from 'node:test'

import { computeLayout } from '../../src/domain/layout.ts'

/**
 * 一键整理 —— 思维导图式的树形布局（用户 2026-11-30 要求）。
 *
 * 出错的表现很难看：整张图叠成一列、父子分不清、或者连线全反着穿过节点。
 * 所以这里钉死四条：
 *   · 方向：上游在左、下游逐列右移
 *   · 形状：父节点垂直居中于它的子节点之间（思维导图的核心观感）
 *   · 完整：不丢节点，成环也不卡死
 *   · 稳定：分支的上下先后沿用整理前的位置，不擅自重排
 */

const node = (id: string, y = 0, extra: { width?: number; height?: number } = {}) => ({
  id,
  x: 0,
  y,
  ...extra,
})

test('按依赖方向分层：上游在第 0 列，下游逐列右移', () => {
  const positions = computeLayout(
    [node('source'), node('chunk'), node('card'), node('deepen')],
    [
      { from: 'source', to: 'chunk' },
      { from: 'chunk', to: 'card' },
      { from: 'card', to: 'deepen' },
    ],
    { columnGap: 100, rowGap: 50, originX: 0, originY: 0 },
  )

  assert.equal(positions.get('source')!.x, 0)
  assert.equal(positions.get('chunk')!.x, 420)
  assert.equal(positions.get('card')!.x, 840)
  assert.equal(positions.get('deepen')!.x, 1260)
})

test('列宽按该层最宽的节点算：宽卡片不会压到下一列', () => {
  const positions = computeLayout(
    [node('a', 0, { width: 420 }), node('b')],
    [{ from: 'a', to: 'b' }],
    { columnGap: 100, originX: 0, originY: 0 },
  )
  // 第一层最宽 420 → 第二列从 420 + 100 开始
  assert.equal(positions.get('b')!.x, 520)
})

test('根按整理前的纵坐标排序，不擅自改分支先后', () => {
  const positions = computeLayout([node('b', 300), node('a', 100)], [], { rowGap: 200, originY: 0 })
  assert.ok(positions.get('a')!.y < positions.get('b')!.y, '原来在上面的整理后还在上面')
})

test('父节点垂直居中于它的子节点之间（思维导图的核心观感）', () => {
  const positions = computeLayout(
    [node('root'), node('a'), node('b'), node('c')],
    [
      { from: 'root', to: 'a' },
      { from: 'root', to: 'b' },
      { from: 'root', to: 'c' },
    ],
    { rowGap: 40, branchGap: 40, originX: 0, originY: 0 },
  )
  const y = (id: string) => positions.get(id)!.y
  // 三个子节点依次往下排，父节点落在第一个和最后一个的中点附近
  assert.ok(y('a') < y('b') && y('b') < y('c'), '子节点从上到下依次排列')
  const middle = (y('a') + y('c')) / 2
  // 父节点的**中心**应与中点对齐（节点高度 220，占位 248）
  const rootCenter = y('root') + 248 / 2
  assert.ok(Math.abs(rootCenter - (middle + 248 / 2)) < 2, `父节点应居中：${rootCenter}`)
})

test('不同子树之间留更大间隔，视觉上自然分块', () => {
  const positions = computeLayout(
    [node('r1', 0), node('c1', 0), node('r2', 900), node('c2', 900)],
    [
      { from: 'r1', to: 'c1' },
      { from: 'r2', to: 'c2' },
    ],
    { rowGap: 40, branchGap: 200, originX: 0, originY: 0 },
  )
  assert.ok(positions.get('r2')!.y - positions.get('r1')!.y > 200, '两棵树之间要有明显空档')
})

test('取出所有节点，一个都不丢（没有上游的节点也在第 0 列）', () => {
  const positions = computeLayout([node('a'), node('b'), node('c')], [{ from: 'a', to: 'b' }])
  assert.equal(positions.size, 3)
  assert.equal(positions.get('c')!.x, positions.get('a')!.x)
})

test('画布成环也不会卡死，环里的节点被放到根的右边', () => {
  const positions = computeLayout(
    [node('a'), node('b'), node('c')],
    [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' }, // 环
      { from: 'b', to: 'c' },
    ],
  )
  assert.equal(positions.size, 3)
  assert.ok(positions.get('c')!.x > positions.get('a')!.x, 'c 必须排在环的右边')
})

test('多上游的节点只跟第一个上游走，不会在树里出现两次', () => {
  const positions = computeLayout(
    [node('a'), node('b'), node('join')],
    [
      { from: 'a', to: 'join' },
      { from: 'b', to: 'join' },
    ],
    { originX: 0 },
  )
  // join 只认 a 当父节点 → 位于 a 的右边一列
  assert.ok(positions.get('join')!.x > positions.get('a')!.x)
  // b 是独立的根，留在第 0 列
  assert.equal(positions.get('b')!.x, 0)
})

test('菱形结构：次级子节点不会被两棵子树各算一次高度', () => {
  const positions = computeLayout(
    [node('a'), node('b'), node('join')],
    [
      { from: 'a', to: 'join' },
      { from: 'b', to: 'join' },
    ],
    { rowGap: 40, branchGap: 40, originX: 0, originY: 0 },
  )
  // a 和 b 两个根，各自高度 = 一个节点（220 + 28 呼吸 = 248）
  // join 只跟着 a，不该把 b 那一支的高度也算进 a 的子树
  assert.equal(positions.get('b')!.y - positions.get('a')!.y, 248 + 40)
})

test('在环上断开一条主父边：不会栈溢出，也不会丢节点', () => {
  const positions = computeLayout(
    [node('a'), node('b')],
    [
      { from: 'a', to: 'b' },
      { from: 'b', to: 'a' },
    ],
  )
  assert.equal(positions.size, 2)
  // 环被断开后，一个成为根、另一个是它的子节点 —— 两者不会叠在同一处
  assert.notEqual(positions.get('a')!.x, positions.get('b')!.x)
})

test('指向画布外的边被忽略，不影响布局', () => {
  const positions = computeLayout([node('a')], [{ from: 'ghost', to: 'a' }])
  assert.equal(positions.size, 1)
  assert.equal(positions.get('a')!.x, 80)
})
