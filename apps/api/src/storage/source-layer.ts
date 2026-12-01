import type { PrismaClient } from '../../../../packages/db/src/index.ts'
import { nodeInputMissing } from '../lib/errors.ts'

export interface SourceLayer {
  textLayer?: 'OCR' | 'NATIVE'
  ocr?: { skippedPages?: number }
}

/** 旧切片和页文本未保存来源类型，须按原始 sourceId 找到同一次解析。 */
export async function readSourceLayer(prisma: Pick<PrismaClient, 'artifact'>, canvasId: string, sourceId: string): Promise<SourceLayer> {
  const artifact = await prisma.artifact.findFirst({
    where: { kind: 'SOURCE_TEXT', node: { canvasId }, structured: { path: ['sourceDoc', 'sourceId'], equals: sourceId } },
    select: { structured: true },
  })
  return (artifact?.structured as SourceLayer | null) ?? {}
}

export function checkedTextLayer(source: SourceLayer): 'OCR' | 'NATIVE' {
  const skipped = source.ocr?.skippedPages ?? 0
  if (source.textLayer === 'OCR' && skipped > 0) {
    throw nodeInputMissing(`旧版扫描有 ${skipped} 页未识别。请依次重新运行课件、切片和概念。`)
  }
  return source.textLayer === 'OCR' ? 'OCR' : 'NATIVE'
}
