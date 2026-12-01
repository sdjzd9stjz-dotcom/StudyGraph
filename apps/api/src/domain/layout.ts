/**
 * 一键整理：把画布排成**思维导图式的树形布局**（用户 2026-11-30 要求）。
 *
 * 之前是"按层分列、同层从上往下排"。它有两个问题：
 *   1. 父节点和子节点在同一列上与别人混排，看不出归属；
 *   2. 不同子树的下游挤在一起，看图时找不到"这一支讲什么"。
 *
 * 现在的规则：
 *   · **找根**：没有上游的节点。成环（人人都上游）时挑入度最小的强行当根。
 *   · **主父节点**：一个节点有多个上游时，只跟第一个上游走，
 *     其余上游照常画线（在图上就是思维导图里的"跨支引用"，一条斜线）。
 *     这样每个节点在树里**只有一个位置**，不会被摆两次。
 *   · **父节点垂直居中于它的子节点之间** —— 这是思维导图最核心的观感。
 *   · 兄弟之间用 `rowGap`，不同子树之间用更大的 `branchGap`，视觉上自然分块。
 *   · 列宽按该层最宽的节点算：SgNode 的宽度是内容自适应的（232/276/320），
 *     写死列宽会让宽卡片压到下一列。
 *
 * 成环、孤立节点、指向画布外的边都不会让布局卡住或丢节点。
 */

export interface LayoutNode {
  readonly id: string
  readonly x: number
  readonly y: number
  /** 节点实际宽度（SgNode 按内容自适应）。缺省按 320 算。 */
  readonly width?: number
  /** 节点实际高度。缺省按 220 算。 */
  readonly height?: number
}

export interface LayoutEdge {
  readonly from: string
  readonly to: string
}

export interface LayoutOptions {
  /** 列与列之间的空隙（前一列最宽节点右边缘 → 后一列左边缘） */
  readonly columnGap?: number
  /** 兄弟节点之间的垂直空隙 */
  readonly rowGap?: number
  /** 不同根（不同子树）之间的额外垂直空隙 */
  readonly branchGap?: number
  readonly originX?: number
  readonly originY?: number
}

const DEFAULT_WIDTH = 320
const DEFAULT_HEIGHT = 220
/** 节点在纵向除了自身高度，还要留出的呼吸余量 */
const SLOT_PADDING = 28

