import type { Prisma } from '@prisma/client'
import { isNodeType, NODE_TYPES, NODE_LABELS } from '../../../../packages/contracts/src/node-types.ts'
import type { PrismaClient } from '../../../../packages/db/src/index.ts'

const READ_AHEAD = 25

export const canvasListParameters = {
  type: 'object',
  properties: {
    section: { type: 'string', enum: ['nodes', 'edges'], description: '要翻页的清单。不传则看节点和连线概览。' },
    query: { type: 'string', description: '按一个节点的标题或其中一段文字查找完整 ID，也可以传节点类型（如 CARD）。查多个标题时可并行调用。' },
    titles: { type: 'array', items: { type: 'string' }, maxItems: 20, description: '已知多个完整标题时一次查这些标题（最多 20 个），与 query 二选一。' },
    nodeId: { type: 'string', description: '只列出连接到这个节点的边。' },
    after: { type: 'string', description: '续页时传上一页的 nextNodesAfter 或 nextEdgesAfter，同时传对应 section，并保留原查询条件。' },
  },
  additionalProperties: false,
} as const

// 按序列化后的完整记录计费，转义字符也占空间。游标指向已交付的最后一行。
function pageRows<T extends { id: string }>(rows: T[], budget: number) {
  let size = 0
  const items: T[] = []
  for (const row of rows) {
    const cost = JSON.stringify(row).length + 1
    if (items.length === READ_AHEAD || (items.length && size + cost > budget)) break
    items.push(row)
    size += cost
  }
  return { items, after: items.length < rows.length ? items.at(-1)!.id : null }
}

export async function listCanvasPage(prisma: PrismaClient, canvasId: string, args: Record<string, unknown>, budget: number) {
  for (const field of ['query', 'nodeId', 'after']) {
    if (args[field] !== undefined && (typeof args[field] !== 'string' || !args[field].trim())) {
      return { ok: false, error: `${field} 需要非空字符串` }
    }
  }
  const titles = args.titles
  if (titles !== undefined && (!Array.isArray(titles) || !titles.length || titles.length > 20 ||
      titles.some(title => typeof title !== 'string' || !title.trim()))) return { ok: false, error: 'titles 需要 1–20 个非空标题' }
  const names: string[] | undefined = titles?.map((t: string) => t.trim())
  const query = (args.query as string | undefined)?.trim()
  const nodeId = (args.nodeId as string | undefined)?.trim()
  const after = args.after as string | undefined
  const section = args.section ?? (query || names ? 'nodes' : nodeId ? 'edges' : undefined)
  if ((section !== undefined && section !== 'nodes' && section !== 'edges') ||
      ((query || names) && section !== 'nodes') || (nodeId && section !== 'edges') || (after && !section) || (query && names)) {
    return { ok: false, error: '标题或关键词请择一查询，并使用 nodes，按节点查连线请用 edges；续页需要指定其中一个 section。' }
  }

  const where = { canvasId, ...(after && { id: { gt: after } }) }
  const order = { orderBy: { id: 'asc' as const }, take: READ_AHEAD + 1 }
  const matches: Prisma.NodeWhereInput[] = []
  if (names) matches.push({ title: { in: names } })
  if (query) {
    // PostgreSQL 的 contains 使用 LIKE，数学标题中的下划线和百分号需按字面匹配。
    matches.push({ title: { contains: query.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } })
    const type = query.toUpperCase()
    if (isNodeType(type)) matches.push({ type })
  }
  const unnamedTypes = NODE_TYPES.filter(type => names
    ? names.includes(NODE_LABELS[type]) || names.includes(type)
    : query && NODE_LABELS[type].includes(query))
  if (unnamedTypes.length) matches.push({ title: null, type: { in: unnamedTypes } })

  const [nodes, edges] = await Promise.all([
    section === 'edges' ? [] : prisma.node.findMany({
      where: { ...where, ...(matches.length > 0 && { OR: matches }) }, ...order,
      select: { id: true, type: true, title: true, status: true, posX: true, posY: true },
    }),
    section === 'nodes' ? [] : prisma.edge.findMany({
      where: { ...where, ...(nodeId && { OR: [{ fromNodeId: nodeId }, { toNodeId: nodeId }] }) }, ...order,
      select: { id: true, fromNodeId: true, toNodeId: true },
    }),
  ])
  const pageBudget = Math.floor((budget - 256) / (section ? 1 : 2))
  const nodePage = pageRows(nodes.map(n => ({ id: n.id, title: n.title ?? NODE_LABELS[n.type], type: n.type, status: n.status, pos: { x: n.posX, y: n.posY } })), pageBudget)
  const edgePage = pageRows(edges.map(e => ({ id: e.id, from: e.fromNodeId, to: e.toNodeId })), pageBudget)
  return {
    ok: true,
    ...(section !== 'edges' && { nodes: nodePage.items, nextNodesAfter: nodePage.after }),
    ...(section !== 'nodes' && { edges: edgePage.items, nextEdgesAfter: edgePage.after }),
  }
}
