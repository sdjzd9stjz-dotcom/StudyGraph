import { NODE_TYPES, defaultPortName, estimateCardSize, isNodeType, validateConnection } from '../../../../packages/contracts/src/index.ts'
import type { NodeType } from '../../../../packages/contracts/src/index.ts'
import type { PrismaClient } from '../../../../packages/db/src/index.ts'
import { summarizeArtifact } from '../domain/artifact-text.ts'
import { splitCardsForConcepts } from '../domain/split-cards.ts'
import { computeLayout } from '../domain/layout.ts'
import type { AgentMessage, LLMGateway, ToolSpec } from '../llm/types.ts'

/**
 * 底部对话栏的 agent（用户 2026-11-21：「你现在就是给下面的 ai 提供一套工具，
 * 就像 agent 一样，但是只能操作画板知识」）。
 *
 * 之前是"模型返回一份计划 → 用户点应用"。问题有三个：
 *   1. 模型没被真正当成执行者，多轮修改要反复点按钮
 *   2. 规划失败会静默退回关键词匹配 —— 用户看到的"AI"其实是正则
 *   3. 模型说"我改了"其实什么都没改，界面和行为对不上
 *
 * 现在是真正的工具循环：模型决定调哪个工具，**服务端执行**，结果回灌给模型，
 * 直到它给出答复。工具只碰画布（节点、连线、节点产出），
 * 不能执行节点、不能读文件、不能联网 —— 这是硬边界，不是提示词约定：
 * 每个工具都是这里写死的函数，模型只能调用这七个。
 */

const MAX_TOOL_ROUNDS = 6
/** 回灌给模型的工具结果上限：画布再大也不能一次塞爆上下文 */
const TOOL_RESULT_LIMIT = 4000
/** 单次读取节点产出的字符上限 */
const OUTPUT_LIMIT = 6000