export function computeLayout(
  nodes: readonly LayoutNode[],
  edges: readonly LayoutEdge[],
  options: LayoutOptions = {},
): Map<string, { x: number; y: number }> {
  const columnGap = options.columnGap ?? 110
  const rowGap = options.rowGap ?? 52
  const branchGap = options.branchGap ?? 76
  const originX = options.originX ?? 80
  const originY = options.originY ?? 80

  const ids = nodes.map((node) => node.id)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const known = new Set(ids)
  const slot = (id: string) => (byId.get(id)?.height ?? DEFAULT_HEIGHT) + SLOT_PADDING
  const width = (id: string) => byId.get(id)?.width ?? DEFAULT_WIDTH

  // ── 建图：只保留两端都在画布上的边，并且去重 ─────────────────────────────
  const childIds = new Map<string, string[]>(ids.map((id) => [id, []]))
  const parentIds = new Map<string, string[]>(ids.map((id) => [id, []]))
  const seen = new Set<string>()
  for (const edge of edges) {
    if (!known.has(edge.from) || !known.has(edge.to) || edge.from === edge.to) continue
    const key = `${edge.from}\u0000${edge.to}`
    if (seen.has(key)) continue
    seen.add(key)
    childIds.get(edge.from)!.push(edge.to)
    parentIds.get(edge.to)!.push(edge.from)
  }

  // 主父节点：多个上游时只认第一个，其余上游只画线不进树
  const primaryParent = new Map<string, string>()
  for (const id of ids) {
    const list = parentIds.get(id)!
    if (list.length > 0) primaryParent.set(id, list[0]!)
  }

  /**
   * 在"主父"关系上**拆环**（用户画布允许成环，但树不能有环）。
   *
   * 只靠遍历时的 visited 是不够的：成环时 A 的主父是 B、B 的主父是 A，
   * 两个都不是根，也就永远没有入口 —— 之前会一路递归到栈溢出。
   * 这里先把环找出来，**断开其中一条主父边**，让环上至少有一个节点变成根。
   * 断开的那条边仍然照常画线（只是不作为树形骨架）。
   */
  {
    const state = new Map<string, 1 | 2>() // 1=正在走，2=走完
    for (const id of ids) {
      if (state.has(id)) continue
      const path: string[] = []
      let cursor: string | undefined = id
      while (cursor && !state.has(cursor)) {
        state.set(cursor, 1)
        path.push(cursor)
        cursor = primaryParent.get(cursor)
      }
      // 撞上一个"正在走"的节点 = 找到了环；断开环入口的那条主父边
      if (cursor && state.get(cursor) === 1) {
        const ringStart = path.indexOf(cursor)
        if (ringStart >= 0) primaryParent.delete(cursor)
      }
      for (const node of path) state.set(node, 2)
    }
  }

  /**
   * 根：没有主父节点的节点。
   * 万一还有残留的环（理论上不会），挑入度最小的一个强行当根兜底。
   *
   * 按**画布上原来的纵坐标**排序：用户在整理前手动把某条链拖到了上面，
   * 整理后它应该还在上面 —— 树形布局只决定"支的形状"，不擅自改分支的先后。
   */
  const byOriginalY = (a: string, b: string) =>
    (byId.get(a)?.y ?? 0) - (byId.get(b)?.y ?? 0) || a.localeCompare(b)

  const roots = ids.filter((id) => !primaryParent.has(id)).sort(byOriginalY)
  if (roots.length === 0 && ids.length > 0) {
    const fallback = [...ids].sort(
      (a, b) => parentIds.get(a)!.length - parentIds.get(b)!.length || a.localeCompare(b),
    )[0]!
    roots.push(fallback)
  }

  /**
   * 深度优先算出每棵子树占用的纵向高度。
   *
   * `visited` 兼作防环：环里的节点第二次遇到时直接返回 0，不再展开。
   * 计算顺序决定了后面的摆放顺序，所以这里同时把遍历次序记下来备用。
   */
  /**
   * 树上的子节点 = 「认这个节点当主父节点」的那些。
   *
   * 之前的过滤只排除"正在递归的"，于是**次级子节点**（有别的父节点）也会被算进
   * 当前子树的宽度里：菱形结构（a→c、b→c）会让两棵子树都各自把 c 的高度算一遍，
   * 间距被放大，图看起来莫名其妙地空。按 primaryParent 认领才是真正的树。
   */
  const treeKids = (id: string): string[] =>
    childIds.get(id)!.filter((kid) => primaryParent.get(kid) === id)

  const subtree = new Map<string, number>()
  const visiting = new Set<string>()

  const measure = (id: string): number => {
    const cached = subtree.get(id)
    if (cached !== undefined) return cached
    if (visiting.has(id)) return 0
    visiting.add(id)

    const own = slot(id)
    const kids = treeKids(id).filter((kid) => !visiting.has(kid))
    if (kids.length === 0) {
      subtree.set(id, own)
      return own
    }
    let total = 0
    for (const kid of kids) total += measure(kid) + rowGap
    total -= rowGap
    const height = Math.max(own, total)
    subtree.set(id, height)
    return height
  }

  for (const root of roots) measure(root)
  // 从根走不到的节点（环里的残余）单独成树，保证一个都不丢
  for (const id of ids) if (!subtree.has(id)) measure(id)

  // ── 列坐标：按该层最宽的节点算，避免宽卡片压到下一列 ─────────────────────
  const depthOf = new Map<string, number>()
  const assignDepth = (id: string, depth: number) => {
    if (depthOf.has(id)) return
    depthOf.set(id, depth)
    // 只沿主父关系往下走：次级子节点留在它自己的树里，不跟着这一支下沉
    for (const kid of treeKids(id)) {
      if (!depthOf.has(kid)) assignDepth(kid, depth + 1)
    }
  }
  for (const root of roots) assignDepth(root, 0)
  for (const id of ids) if (!depthOf.has(id)) assignDepth(id, 0)

  const depthWidth: number[] = []
  for (const id of ids) {
    const depth = depthOf.get(id)!
    depthWidth[depth] = Math.max(depthWidth[depth] ?? 0, width(id))
  }
  const columnX: number[] = []
  let running = originX
  for (let depth = 0; depth < depthWidth.length; depth += 1) {
    columnX[depth] = running
    running += (depthWidth[depth] ?? DEFAULT_WIDTH) + columnGap
  }

  // ── 摆位 ────────────────────────────────────────────────────────────────
  const positions = new Map<string, { x: number; y: number }>()

  const placeChildren = (kids: readonly string[]): number => {
    let total = 0
    for (const kid of kids) total += subtree.get(kid) ?? slot(kid)
    return total + rowGap * Math.max(0, kids.length - 1)
  }

  const place = (id: string, top: number): void => {
    const depth = depthOf.get(id)!
    const own = slot(id)
    const height = subtree.get(id) ?? own
    // 只用"认自己当主父节点"的孩子 —— 与 measure() 的口径必须一致，
    // 否则高度算的是一批、摆的是另一批，父子居中会跑偏
    const kids = treeKids(id).filter((kid) => !positions.has(kid))

    if (kids.length === 0) {
      positions.set(id, { x: columnX[depth]!, y: top })
      return
    }

    // 子树比节点本身高时，把子节点整体在块内居中
    let childTop = top + Math.max(0, (height - placeChildren(kids)) / 2)
    const centers: number[] = []
    for (const kid of kids) {
      place(kid, childTop)
      const kidHeight = subtree.get(kid) ?? slot(kid)
      centers.push(childTop + kidHeight / 2)
      childTop += kidHeight + rowGap
    }

    // 父节点垂直居中于首尾子节点之间 —— 思维导图的核心观感
    const center = (centers[0]! + centers[centers.length - 1]!) / 2
    positions.set(id, { x: columnX[depth]!, y: center - own / 2 })
  }

  let cursor = originY
  for (const root of roots) {
    place(root, cursor)
    cursor += (subtree.get(root) ?? slot(root)) + branchGap
  }

  // 兜底：理论上不会走到，但布局绝不能少节点
  for (const id of ids) {
    if (positions.has(id)) continue
    positions.set(id, { x: columnX[0]!, y: cursor })
    cursor += slot(id) + rowGap
  }

  return positions
}
