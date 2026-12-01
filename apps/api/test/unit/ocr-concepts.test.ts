import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyClaim } from '../../src/spans/claim-support.ts'
import { replayOcrClaims } from '../../src/spans/replay-ocr-claims.ts'
import type { ConceptClaim } from '../../../../packages/contracts/src/index.ts'
import { locateOcrQuote } from '../../src/spans/ocr-quote.ts'
import { extractExecutor } from '../../src/nodes/executors/extract.ts'
import { summarizeArtifact } from '../../src/domain/artifact-text.ts'

const name = '直纹面'
const original = '曲面Ｓ上的每一\n点都在这族直线上，称为直纹面。'
const cleaned = '曲面S上的每一点都在这族直线上,称为直纹面。'
const definition = '曲面上的每一点都有这族直线经过。'

test('OCR 引文可还原断行、全角和少量错字，保留实际原文与 UTF-16 边界', () => {
  assert.equal(locateOcrQuote('𠮷' + original, cleaned), original)
  assert.equal(locateOcrQuote(original, cleaned.replace('族', '簇')), original)
  assert.equal(locateOcrQuote(original + original.replace('族', '旅'), cleaned.replace('族', '簇')), undefined)
  for (const [a, b] of [['≤', '<'], ['2', '3'], ['正', '负'], ['不', '都']]) {
    const before = `此处保持其余全部汉字完全相同以便检验${a}与方向。`
    assert.equal(locateOcrQuote(before, before.replace(a!, b!)), undefined)
  }
  assert.equal(locateOcrQuote(original, '另一片段中的完整公式'), undefined)
})

test('扫描定义可省略主语，术语个别错字可送审，照录同样待审；原生文本保持原判定', () => {
  const classify = (spanText: string, quote: string, def: string, term = name) => classifyClaim({ textLayer: 'OCR', spanText, quote, definition: def, name: term }).verdict
  assert.equal(classify(original, original, definition), 'PENDING_REVIEW')
  const misread = original.replace('直纹面', '直蚊面')
  assert.equal(classify(misread, misread, definition), 'PENDING_REVIEW')
  assert.equal(classify(original, original, original), 'PENDING_REVIEW')
  assert.equal(classifyClaim({ name, definition, quote: original, spanText: original }).verdict, 'UNVERIFIED')
  assert.equal(classify(original, '', definition), 'UNVERIFIED')
  assert.equal(classify(original, cleaned, definition), 'UNVERIFIED')
  assert.equal(classify(original, original, '香蕉价格依需求变动'), 'UNVERIFIED')
  assert.equal(classify(original, original, '引力透镜使曲面上的每一点偏转', '引力透镜'), 'UNVERIFIED')
  const heading = '2.4 直纹面的分类与性质'
  assert.equal(classify(heading, heading, heading), 'UNVERIFIED')
  const formula = '圆的标准方程满足 x²+y²=r²。'
  assert.equal(classify(formula, formula, '坐标满足 x²+y²=r²。', '圆的标准方程'), 'PENDING_REVIEW')
})

test('旧扫描切片按原来源查漏页，完整扫描与普通课件各走对应路径', async () => {
  let calls = 0
  const invalid = { chunk: 0, name, definition, quote: '虚构的引文' }
  const valid = { chunk: 0, name, definition, quote: cleaned }
  async function run(textLayer: string, skippedPages: number, claims: unknown[]) {
    const ctx = { params: { maxClaimsPerChunk: 1 }, canvasId: 'canvas', inputs: { chunkSet: { sourceId: 'src', chunks: [{ text: original, pageStart: 77, spanIds: ['span'] }] } }, skills: [],
      prisma: { artifact: { findFirst: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { kind: 'SOURCE_TEXT', node: { canvasId: 'canvas' }, structured: { path: ['sourceDoc', 'sourceId'], equals: 'src' } })
        return { structured: { textLayer, ocr: { skippedPages } } }
      } } },
      llm: { complete: async () => { calls++; return { data: { claims }, usage: { tokensIn: 1, tokensOut: 1, cachedTokens: 0 }, provider: 'local', modelVersion: 'test' } } },
    }
    const { outputs } = await extractExecutor.run(ctx as never)
    return outputs.conceptClaims as { candidateCount: number; claims: { status: string; quote: string; spanIds: string[] }[] }
  }
  await assert.rejects(run('OCR', 129, []), /129 页未识别/)
  assert.equal(calls, 0)
  const scan = await run('OCR', 0, [invalid, null, valid])
  assert.equal(scan.candidateCount, 3)
  assert.deepEqual(scan.claims.map(c => c.status), ['UNVERIFIED', 'PENDING_REVIEW'])
  assert.equal(scan.claims[1]!.quote, original)
  assert.deepEqual(scan.claims[1]!.spanIds, ['span'])
  assert.deepEqual((await run('NATIVE', 0, [invalid, valid])).claims.map(c => c.status), ['UNVERIFIED'])
  const empty = await run('OCR', 0, [])
  assert.match(summarizeArtifact('CONCEPT_CLAIMS', { conceptClaims: empty }), /未返回候选/)
  assert.doesNotMatch(summarizeArtifact('CONCEPT_CLAIMS', { conceptClaims: { claims: [] } }), /未返回候选/)
})


