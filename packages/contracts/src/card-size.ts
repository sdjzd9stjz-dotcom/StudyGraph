/**
 * 节点卡片尺寸的估算规则（唯一来源）。
 *
 * 卡片宽度是**按产出内容自适应**的：短内容 232、中 276、长 320。
 * 这条规则原本只写在 `SgNode.tsx` 的 JSX 里，于是布局需要宽度时只能各自抄一份 ——
 * 前端 `arrangeNodes` 抄了一遍、服务端 `computeLayout` 又用 320 死值兜底，
 * 结果同一张图"点按钮整理"和"让 AI 整理"排出来不一样宽。
 *
 * 放在 contracts 里，三处共用：SgNode 渲染、前端整理、服务端 / AI 整理。
 * 改这里就是改全站。
 */

/** 卡片只有这三种宽度。 */
export const NODE_WIDTHS = { narrow: 232, medium: 276, wide: 320 } as const

/** 产出区的最大高度（再长就滚动，不无限撑开）。 */
export const NODE_OUTPUT_MAX_HEIGHT = 420
export const NODE_OUTPUT_MIN_HEIGHT = 120

/**
 * 按产出摘要估算卡片尺寸。
 *
 * `summary` 是画布上显示的那段摘要（不是完整产物）。
 * 没有产出时卡片最窄、最矮 —— 那正是刚建出来、还没跑过的样子。
 */
export function estimateCardSize(summary: string | null | undefined): { width: number; height: number } {
  const text = summary ?? ''
  if (text.length === 0) return { width: NODE_WIDTHS.narrow, height: 168 }

  const lines = text.split('\n')
  const longest = lines.reduce((max, line) => Math.max(max, line.length), 0)
  const width =
    longest > 34 ? NODE_WIDTHS.wide : longest > 22 ? NODE_WIDTHS.medium : NODE_WIDTHS.narrow

  // 232 宽时一行约 15 个汉字；更宽的卡片每行能放更多，换行后行数会变少
  const charsPerLine = Math.round(width / 15)
  const wrappedLines = lines.reduce((total, line) => total + Math.max(1, Math.ceil(line.length / charsPerLine)), 0)
  const outputHeight = Math.min(NODE_OUTPUT_MAX_HEIGHT, Math.max(NODE_OUTPUT_MIN_HEIGHT, wrappedLines * 19 + 18))

  // 标题栏 + 内边距约 76px；产出区单独算
  return { width, height: 76 + outputHeight }
}
