import type { ConceptClaim } from '../../../../packages/contracts/src/index.ts'
import type { PrismaClient } from '../../../../packages/db/src/index.ts'
import { readSourceLayer } from '../storage/source-layer.ts'
import { CLASSIFIER_VERSION, classifyClaim } from './claim-support.ts'

/** 旧版将两类 OCR 证据不足合并成同一原因，并清空了被拒候选的引用 ID。 */
export function isLegacyOcrRejection(value: unknown): value is ConceptClaim & { spanText: string; quote: string } {
  const claim = value as Partial<ConceptClaim> | null
  return claim?.textLayer === 'OCR' && claim.status === 'UNVERIFIED' &&
    claim.reasons?.length === 1 && claim.reasons[0] === 'UNSUPPORTED_DEFINITION' &&
    typeof claim.spanText === 'string' && !!claim.spanText && typeof claim.quote === 'string' && !!claim.quote &&
    typeof claim.name === 'string' && typeof claim.definition === 'string'
}

/** 拆卡预览、拆卡和建卡共用同一视图，历史模型输出和运行审计仍保留当时的判定。 */
export async function replayOcrClaims(db: Pick<PrismaClient, 'artifact' | 'span'>, canvasId: string, sourceId: string, claims: ConceptClaim[]): Promise<ConceptClaim[]> {
  if (!sourceId || !claims.some(isLegacyOcrRejection)) return claims
  const layer = await readSourceLayer(db, canvasId, sourceId)
  if (layer.textLayer !== 'OCR' || (layer.ocr?.skippedPages ?? 0) > 0) return claims
  const spans = await db.span.findMany({ where: { sourceId, source: { node: { canvasId } } }, select: { id: true, text: true } })
  const located = new Map<string, string | null>()
  return claims.map(claim => {
    if (!isLegacyOcrRejection(claim)) return claim
    const result = classifyClaim(claim)
    const replay = { ...claim, status: result.verdict, reasons: result.reasons, similarity: result.similarity,
      lengthRatio: result.lengthRatio, classifierVersion: CLASSIFIER_VERSION, spanIds: [] }
    if (result.verdict !== 'PENDING_REVIEW') return replay
    if (!located.has(claim.spanText)) {
      // 只用原始切片快照定位，单靠一个短引文可能指到另一个页码。
      const matches = spans.filter(span => span.text.includes(claim.spanText))
      located.set(claim.spanText, matches.length === 1 ? matches[0]!.id : null)
    }
    const spanId = located.get(claim.spanText)
    return spanId ? { ...replay, spanIds: [spanId] }
      : { ...replay, status: 'UNVERIFIED', reasons: ['OCR_SOURCE_NOT_UNIQUE'] }
  })
}
