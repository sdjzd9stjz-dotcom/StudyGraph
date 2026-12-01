/**
 * 概念论断的支撑判定（SG-SUP-010 §1.3 三档）。
 *
 * 原来只有一个布尔：`definition.trim() === quote`，把两件事绑成了一条规则——
 * 「引文在不在原文里」（机械可验）与「定义是不是这条引文的合理转述」（只能人来判）。
 * 结果两头都不对：忠实的转述被当成造假拦下，真正该拦的又分不出来。
 *
 * 现在拆成两个判定、三档结论：
 *
 *   A1  引文能否在 span 原文里逐字查到   → 查不到 = 造假，直接 T3
 *   A2  定义是否由引文支撑（bigram 相似 + 长度比） → 只影响 T1/T2
 *
 * **A1 一秒都不能松**：T2（待人复核）的引文同样是逐字可查的，它只是措辞不是原文。
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'

import {
  MIN_RESIDUAL_CHARS,
  REVIEW_MAX_LENGTH_RATIO,
  REVIEW_MIN_BIGRAM_SIMILARITY,
  REVIEW_MIN_LENGTH_RATIO,
} from '../../../../packages/contracts/src/index.ts'

/**
 * 分类器版本（SG-SUP-012 §2.4）：规则或阈值一变，这个值就变。
 *
 * 由两部分哈希而成：**判定规则源码** + **阈值常量**。
 * 产物里带上它，"这批数据是旧规则判的"就能一眼看出来，不用靠人记。
 */
export const CLASSIFIER_RULES = {
  MIN_RESIDUAL_CHARS,
  REVIEW_MIN_BIGRAM_SIMILARITY,
  REVIEW_MIN_LENGTH_RATIO,
  REVIEW_MAX_LENGTH_RATIO,
} as const

export function computeClassifierVersion(source: string, thresholds: Record<string, unknown>): string {
  return createHash('sha256').update(source).update(JSON.stringify(thresholds)).digest('hex').slice(0, 12)
}

export const CLASSIFIER_VERSION = computeClassifierVersion(
  readFileSync(new URL(import.meta.url), 'utf8') + readFileSync(new URL(`./ocr-quote${extname(import.meta.url)}`, import.meta.url), 'utf8'),
  CLASSIFIER_RULES,
)

export type ClaimVerdict = 'VERIFIED' | 'PENDING_REVIEW' | 'UNVERIFIED'

export type ClaimReason =
  | 'NO_QUOTE'
  | 'A1_QUOTE_NOT_IN_SPAN'
  | 'EMPTY_DEFINITION'
  | 'NAME_NOT_IN_DEFINITION'
  | 'NO_PREDICATE'
  | 'RESIDUAL_TOO_SHORT'
  | 'DEFINITION_TOO_SHORT'
  | 'BELOW_SIMILARITY'
  | 'LENGTH_RATIO_OUT_OF_RANGE'
  | 'DEFINITION_EQUALS_NAME'
  | 'UNSUPPORTED_DEFINITION'
  | 'OCR_TOPIC_NOT_FOUND'
  | 'OCR_EXPLANATION_NOT_SUPPORTED'
  | 'OCR_FORMULA_REFERENCE_MISSING'
  | 'OCR_SOURCE_NOT_UNIQUE'

export interface ClaimClassification {
  readonly verdict: ClaimVerdict
  readonly reasons: ClaimReason[]
  /** 字符 bigram Jaccard 相似度（去空白与标点后） */
  readonly similarity: number
  /** len(definition) / len(quote)，quote 为空时记 0 */
  readonly lengthRatio: number
}

const words = new Intl.Segmenter('zh', { granularity: 'word' })
const predicate = /^(?:是|指|称为|叫做|称作|等于|满足|存在|定义为|当且仅当|is|are|means|denotes)$/iu

function containsPredicate(definition: string, name: string): boolean {
  if (!name) return false
  // Keep word boundaries for English and exclude the subject even when its spacing varies.
  const namePattern = [...name].map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s\\p{P}\\p{S}]*')
  const remaining = definition.replace(new RegExp(namePattern, 'gu'), '\uFFFC')
  if (/\uFFFC\s*(?:是(?!否)|指(?!导|引|南|数|标))/u.test(remaining)) return true
  if (/\brefers\s+to\b/iu.test(remaining) || /(?:统称|定义)为|当且仅当/u.test(remaining)) return true
  return Array.from(words.segment(remaining)).some(word => predicate.test(word.segment))
}

/** 去空白、标点、符号：中文没有词边界，只能按字比较 */
export function normalizeForCompare(text: string): string {
  return text.replace(/[\s\p{P}\p{S}]/gu, '')
}