test('扫描件并列标题与性质标题按术语和引文内容送审，不能只靠标题相似', () => {
  const quote = '曲面上的每一点都在这族直线上，称此曲面为直纹面。这族直线中的每一条都称为直母线。'
  const verdict = (name: string, definition: string) => classifyClaim({ name, definition, quote, spanText: quote, textLayer: 'OCR' })
  assert.equal(verdict('直纹面与直母线', '一族直线覆盖曲面上的每一点，这些直线称为直母线。').verdict, 'PENDING_REVIEW')
  assert.equal(verdict('直纹面的覆盖性质', '曲面上的每一点都有这族直线经过。').verdict, 'PENDING_REVIEW')
  assert.ok(verdict('直纹面与引力透镜', '曲面上的每一点都有这族直线经过。').reasons.includes('OCR_TOPIC_NOT_FOUND'))
  assert.ok(verdict('直纹面与直母线', '直纹面和直母线有助于预测银行利率。').reasons.includes('OCR_EXPLANATION_NOT_SUPPORTED'))
  assert.ok(verdict('直纹面与直母线', '根据式（2.4.26），曲面上的每一点都在这族直线上。').reasons.includes('OCR_FORMULA_REFERENCE_MISSING'))
  const numbered = quote + ' 见 (2. 4. 26)。'
  assert.equal(classifyClaim({ name: '直纹面与直母线', definition: '根据式（2.4.26），曲面上的每一点都在这族直线上。', quote: numbered, spanText: numbered, textLayer: 'OCR' }).verdict, 'PENDING_REVIEW')
})

test('旧扫描候选只从同一来源唯一的切片快照恢复引用，保留原运行记录', async () => {
  const quote = '用一族直线覆盖曲面的每一点，所得曲面称为直纹面，这些直线称为直母线。'
  const spanText = '第 4 节的引言\n' + quote
  const saved: ConceptClaim = { name: '直纹面与直母线', definition: '曲面的每一点都有这族直线经过。', quote, spanText,
    textLayer: 'OCR', status: 'UNVERIFIED', reasons: ['UNSUPPORTED_DEFINITION'], spanIds: [] }
  function db(texts: string[], layer = 'OCR') {
    return { artifact: { findFirst: async () => ({ structured: { textLayer: layer } }) }, span: { findMany: async ({ where }: { where: unknown }) => {
      assert.deepEqual(where, { sourceId: 'src', source: { node: { canvasId: 'canvas' } } })
      return texts.map((text, i) => ({ id: String(i), text }))
    } } } as never
  }
  const replay = (texts: string[], layer?: string) => replayOcrClaims(db(texts, layer), 'canvas', 'src', [saved])
  const restored = (await replay([quote, spanText]))[0]!
  assert.equal(restored.status, 'PENDING_REVIEW'); assert.deepEqual(restored.spanIds, ['1']); assert.equal(restored.quote, quote)
  assert.deepEqual((await replay([spanText, spanText]))[0]!.reasons, ['OCR_SOURCE_NOT_UNIQUE'])
  assert.deepEqual((await replay([quote]))[0]!.spanIds, [])
  assert.deepEqual(await replay([spanText], 'NATIVE'), [saved])
  assert.equal(saved.status, 'UNVERIFIED'); assert.deepEqual(saved.spanIds, [])
  assert.match(summarizeArtifact('CONCEPT_CLAIMS', { conceptClaims: { claims: [saved] } }), /上次抽取判定/)
})
