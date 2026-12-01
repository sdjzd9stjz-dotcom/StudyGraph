import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PRIMARY_NODES, ADVANCED_NODES } from '../lib/canvas-meta.ts'
import { loadGuide, guideToHtml } from '../lib/guide.ts'
import { guideSections, topicSections } from '../lib/guide-topics.ts'

const guide = loadGuide()
const sections = guideSections(guide.markdown)
const topics = 'welcome workflow backup home canvas groups skills nodes upload concepts split assistant chat review problems analytics providers endpoint tasks model'.split(' ')
const types = [...PRIMARY_NODES, ...ADVANCED_NODES].map(n => n.type)

test('手册的每个正文小节至少有一个操作或入门入口', () => {
  assert.ok(guide.source)
  const reachable = new Set([...topics, ...types.map(t => `node-${t}`)].flatMap(topic => {
    const result = topicSections(sections, topic)
    assert.ok(result.length, topic)
    return result
  }))
  assert.deepEqual(sections.filter(s => !reachable.has(s)).map(s => s.title), [])
})

test('每张卡片先显示本类型的用途及参数，扫描件和质检问题各有归属', () => {
  for (const type of types) {
    const [intro] = topicSections(sections, `node-${type}`)
    assert.equal(intro?.title, '用途与参数')
    assert.equal(intro.body.split('\n').length, 3)
    assert.ok(intro.body.includes(`** ${type} |`))
  }
  assert.ok(topicSections(sections, 'split').some(s => s.body.includes('定义缺少引文支撑')))
  assert.ok(topicSections(sections, 'node-CHECK').some(s => s.body.includes('VERIFIED')))
  for (const id of ['constructor', 'node-UNKNOWN', '../guide']) assert.deepEqual(topicSections(sections, id), [])
})

test('目录的每个章链接都有目标，代码围栏里的标题留在代码块中', () => {
  const html = guideToHtml(guide.markdown)
  for (let n = 1; n <= 16; n++) {
    assert.ok(html.includes(`href="#guide-chapter-${n}"`))
    assert.ok(html.includes(`id="guide-chapter-${n}"`))
  }
  assert.equal(guideSections('## 标题\n```\n### 示例\n```').length, 1)
})