function bigrams(text: string): Set<string> {
  const chars = [...normalizeForCompare(text)]
  if (chars.length < 2) return new Set(chars)
  const set = new Set<string>()
  for (let i = 0; i < chars.length - 1; i++) set.add(chars[i]! + chars[i + 1]!)
  return set
}

/** 中文课件的知识点标题常把两个术语并列，或在术语后补“的参数表示”等说明。 */
function compoundTopicInPassage(name: string, passage: string): boolean {
  const subject = name.split('的', 1)[0] ?? ''
  const topics = subject.split(/[与和、及]/u).map(normalizeForCompare).filter(Boolean)
  if (!topics.length || (topics.length === 1 && !name.includes('的') && normalizeForCompare(name).length < 6)) return false
  return topics.every(topic => {
    if (passage.includes(topic)) return true
    // 取主语开头锚定主题，避免靠“的性质”“的位置关系”等通用后缀匹配另一门学科。
    const prefix = Array.from(topic).slice(0, 4)
    if (prefix.length < 3 || !prefix.every(c => /^\p{Script=Han}$/u.test(c))) return false
    return prefix.some((_, index) => {
      const pattern = prefix.map((c, i) => i === index ? '\\p{Script=Han}' : c).join('')
      return new RegExp(pattern, 'u').test(passage)
    })
  })
}

function sharedPairs(first: Set<string>, second: Set<string>, exclude?: Set<string>): number {
  let count = 0
  for (const pair of first) if (second.has(pair) && !exclude?.has(pair)) count++
  return count
}

/** 核对释义主动标注的公式编号，避免用同一页的另一条公式充当引文。 */
function missingFormulaReference(definition: string, quote: string): boolean {
  const format = (text: string) => text.normalize('NFKC').replace(/\s/gu, '')
  const cited = format(quote)
  const refs = format(definition).matchAll(/(?:式|方程组?)\((\d+(?:\.\d+)+)\)|\((\d+(?:\.\d+)+)\)式/gu)
  for (const ref of refs) if (!cited.includes(`(${ref[1] ?? ref[2]})`)) return true
  return false
}

/** 纯机械、可复现、无模型参与——不许用"模型说等价"当判据 */
export function bigramJaccard(a: string, b: string): number {
  const X = bigrams(a)
  const Y = bigrams(b)
  if (X.size === 0 || Y.size === 0) return 0
  let intersection = 0
  for (const gram of X) if (Y.has(gram)) intersection += 1
  return intersection / (X.size + Y.size - intersection)
}