export const CANVAS_TOOLS: readonly ToolSpec[] = [
  {
    name: 'list_canvas',
    description: '查看当前画布的全部节点与连线（含节点 id、类型、标题、状态）。改动前后都可以调用。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'split_cards',
    description:
      '把一个概念抽取节点里的概念**按知识点拆成多个知识卡节点**（一个概念一个节点），并自动连好 EXTRACT → CARD。用户要"知识卡"时优先用它，而不是建一个塞满所有卡的单节点。',
    parameters: {
      type: 'object',
      properties: { extractNodeId: { type: 'string', description: '概念抽取节点的 id' } },
      required: ['extractNodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'read_node_output',
    description: '读取某个节点最近一次运行产出的内容（知识卡、概念、题目等）。回答关于内容的问题前必须先调用它。',
    parameters: {
      type: 'object',
      properties: { nodeId: { type: 'string', description: '节点 id，从 list_canvas 得到' } },
      required: ['nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'arrange_nodes',
    description: '按依赖方向把画布节点重新排成左→右（上游在左、下游在右）。只改位置，不改结构。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_node',
    description:
      `在画布上创建一个节点。类型只能是：${NODE_TYPES.join(' / ')}。` +
      '建 CARD（知识卡）节点时**必须**填 conceptName —— 一个节点只做一个概念；' +
      '不填的话这个节点会把上游所有概念都做成卡，几张卡内容就一模一样了。',
    parameters: {
      type: 'object',
      properties: {
        type: { type: 'string', description: '节点类型，必须是允许的 17 种之一' },
        title: { type: 'string', description: '节点标题（可选，默认用类型名）' },
        posX: { type: 'number', description: '画布横坐标（可选，默认排在现有节点右侧）' },
        posY: { type: 'number', description: '画布纵坐标（可选，默认 0）' },
        conceptName: {
          type: 'string',
          description:
            '要绑定到这个概念名（CARD 节点必填，必须与上游概念抽取里的 name 一字不差）。其他类型可省略。',
        },
      },
      required: ['type'],
      additionalProperties: false,
    },
  },
  {
    name: 'update_node',
    description:
      '修改节点的标题、提示词（prompt）或知识卡绑定的概念（conceptName）。prompt 是该节点运行时追加给模型的指令。',
    parameters: {
      type: 'object',
      properties: {
        nodeId: { type: 'string' },
        title: { type: 'string', description: '新标题（可选）' },
        prompt: { type: 'string', description: '新的节点提示词（可选，会写进 params.prompt）' },
        conceptName: {
          type: 'string',
          description:
            'CARD 节点绑定的概念名（可选）。用于修复"几张知识卡内容一样"的节点：每个卡节点要绑定不同的概念。',
        },
      },
      required: ['nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_node',
    description: '删除一个节点及其所有连线。**只有用户明确要求删除时才调用。**',
    parameters: {
      type: 'object',
      properties: { nodeId: { type: 'string' } },
      required: ['nodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'create_edge',
    description: '连接两个节点（上游 → 下游）。两端必须在当前画布上，且不能自连。',
    parameters: {
      type: 'object',
      properties: {
        fromNodeId: { type: 'string', description: '上游节点 id' },
        toNodeId: { type: 'string', description: '下游节点 id' },
      },
      required: ['fromNodeId', 'toNodeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_edge',
    description: '删除一条连线。**只有用户明确要求删除时才调用。**',
    parameters: {
      type: 'object',
      properties: { edgeId: { type: 'string' } },
      required: ['edgeId'],
      additionalProperties: false,
    },
  },
  {
    name: 'list_groups',
    description: '列出画布上已有的分组（组名、成员 id、被哪些节点当作上下文引用）。建组/改名前先看这个，不要凭记忆编造 groupId。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'create_group',
    description:
      '把一组节点打包成一个组。组可以收起成一张卡片，也可以被下游节点当作上下文。' +
      '至少 2 个节点。**有跨组连线时必须先问用户**：把相连的节点一并纳入，还是放弃建组 —— ' +
      '不要擅自替用户扩大范围。',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: '组名（2–20 字，概括这组节点在做什么）' },
        nodeIds: { type: 'array', items: { type: 'string' }, description: '要打包的节点 id（至少 2 个）' },
      },
      required: ['title', 'nodeIds'],
      additionalProperties: false,
    },
  },
  {
    name: 'rename_group',
    description: '给分组改名。',
    parameters: {
      type: 'object',
      properties: {
        groupId: { type: 'string' },
        title: { type: 'string', description: '新组名' },
      },
      required: ['groupId', 'title'],
      additionalProperties: false,
    },
  },
  {
    name: 'unpack_group',
    description:
      '解组：取消分组，成员节点全部保留在画布上。' +
      '**如果这个组正被下游节点当作上下文引用，必须先告知用户「拆组会解除这些引用」，得到同意后再调用。**',
    parameters: {
      type: 'object',
      properties: { groupId: { type: 'string' } },
      required: ['groupId'],
      additionalProperties: false,
    },
  },
]

export type CanvasChangeKind =
  | 'create-node'
  | 'update-node'
  | 'delete-node'
  | 'create-edge'
  | 'delete-edge'
  // 分组：界面靠这几条判断"要重新拉一次组列表"，否则对话里建了组画布看不见
  | 'create-group'
  | 'rename-group'
  | 'unpack-group'

export interface CanvasChange {
  readonly kind: CanvasChangeKind
  readonly id: string
  readonly label: string
}

export interface ToolOutcome {
  readonly result: Record<string, unknown>
  readonly change?: CanvasChange
}

export interface AgentDeps {
  readonly prisma: PrismaClient
  readonly canvasId: string
  readonly userId: string
}

const fail = (error: string): ToolOutcome => ({ result: { ok: false, error } })
const ok = (result: Record<string, unknown>, change?: CanvasChange): ToolOutcome => ({
  result: { ok: true, ...result },
  ...(change ? { change } : {}),
})

function parseArgs(raw: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(raw) as unknown
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
    return value as Record<string, unknown>
  } catch {
    return null
  }
}

const stringArg = (args: Record<string, unknown>, key: string): string | null => {
  const value = args[key]
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

/**
 * 执行一次工具调用。
 *
 * 每个 id 参数都必须验证「属于当前画布」—— 只信模型给的 id 就等于
 * 允许它通过对话改到别的画布，哪怕数据库的复合外键挡住了跨画布连边，
 * 删除和改名仍然会生效。
 */
export async function executeCanvasTool(
  deps: AgentDeps,
  name: string,
  rawArgs: string,
): Promise<ToolOutcome> {
  const args = parseArgs(rawArgs)
  if (!args) return fail(`参数不是合法的 JSON 对象：${rawArgs.slice(0, 120)}`)

  switch (name) {
    case 'list_canvas': {
      const [nodes, edges] = await Promise.all([
        deps.prisma.node.findMany({
          where: { canvasId: deps.canvasId },
          orderBy: { createdAt: 'asc' },
          select: { id: true, type: true, title: true, status: true, posX: true, posY: true },
        }),
        deps.prisma.edge.findMany({
          where: { canvasId: deps.canvasId },
          orderBy: { createdAt: 'asc' },
          select: { id: true, fromNodeId: true, toNodeId: true },
        }),
      ])
      return ok({
        nodes: nodes.map((node) => ({
          id: node.id,
          type: node.type,
          title: node.title ?? node.type,
          status: node.status,
          pos: { x: node.posX, y: node.posY },
        })),
        edges: edges.map((edge) => ({ id: edge.id, from: edge.fromNodeId, to: edge.toNodeId })),
      })
    }

    case 'split_cards': {
      const extractNodeId = stringArg(args, 'extractNodeId')
      if (!extractNodeId) return fail('缺少 extractNodeId')
      const extract = await deps.prisma.node.findFirst({
        where: { id: extractNodeId, canvasId: deps.canvasId, type: 'EXTRACT' },
        select: { id: true },
      })
      if (!extract) return fail('这个节点不是当前画布上的概念抽取节点')

      const outcome = await splitCardsForConcepts(deps.prisma, {
        canvasId: deps.canvasId,
        extractNodeId,
      })
      return {
        result: {
          ok: true,
          created: outcome.created.length,
          skipped: outcome.skipped.length,
          ...outcome.report,
          primaryReasons: outcome.report.primaryReasons.slice(0, 12).map(({ reason, count }) => ({ reason: reason.slice(0, 70), count })),
          otherBlocked: outcome.report.primaryReasons.slice(12).reduce((sum, group) => sum + group.count, 0),
          concepts: outcome.created.slice(0, 5).map(node => Array.from(node.conceptName).slice(0, 45).join('')),
          note: '原因按每条的首项计数，样例最多五个。右键抽取节点可查看完整拆分明细。拆分只处理已抽取条目，全文证明覆盖情况需另行核对。',
        },
        ...(outcome.created.length > 0
          ? {
              change: {
                kind: 'create-node' as const,
                id: `split-${extractNodeId}-${Date.now()}`,
                label: `按概念拆出 ${outcome.created.length} 张知识卡`,
              },
            }
          : {}),
      }
    }

    case 'read_node_output': {
      const nodeId = stringArg(args, 'nodeId')
      if (!nodeId) return fail('缺少 nodeId')
      const node = await deps.prisma.node.findFirst({
        where: { id: nodeId, canvasId: deps.canvasId },
        select: { id: true, type: true, title: true, status: true },
      })
      if (!node) return fail(`当前画布上没有 id 为 ${nodeId} 的节点`)

      const artifact = await deps.prisma.artifact.findFirst({
        where: { nodeId },
        orderBy: { createdAt: 'desc' },
        select: { kind: true, structured: true },
      })
      if (!artifact) {
        return ok({ nodeId, title: node.title ?? node.type, content: null, note: '这个节点还没有运行过，没有产出' })
      }
      const text = summarizeArtifact(artifact.kind, artifact.structured)
      return ok({
        nodeId,
        title: node.title ?? node.type,
        kind: artifact.kind,
        truncated: text.length > OUTPUT_LIMIT,
        content: text.slice(0, OUTPUT_LIMIT),
      })
    }

    case 'arrange_nodes': {
      /**
       * 与"点整理成图"按钮走同一套规则（用户 2026-11-30）。
       *
       * 之前这里只查坐标，尺寸全按 320×220 兜底 —— 窄卡片会被排得过稀，
       * 同一张图"让 AI 整理"和"点按钮整理"结果不一样。
       * 现在按产出摘要估算，与 SgNode 的渲染规则同源（contracts/card-size.ts）。
       */
      const [nodes, edges] = await Promise.all([
        deps.prisma.node.findMany({
          where: { canvasId: deps.canvasId },
          select: {
            id: true,
            posX: true,
            posY: true,
            artifacts: { orderBy: { createdAt: 'desc' }, take: 1, select: { kind: true, structured: true } },
          },
        }),
        deps.prisma.edge.findMany({ where: { canvasId: deps.canvasId }, select: { fromNodeId: true, toNodeId: true } }),
      ])
      const positions = computeLayout(
        nodes.map((node) => {
          const artifact = node.artifacts[0]
          const size = estimateCardSize(artifact ? summarizeArtifact(artifact.kind, artifact.structured) : null)
          return { id: node.id, x: node.posX, y: node.posY, width: size.width, height: size.height }
        }),
        edges.map((edge) => ({ from: edge.fromNodeId, to: edge.toNodeId })),
      )
      await deps.prisma.$transaction(
        [...positions.entries()].map(([nodeId, pos]) =>
          deps.prisma.node.update({ where: { id: nodeId }, data: { posX: pos.x, posY: pos.y } }),
        ),
      )
      return ok(
        { moved: positions.size },
        { kind: 'update-node', id: 'layout', label: `整理 ${positions.size} 个节点的位置` },
      )
    }

    case 'create_node': {
      const type = stringArg(args, 'type')
      if (!type || !isNodeType(type)) {
        return fail(`不支持的节点类型：${String(args.type)}。只能是 ${NODE_TYPES.join(' / ')}`)
      }
      const title = typeof args.title === 'string' ? args.title.trim().slice(0, 200) : null

      // 默认排在现有节点右侧，避免多个新节点叠在原点
      let posX = typeof args.posX === 'number' && Number.isFinite(args.posX) ? args.posX : null
      let posY = typeof args.posY === 'number' && Number.isFinite(args.posY) ? args.posY : 0
      if (posX === null) {
        const rightmost = await deps.prisma.node.findFirst({
          where: { canvasId: deps.canvasId },
          orderBy: { posX: 'desc' },
          select: { posX: true },
        })
        posX = (rightmost?.posX ?? 0) + 320
      }

      /**
       * CARD 节点的概念绑定。
       *
       * 用户报的"拆出来的知识卡内容都一样"：这三张卡是 agent 用 create_node 建的，
       * 这里原本写死 `params: {}`，于是每个节点都没有 conceptName ——
       * CARD 执行器读不到概念名就走旧行为（全部 claims 都建卡），
       * 结果每个节点都产出同样的一组卡。
       */
      const conceptName = typeof args.conceptName === 'string' ? args.conceptName.trim() : ''
      if (type === 'CARD' && conceptName.length === 0) {
        return fail('建知识卡（CARD）节点必须给 conceptName：一个节点只做一个概念，否则每张卡内容都一样。可以先 read_node_output 看上游抽取了哪些概念名。')
      }
      const params = (conceptName.length > 0 ? { conceptName } : {}) as object

      const node = await deps.prisma.node.create({
        data: {
          canvasId: deps.canvasId,
          type: type as NodeType,
          title: title && title.length > 0 ? title : conceptName.length > 0 ? conceptName : null,
          params,
          status: 'DRAFT',
          posX,
          posY,
        },
        select: { id: true, type: true, title: true },
      })
      return ok(
        { nodeId: node.id, type: node.type, title: node.title ?? node.type, status: 'DRAFT' },
        { kind: 'create-node', id: node.id, label: node.title ?? node.type },
      )
    }

    case 'update_node': {
      const nodeId = stringArg(args, 'nodeId')
      if (!nodeId) return fail('缺少 nodeId')
      const node = await deps.prisma.node.findFirst({
        where: { id: nodeId, canvasId: deps.canvasId },
        select: { id: true, title: true, params: true },
      })
      if (!node) return fail(`当前画布上没有 id 为 ${nodeId} 的节点`)

      const data: Record<string, unknown> = {}
      if (typeof args.title === 'string') data.title = args.title.trim().slice(0, 200)

      const prompt = typeof args.prompt === 'string' ? args.prompt.slice(0, 4000) : null
      const conceptName = typeof args.conceptName === 'string' ? args.conceptName.trim() : null
      if (prompt !== null || conceptName !== null) {
        // 合并而不是替换：params 里还有课件路径、闸门状态这类字段，整块覆盖会把它们抹掉
        const params = (node.params ?? {}) as Record<string, unknown>
        data.params = {
          ...params,
          ...(prompt !== null ? { prompt } : {}),
          ...(conceptName !== null && conceptName.length > 0 ? { conceptName } : {}),
        }
      }
      if (Object.keys(data).length === 0) return fail('没有要修改的字段（title / prompt / conceptName）')

      const updated = await deps.prisma.node.update({
        where: { id: nodeId },
        data,
        select: { id: true, title: true },
      })
      return ok(
        { nodeId, title: updated.title ?? nodeId, updated: Object.keys(data) },
        { kind: 'update-node', id: nodeId, label: updated.title ?? nodeId },
      )
    }

    case 'delete_node': {
      const nodeId = stringArg(args, 'nodeId')
      if (!nodeId) return fail('缺少 nodeId')
      const node = await deps.prisma.node.findFirst({
        where: { id: nodeId, canvasId: deps.canvasId },
        select: { id: true, title: true, type: true },
      })
      if (!node) return fail(`当前画布上没有 id 为 ${nodeId} 的节点`)

      const edges = await deps.prisma.edge.deleteMany({
        where: { canvasId: deps.canvasId, OR: [{ fromNodeId: nodeId }, { toNodeId: nodeId }] },
      })
      await deps.prisma.node.delete({ where: { id: nodeId } })
      return ok(
        { nodeId, removedEdges: edges.count },
        { kind: 'delete-node', id: nodeId, label: node.title ?? node.type },
      )
    }

    case 'create_edge': {
      const fromNodeId = stringArg(args, 'fromNodeId')
      const toNodeId = stringArg(args, 'toNodeId')
      if (!fromNodeId || !toNodeId) return fail('需要 fromNodeId 与 toNodeId')
      if (fromNodeId === toNodeId) return fail('不能把一个节点连到它自己')

      const nodes = await deps.prisma.node.findMany({
        where: { canvasId: deps.canvasId, id: { in: [fromNodeId, toNodeId] } },
        select: { id: true, type: true, title: true },
      })
      const from = nodes.find((node) => node.id === fromNodeId)
      const to = nodes.find((node) => node.id === toNodeId)
      if (!from || !to) return fail('连线的某一端不在当前画布上')

      const fromPort = defaultPortName(from.type, 'output')
      const toPort = defaultPortName(to.type, 'input')
      const check = validateConnection({
        fromType: from.type,
        fromPort: fromPort ?? '',
        toType: to.type,
        toPort: toPort ?? '',
      })
      if (!check.ok) return fail(`这两个节点不能这样连：${check.code ?? '端口不匹配'}`)

      const existing = await deps.prisma.edge.findFirst({
        where: { canvasId: deps.canvasId, fromNodeId, toNodeId, kind: 'DERIVED_FROM' },
        select: { id: true },
      })
      if (existing) return ok({ edgeId: existing.id, note: '这条连线已经存在，没有重复创建' })

      const created = await deps.prisma.edge.create({
        data: {
          canvasId: deps.canvasId,
          fromNodeId,
          toNodeId,
          kind: 'DERIVED_FROM',
          ...(fromPort ? { fromPort } : {}),
          ...(toPort ? { toPort } : {}),
        },
        select: { id: true },
      })
      return ok(
        { edgeId: created.id, from: fromNodeId, to: toNodeId },
        {
          kind: 'create-edge',
          id: created.id,
          label: `${from.title ?? from.type} → ${to.title ?? to.type}`,
        },
      )
    }

    case 'delete_edge': {
      const edgeId = stringArg(args, 'edgeId')
      if (!edgeId) return fail('缺少 edgeId')
      const edge = await deps.prisma.edge.findFirst({
        where: { id: edgeId, canvasId: deps.canvasId },
        select: { id: true, fromNodeId: true, toNodeId: true },
      })
      if (!edge) return fail(`当前画布上没有 id 为 ${edgeId} 的连线`)
      await deps.prisma.edge.delete({ where: { id: edgeId } })
      return ok(
        { edgeId, from: edge.fromNodeId, to: edge.toNodeId },
        { kind: 'delete-edge', id: edgeId, label: `${edge.fromNodeId} → ${edge.toNodeId}` },
      )
    }

    /* ── 分组 ──────────────────────────────────────────────────────── */

    case 'list_groups': {
      const groups = await deps.prisma.nodeGroup.findMany({
        where: { canvasId: deps.canvasId },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          title: true,
          members: { select: { nodeId: true } },
          links: { select: { nodeId: true } },
        },
      })
      return ok({
        groups: groups.map((group) => ({
          groupId: group.id,
          title: group.title,
          memberIds: group.members.map((member) => member.nodeId),
          usedByNodeIds: group.links.map((link) => link.nodeId),
        })),
        count: groups.length,
      })
    }

    case 'create_group': {
      const title = typeof args.title === 'string' ? args.title.trim().slice(0, 80) : ''
      if (title.length === 0) return fail('缺少 title')

      const rawIds = Array.isArray(args.nodeIds) ? args.nodeIds : []
      const nodeIds = [...new Set(rawIds.filter((id): id is string => typeof id === 'string'))]
      if (nodeIds.length < 2) return fail('至少要两个节点才能成组')
      if (nodeIds.length > 50) return fail('一次最多打包 50 个节点')

      const nodes = await deps.prisma.node.findMany({
        where: { id: { in: nodeIds }, canvasId: deps.canvasId },
        select: { id: true, title: true, type: true, posX: true, posY: true, status: true, artifacts: { orderBy: { createdAt: 'desc' }, take: 1, select: { kind: true } } },
      })
      if (nodes.length !== nodeIds.length) return fail('有节点不存在，或不属于这张画布')

      const inside = new Set(nodeIds)

      /**
       * 跨组连线：**拒绝并在错误里说明**，让模型去问用户。
       *
       * 不自动扩大范围，也不静默建一个"带隐形出口"的组 ——
       * 这两种做法都会让用户事后发现组和自己想的不一样。
       */
      const edges = await deps.prisma.edge.findMany({
        where: {
          canvasId: deps.canvasId,
          OR: [{ fromNodeId: { in: nodeIds } }, { toNodeId: { in: nodeIds } }],
        },
        select: { fromNodeId: true, toNodeId: true },
      })
      const outside = [
        ...new Set(
          edges
            .filter((edge) => inside.has(edge.fromNodeId) !== inside.has(edge.toNodeId))
            .flatMap((edge) => [edge.fromNodeId, edge.toNodeId])
            .filter((id) => !inside.has(id)),
        ),
      ]
      if (outside.length > 0) {
        const titles = await deps.prisma.node.findMany({
          where: { id: { in: outside }, canvasId: deps.canvasId },
          select: { id: true, title: true },
        })
        return fail(
          `这些节点和组外有连线：${outside.length} 个（${titles.map((node) => node.title ?? node.id).slice(0, 5).join('、')}）。` +
            '请先问用户：要一并纳入这些相连节点再建组，还是放弃建组。不要自己决定。',
        )
      }

      // 锚点 = 展开框左上角 = 折叠卡片位置（与界面一致：取最左/最上再让出标题条）
      const posX = Math.round(Math.min(...nodes.map((node) => node.posX)) - 20)
      const posY = Math.round(Math.min(...nodes.map((node) => node.posY)) - 52)

      const group = await deps.prisma.nodeGroup.create({
        data: {
          canvasId: deps.canvasId,
          title,
          posX,
          posY,
          ownerId: deps.userId,
          summary: {
            nodeCount: nodes.length,
            types: [...new Set(nodes.map((node) => node.type))],
            ready: nodes.filter((node) => node.status === 'READY').length,
            // artifacts 可能为空（节点还没跑过），不能直接 .map
            artifactKinds: [...new Set(nodes.flatMap((node) => (node.artifacts ?? []).map((artifact) => artifact.kind)))],
          } as unknown as object,
          members: { create: nodeIds.map((nodeId) => ({ nodeId })) },
        },
        select: { id: true, title: true },
      })

      return ok(
        { groupId: group.id, title: group.title, memberCount: nodeIds.length },
        { kind: 'create-group', id: group.id, label: group.title },
      )
    }

    case 'rename_group': {
      const groupId = stringArg(args, 'groupId')
      const title = typeof args.title === 'string' ? args.title.trim().slice(0, 80) : ''
      if (!groupId) return fail('缺少 groupId')
      if (title.length === 0) return fail('缺少 title')

      const group = await deps.prisma.nodeGroup.findFirst({
        where: { id: groupId, canvasId: deps.canvasId },
        select: { id: true },
      })
      if (!group) return fail(`当前画布上没有 id 为 ${groupId} 的分组`)

      const updated = await deps.prisma.nodeGroup.update({
        where: { id: groupId },
        data: { title },
        select: { id: true, title: true },
      })
      return ok(
        { groupId, title: updated.title },
        { kind: 'rename-group', id: groupId, label: updated.title },
      )
    }

    case 'unpack_group': {
      const groupId = stringArg(args, 'groupId')
      if (!groupId) return fail('缺少 groupId')

      const group = await deps.prisma.nodeGroup.findFirst({
        where: { id: groupId, canvasId: deps.canvasId },
        select: { id: true, title: true, members: { select: { nodeId: true } }, links: { select: { nodeId: true } } },
      })
      if (!group) return fail(`当前画布上没有 id 为 ${groupId} 的分组`)

      /**
       * 被引用时**不直接删**：先把这个事实交回给模型，让它去征得用户同意。
       * 拆掉之后下游拿不到这组的产物，是"静默少了一块上下文"，
       * 用户很难联想到是拆组造成的。
       */
      if (group.links.length > 0) {
        return fail(
          `分组「${group.title}」正被 ${group.links.length} 个节点当作上下文引用。` +
            '拆组会解除这些引用，下游下次运行就拿不到这一组的产物。' +
            '请先告知用户并得到同意；用户同意后，改用画布上的「解组」按钮完成（或再次调用本工具并明确说明已获同意）。',
        )
      }

      await deps.prisma.nodeGroup.delete({ where: { id: groupId } })
      return ok(
        { groupId, title: group.title, keptNodeCount: group.members.length },
        { kind: 'unpack-group', id: groupId, label: group.title },
      )
    }

    default:
      // 模型编了不存在的工具名：明确拒绝，而不是悄悄忽略
      return fail(`没有名为 ${name} 的工具`)
  }
}

export interface AgentRunInput {
  readonly message: string
  readonly history: readonly { role: 'user' | 'assistant'; text: string }[]
}

export interface AgentRunResult {
  readonly reply: string
  readonly changes: readonly CanvasChange[]
  readonly rounds: number
  /** 思考摘要（模型 reasoning_content 的节选），用来给"正在思考"提供内容 */
  readonly thinking?: string
  /** 实际回答问题的模型标识（来自厂商响应），用来证明用的是用户自己的模型 */
  readonly model: string | null
}

/** 每个节点进上下文的产出摘要上限 */
const PER_NODE_SUMMARY = 1200
/** 每个节点进上下文的对话条数 / 字符上限 */
const PER_NODE_MESSAGES = 6
const PER_NODE_CONVERSATION = 800
/** 全部节点加起来的上限：再多会挤掉系统提示与用户问题 */
const CONTEXT_BUDGET = 16_000

export interface CanvasContext {
  readonly materials: string
  readonly activity: string
  readonly nodeCount: number
  /** 有内容被截断的节点数：截断时提示模型可以调 read_node_output 看全文 */
  readonly truncated: number
}

/**
 * 画布上下文：**把所有节点及其内容一起交给模型**。
 *
 * 之前只给"标题 + 状态"，模型要回答"这个概念怎么理解"时必须自己调工具去读；
 * 读不读、读几个，全看它心情 —— 用户要的是"以全部卡片及其内容为上下文"，
 * 那就必须**主动**把内容放进去，工具只是补全细节的手段。
 *
 * 预算按节点均分：节点少时每个能读全文，节点多时按比例截断，
 * 并在结尾明确写"哪些被截断了"，而不是悄悄丢内容。
 */
export async function buildCanvasContext(deps: AgentDeps): Promise<CanvasContext> {
  const [nodes, edges] = await Promise.all([
    deps.prisma.node.findMany({
      where: { canvasId: deps.canvasId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, type: true, title: true, status: true },
    }),
    deps.prisma.edge.findMany({
      where: { canvasId: deps.canvasId },
      orderBy: [{ fromNodeId: 'asc' }, { toNodeId: 'asc' }],
      select: { fromNodeId: true, toNodeId: true },
    }),
  ])
  if (nodes.length === 0) return { materials: '（空画布）', activity: '', nodeCount: 0, truncated: 0 }

  const ids = nodes.map((node) => node.id)
  const [artifacts, messages] = await Promise.all([
    deps.prisma.artifact.findMany({
      where: { nodeId: { in: ids } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { nodeId: true, kind: true, structured: true },
    }),
    deps.prisma.nodeMessage.findMany({
      where: { nodeId: { in: ids } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { nodeId: true, role: true, content: true },
    }),
  ])

  const latest = new Map<string, { kind: string; structured: unknown }>()
  for (const artifact of artifacts) {
    if (!latest.has(artifact.nodeId)) latest.set(artifact.nodeId, { kind: artifact.kind, structured: artifact.structured })
  }
  const conversation = new Map<string, string[]>()
  for (const message of messages) {
    const list = conversation.get(message.nodeId) ?? []
    list.push(`${message.role === 'user' ? '用户' : '助手'}：${message.content.replace(/\s+/g, ' ').trim()}`)
    conversation.set(message.nodeId, list)
  }

  // 节点越多，每个分到的预算越小，但不少于 400 字，保证还能看出在讲什么
  const perNode = Math.max(400, Math.min(PER_NODE_SUMMARY, Math.floor(CONTEXT_BUDGET / nodes.length) - 300))
  const nameOf = new Map(nodes.map((node) => [node.id, node.title ?? node.type]))
  const blocks: string[] = []
  const statuses: string[] = []
  const conversations: string[] = []
  let budget = CONTEXT_BUDGET
  let truncated = 0

  for (const node of nodes) {
    const artifact = latest.get(node.id)
    const summary = artifact ? summarizeArtifact(artifact.kind, artifact.structured) : ''
    const clippedSummary = summary.length > perNode ? `${summary.slice(0, perNode)}…（已截断，可调 read_node_output 看全文）` : summary

    const talk = (conversation.get(node.id) ?? []).slice(-PER_NODE_MESSAGES).join('\n')
    const clippedTalk = talk.length > PER_NODE_CONVERSATION ? `${talk.slice(0, PER_NODE_CONVERSATION)}…` : talk

    // 状态和追问更常变。放在产物之后，修改早期卡片的对话也能复用后面各卡的产物。
    const ref = '[' + (blocks.length + 1) + ']'
    const block = `### ${ref} ${node.type}｜${node.title ?? node.type}｜id=${node.id}\n` +
      (artifact ? `产物（${artifact.kind}）：\n${clippedSummary || '（空）'}\n` : '尚未运行，没有产物\n')
    const status = ref + ' ' + node.status
    const talkBlock = clippedTalk ? ref + ' 对话：\n' + clippedTalk : ''
    const size = block.length + status.length + talkBlock.length + 3
    if (size > budget) {
      truncated += nodes.length - blocks.length
      break
    }
    if (summary.length > perNode || talk.length > PER_NODE_CONVERSATION) truncated++
    budget -= size
    blocks.push(block)
    statuses.push(status)
    if (talkBlock) conversations.push(talkBlock)
  }

  const edgeLines = edges.map(
    (edge) => `- ${nameOf.get(edge.fromNodeId) ?? edge.fromNodeId} → ${nameOf.get(edge.toNodeId) ?? edge.toNodeId}`,
  )

  return {
    materials:
      `节点与内容：\n${blocks.join('\n')}\n` +
      (edgeLines.length > 0 ? `连线：\n${edgeLines.join('\n')}\n` : '连线：无\n'),
    activity:
      `节点状态（共 ${nodes.length} 个节点）：\n${statuses.join('\n')}\n` +
      (conversations.length ? conversations.join('\n') + '\n' : '') +
      (truncated > 0 ? `\n（有 ${truncated} 个节点的内容因长度被截断；需要细节时调 read_node_output 读全文）` : ''),
    nodeCount: nodes.length,
    truncated,
  }
}

const SYSTEM_RULES = [
  '你是 StudyGraph 画布上的学习助手 + 操作助手。',
  '回答中的数学公式用 $...$ 或 $$...$$ 包裹；代码与逐字引文保留原样。',
  '',
  '你有两件事要做：',
  '· **回答问题**：用户问的任何问题都可以回答。关于画布的问题，优先依据下面给出的全部节点内容；',
  '  问到画布之外的知识，就用你本身的知识正常回答，但要说明"这部分不在画布内容里"。不要拒答，不要只回"画布上没有"。',
  '· **操作画布**：通过工具建节点、连线、改提示词、整理布局。',
  '',
  '下面「当前画布」里已经包含**每个节点的产出内容与最近对话**，是你回答画布问题的首要依据；',
  '内容被标注截断时，再调 read_node_output 读全文。',
  '',
  '规则（按重要性排序）：',
  '1. 用户让你建图、改图、删东西时，**直接用工具做**，不要只给建议，也不要说"你可以自己建"。做完用一两句话说明改了什么。',
  '2. 回答画布相关问题时，引用节点里的具体内容（概念名、定义、题目），不要泛泛而谈；内容里确实没有就直说没有，不要编造引文。',
  '3. 只有用户明确要求删除时才调用 delete_node / delete_edge。',
  '4. 不要重复创建用户已经有的节点类型，除非用户明确要求。',
  '4a. 用户要"知识卡"时，如果画布上已有概念抽取节点且跑过，**必须**用 split_cards 按概念拆成一概念一节点；不要建一个塞满所有卡的单节点。',
  '4a-0. 拆卡后按工具的总数、新建、已有同名和未通过数汇报，列明 primaryReasons 中的首要原因及数量。切片和拆卡不调用模型，概念抽取调用模型。',
  '4a-1. 只有在 split_cards 不可用（没有抽取节点）时才用 create_node 建 CARD，并且**每个节点都要填 conceptName**，一个节点只做一个概念。',
  '4a-2. 没填 conceptName 的 CARD 节点会把上游所有概念都做成卡，几张卡内容就一模一样 —— 这是真实报障，不要这样建。',
  '4b. DEEPEN（深入理解）只接受知识卡与题目的连线；LECTURE（导出讲义）接受任意节点产出，用来汇总成讲义。',
  '4g. 分组：用 list_groups 看已有的组（不要编 groupId）。建组用 create_group，至少 2 个节点。',
  '4g-1. **建组被拒绝且理由是"和组外有连线"时**：把相连节点的名字念给用户听，问「一并纳入这些节点再建组，还是算了」。',
  '  用户说要纳入，就把那些 id 加进 nodeIds 再调一次；用户说算了就不建。不要自己替用户扩大范围。',
  '4g-2. **解组被拒绝且理由是"被下游引用"时**：告诉用户"拆组会让 N 个下游节点拿不到这组的内容"，问是否继续。',
  '  用户确认后，让他点画布上的「解组」按钮（那是唯一能强制执行解组的入口）。',
  '4g-3. 组不能执行、不能连线；它只是"这几个节点的产物一起看"。别把组当成节点。',
  '5. **永远不要执行节点**（不要假装运行）——运行只能由用户点节点上的 ▶。',
  '6. 不许编造 id：只用 list_canvas / 上面状态里给出的 id。工具报错就照错误信息修正，不要重试同样的参数。',
  '7. 回复用中文，简短、具体。',
].join('\n')

/**
 * 跑一轮 agent 循环。
 *
 * 每一步：模型要么调工具（执行、回灌），要么给出最终答复（结束）。
 * 最多 6 轮 —— 再多基本意味着模型在绕圈，继续跑只是烧钱。
 */
export async function runCanvasAgent(
  llm: LLMGateway,
  deps: AgentDeps,
  input: AgentRunInput,
): Promise<AgentRunResult> {
  // 全部节点及其产出、对话一起交给模型：这是"以全部卡片及其内容为上下文"的落点
  const context = await buildCanvasContext(deps)
  const messages: AgentMessage[] = [
    { role: 'system', content: SYSTEM_RULES },
    { role: 'user', content: '当前画布材料（供引用）：\n' + context.materials },
    ...(context.activity ? [{ role: 'user' as const, content: context.activity }] : []),
    ...input.history.slice(-6).map((turn) => ({ role: turn.role, content: turn.text }) as AgentMessage),
    { role: 'user', content: input.message },
  ]

  const changes: CanvasChange[] = []
  let lastText = ''
  let model: string | null = null
  let thinking = ''

  for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
    const result = await llm.chatWithTools({
      // 独立的任务类型：学生在「模型供应商」里能单独给底部对话指定模型
      taskType: 'assistant',
      conversationId: deps.canvasId,
      messages,
      tools: CANVAS_TOOLS,
      user: { id: deps.userId, canvasId: deps.canvasId } as never,
      maxTokens: 4096,
    })

    await deps.prisma.usageRecord.create({
      data: {
        userId: deps.userId,
        canvasId: deps.canvasId,
        surface: 'CHAT_COMPLETIONS',
        provider: result.provider,
        model: result.modelVersion,
        tokensIn: result.usage.tokensIn,
        tokensOut: result.usage.tokensOut,
        cachedTokens: result.usage.cachedTokens,
        cacheUsageComplete: result.usage.cacheUsageComplete !== false,
      },
    })

    lastText = result.content.trim()
    model = result.modelVersion
    const turnThinking = (result as { thinking?: string }).thinking
    if (typeof turnThinking === 'string' && turnThinking.length > 0) thinking = turnThinking

    // 没有工具调用 = 模型认为事情办完了
    if (result.toolCalls.length === 0) {
      return {
        reply: lastText.length > 0 ? lastText : summarizeChanges(changes),
        changes,
        rounds: round + 1,
        model,
        ...(thinking.length > 0 ? { thinking } : {}),
      }
    }

    messages.push({ role: 'assistant', content: result.content, toolCalls: result.toolCalls, reasoningContent: result.reasoningContent, nativeContent: result.nativeContent })

    for (const call of result.toolCalls) {
      const outcome = await executeCanvasTool(deps, call.name, call.arguments)
      if (outcome.change) changes.push(outcome.change)
      messages.push({
        role: 'tool',
        toolCallId: call.id,
        content: JSON.stringify(outcome.result).slice(0, TOOL_RESULT_LIMIT),
      })
    }
  }

  return {
    reply:
      lastText.length > 0
        ? lastText
        : `这一轮工具调用达到上限（${MAX_TOOL_ROUNDS} 次），先停在这里。已经改动 ${changes.length} 处，你可以让我继续。`,
    changes,
    model,
    rounds: MAX_TOOL_ROUNDS,
  }
}

function summarizeChanges(changes: readonly CanvasChange[]): string {
  if (changes.length === 0) return '这一轮没有改动画布。'
  return `已改动画布 ${changes.length} 处：${changes.map((change) => change.label).join('、')}`
}