export function classifyClaim(input: {
  name: string
  definition: string
  quote?: string | undefined
  spanText: string
  textLayer?: 'OCR' | 'NATIVE' | undefined
}): ClaimClassification {
  const name = (input.name ?? '').trim()
  const definition = (input.definition ?? '').trim()
  const quote = (input.quote ?? '').trim()

  const reasons: ClaimReason[] = []
  const similarity = quote ? bigramJaccard(quote, definition) : 0
  const lengthRatio = quote.length > 0 ? definition.length / quote.length : 0

  // A1：引文必须逐字出现在 span 原文里。这一条失败就是造假，直接 T3。
  if (quote.length === 0) return { verdict: 'UNVERIFIED', reasons: ['NO_QUOTE'], similarity, lengthRatio }
  if (!input.spanText.includes(quote)) {
    return { verdict: 'UNVERIFIED', reasons: ['A1_QUOTE_NOT_IN_SPAN'], similarity, lengthRatio }
  }

  if (definition.length === 0) {
    return { verdict: 'UNVERIFIED', reasons: ['EMPTY_DEFINITION'], similarity, lengthRatio }
  }

  if (input.textLayer === 'OCR') {
    // 数学教材常用性质、条件或公式说明概念；待复核卡允许转述和省略主语。
    const term = normalizeForCompare(name)
    const rest = (s: string) => normalizeForCompare(s).split(term).join('')
    const evidence = rest(quote), explanation = rest(definition)
    const cited = bigrams(evidence), described = bigrams(explanation)
    const overlap = sharedPairs(cited, described)
    const heading = /^(?:目录|习题(?:目录)?|练习题)\s*[:：]?/u.test(quote) ||
      /^(?:[§$]\s*|第\s*\d+\s*[章节]|\d+[.．]\s*\d+)[^\n。；;！？!?]*(?:…|\.{2,})\s*\d*$/u.test(quote) ||
      /^(?:[§$]\s*\d+|第\s*\d+\s*[章节]|\d+[.．]\s*\d+)[^\n。；;！？!?=<>≤≥]{0,48}$/u.test(quote)
    if (!term || !explanation) reasons.push('DEFINITION_EQUALS_NAME')
    if (evidence.length < 4 || explanation.length < 4 || heading) reasons.push('RESIDUAL_TOO_SHORT')
    const passage = normalizeForCompare(input.spanText)
    const inSpan = passage.includes(term)
    // 简短术语本身可能被识错一个字。只在引文与解释还有独立依据时送审。
    const nearTerm = !inSpan && term.length >= 3 && term.length <= 32 && overlap >= 3 && /^\p{Script=Han}+$/u.test(term) &&
      [...term].some((_, i) => new RegExp(term.slice(0, i) + '\\p{Script=Han}' + term.slice(i + 1), 'u').test(normalizeForCompare(quote)))
    if (missingFormulaReference(definition, quote)) {
      return { verdict: 'UNVERIFIED', reasons: [...reasons, 'OCR_FORMULA_REFERENCE_MISSING'], similarity, lengthRatio }
    }
    if (inSpan || nearTerm) {
      if (overlap < 2) reasons.push('OCR_EXPLANATION_NOT_SUPPORTED')
    } else {
      const titlePairs = bigrams(term)
      const equivalentTerms = (s: string) => s.replace(/当且仅当|充分必要条件/gu, '充要条件')
      const quotePairs = bigrams(equivalentTerms(quote))
      if (!compoundTopicInPassage(name, passage) || sharedPairs(titlePairs, quotePairs) < 2) {
        reasons.push('OCR_TOPIC_NOT_FOUND')
      }
      if (sharedPairs(quotePairs, bigrams(equivalentTerms(definition)), titlePairs) < 2) {
        reasons.push('OCR_EXPLANATION_NOT_SUPPORTED')
      }
    }
    return { verdict: reasons.length ? 'UNVERIFIED' : 'PENDING_REVIEW', reasons, similarity, lengthRatio }
  }

  // 结构条件：名称要在定义里，且**谓词必须来自名称之外**
  // （SG-SUP-011 §2.2：名称自带谓词字时，整句测谓词会把纯标题放进来）
  const normalizedName = normalizeForCompare(name)
  const normalizedDefinition = normalizeForCompare(definition)
  const residual = normalizedDefinition.split(normalizedName).join('')

  if (normalizedName.length === 0 || !normalizedDefinition.includes(normalizedName)) {
    reasons.push('NAME_NOT_IN_DEFINITION')
  }
  if (normalizedDefinition === normalizedName) reasons.push('DEFINITION_EQUALS_NAME')
  if (residual.length < MIN_RESIDUAL_CHARS) reasons.push('RESIDUAL_TOO_SHORT')
  if (!containsPredicate(definition, normalizedName)) reasons.push('NO_PREDICATE')
  if (normalizedDefinition.length < normalizedName.length + MIN_RESIDUAL_CHARS) {
    reasons.push('DEFINITION_TOO_SHORT')
  }

  if (reasons.length > 0) return { verdict: 'UNVERIFIED', reasons, similarity, lengthRatio }

  // T1：定义与引文逐字相同
  if (definition === quote) return { verdict: 'VERIFIED', reasons: [], similarity, lengthRatio }

  // T2：措辞不同但语义被引文支撑
  if (similarity < REVIEW_MIN_BIGRAM_SIMILARITY) reasons.push('BELOW_SIMILARITY')
  if (lengthRatio < REVIEW_MIN_LENGTH_RATIO || lengthRatio > REVIEW_MAX_LENGTH_RATIO) {
    reasons.push('LENGTH_RATIO_OUT_OF_RANGE')
  }

  if (reasons.length > 0) return { verdict: 'UNVERIFIED', reasons, similarity, lengthRatio }

  return { verdict: 'PENDING_REVIEW', reasons: [], similarity, lengthRatio }
}

/** 兼容旧调用点：只有 T1 才算"自动通过" */
export function supportsDefinition(
  name: string,
  definition: string,
  quote: string | undefined,
  spanText: string,
): boolean {
  return classifyClaim({ name, definition, quote, spanText }).verdict === 'VERIFIED'
}

export function matchesStoredSpan(
  span: { page: number; region?: string; charStart: number; charEnd: number; text: string },
  pages: readonly { page: number; region?: string; text: string }[],
): boolean {
  const page = pages.find((p) => p.page === span.page && (p.region ?? 'PAGE') === (span.region ?? 'PAGE'))
  return (
    !!page &&
    Number.isInteger(span.charStart) &&
    Number.isInteger(span.charEnd) &&
    span.charStart >= 0 &&
    span.charEnd > span.charStart &&
    span.charEnd <= page.text.length &&
    !!span.text.trim() &&
    page.text.slice(span.charStart, span.charEnd) === span.text
  )
}
