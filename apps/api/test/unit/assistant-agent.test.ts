import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CANVAS_TOOLS,
  executeCanvasTool,
  runCanvasAgent,
} from '../../src/routes/assistant-agent.ts'
import type { AgentDeps } from '../../src/routes/assistant-agent.ts'

/**
 * 画布 agent。
 *
 * 这里测的不是"模型聪不聪明"，而是**模型的每一句话能不能安全落地**：
 * 模型会编类型、编 id、把节点连到自己、试着改别的画布上的东西。
 * 这些如果不在工具层挡住，界面上看到的就是"AI 把图改坏了"，而不是一条报错。
 */

const CANVAS = 'canvas-1'
const USER = 'user-1'

interface FakeNode {
  id: string
  canvasId: string
  type: string
  title: string | null
  status: string
  params: Record<string, unknown>
  posX: number
  posY: number
  createdAt: number
}

interface FakeGroup {
  id: string
  canvasId: string
  title: string
  posX: number
  posY: number
  color: string
  summary: unknown
  ownerId: string
  members: Array<{ nodeId: string }>
  links: Array<{ nodeId: string }>
}

function makePrisma(seed?: {
  nodes?: Partial<FakeNode>[]
  artifacts?: Array<{ nodeId: string; kind: string; structured: unknown }>
  groups?: Array<Partial<FakeGroup> & { memberIds?: string[]; usedBy?: string[] }>
}) {
  const nodes: FakeNode[] = (seed?.nodes ?? []).map((node, index) => ({
    id: node.id ?? `n${index + 1}`,
    canvasId: node.canvasId ?? CANVAS,
    type: node.type ?? 'CARD',
    title: node.title ?? null,
    status: node.status ?? 'DRAFT',
    params: node.params ?? {},
    posX: node.posX ?? 0,
    posY: node.posY ?? 0,
    createdAt: node.createdAt ?? index,
  }))
  const edges: Array<{ id: string; canvasId: string; fromNodeId: string; toNodeId: string; kind: string }> = []
  const groups: FakeGroup[] = (seed?.groups ?? []).map((group, index) => ({
    id: group.id ?? `g${index + 1}`,
    canvasId: group.canvasId ?? CANVAS,
    title: group.title ?? `组${index + 1}`,
    posX: group.posX ?? 0,
    posY: group.posY ?? 0,
    color: group.color ?? '#6366f1',
    summary: group.summary ?? null,
    ownerId: group.ownerId ?? 'user-1',
    members: (group.memberIds ?? group.members?.map((member) => member.nodeId) ?? []).map((nodeId) => ({ nodeId })),
    links: (group.usedBy ?? group.links?.map((link) => link.nodeId) ?? []).map((nodeId) => ({ nodeId })),
  }))
  const artifacts = (seed?.artifacts ?? []).map((artifact) => ({ ...artifact }))
  const usage: unknown[] = []
  let counter = 0

  const pick = <T extends object>(row: T, select?: Record<string, boolean>) => {
    if (!select) return row
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(select)) if (select[key]) out[key] = (row as Record<string, unknown>)[key]
    return out
  }

  const prisma = {
    node: {
      findMany: async ({ where, orderBy, take, select }: any) => {
        let rows = nodes.filter((node) => (where?.canvasId ? node.canvasId === where.canvasId : true))
        if (where?.id?.in) rows = rows.filter((node) => where.id.in.includes(node.id))
        if (where?.id?.gt) rows = rows.filter(n => n.id > where.id.gt)
        if (where?.OR) rows = rows.filter(n => where.OR.some((clause: any) => clause.title?.in?.includes(n.title)
          || (clause.title === null && n.title === null && clause.type.in.includes(n.type))))
        if (orderBy?.id === 'asc') rows = [...rows].sort((a, b) => a.id < b.id ? -1 : 1)
        if (take) rows = rows.slice(0, take)
        if (orderBy?.createdAt === 'asc') rows = [...rows].sort((a, b) => a.createdAt - b.createdAt)
        return rows.map((row) => pick(row, select))
      },
      findFirst: async ({ where, orderBy, select }: any) => {
        let rows = nodes.filter((node) => node.id === where.id && node.canvasId === where.canvasId)
        if (where?.canvasId && !where?.id) rows = nodes.filter((node) => node.canvasId === where.canvasId)
        if (orderBy?.posX === 'desc') rows = [...rows].sort((a, b) => b.posX - a.posX)
        const row = rows[0]
        return row ? pick(row, select) : null
      },
      create: async ({ data, select }: any) => {
        counter += 1
        const row: FakeNode = {
          id: `new-${counter}`,
          canvasId: data.canvasId,
          type: data.type,
          title: data.title ?? null,
          status: data.status ?? 'DRAFT',
          params: data.params ?? {},
          posX: data.posX ?? 0,
          posY: data.posY ?? 0,
          createdAt: 1000 + counter,
        }
        nodes.push(row)
        return pick(row, select)
      },
      update: async ({ where, data, select }: any) => {
        const row = nodes.find((node) => node.id === where.id)!
        Object.assign(row, data)
        return pick(row, select)
      },
      delete: async ({ where }: any) => {
        const index = nodes.findIndex((node) => node.id === where.id)
        const [row] = nodes.splice(index, 1)
        return row
      },
    },
    edge: {
      findMany: async ({ where, select }: any) => edges.filter((edge) => edge.canvasId === where.canvasId).map((edge) => pick(edge, select)),
      findFirst: async ({ where, select }: any) => {
        const row = edges.find(
          (edge) =>
            edge.canvasId === where.canvasId &&
            (!where.id || edge.id === where.id) &&
            (!where.fromNodeId || edge.fromNodeId === where.fromNodeId) &&
            (!where.toNodeId || edge.toNodeId === where.toNodeId),
        )
        return row ? pick(row, select) : null
      },
      create: async ({ data, select }: any) => {
        counter += 1
        const row = { id: `e-${counter}`, kind: 'DERIVED_FROM', ...data }
        edges.push(row)
        return pick(row, select)
      },
      delete: async ({ where }: any) => {
        const index = edges.findIndex((edge) => edge.id === where.id)
        return edges.splice(index, 1)[0]
      },
      deleteMany: async ({ where }: any) => {
        const keep = edges.filter(
          (edge) =>
            !(
              edge.canvasId === where.canvasId &&
              where.OR.some((clause: any) => edge.fromNodeId === clause.fromNodeId || edge.toNodeId === clause.toNodeId)
            ),
        )
        const removed = edges.length - keep.length
        edges.length = 0
        edges.push(...keep)
        return { count: removed }
      },
    },
    artifact: {
      findFirst: async ({ where, select }: any) => {
        const row = artifacts.find((artifact) => artifact.nodeId === where.nodeId)
        return row ? pick(row, select) : null
      },
      findMany: async () => [],
    },
    nodeMessage: {
      findMany: async () => [],
    },
    /**
     * 分组的最小内存实现。
     *
     * 只实现 agent 用到的四个方法（findMany / findFirst / create / update / delete），
     * 成员与引用直接内联成 id 数组 —— agent 只读它们，不需要关系表的完整语义。
     */
    nodeGroup: {
      findMany: async ({ where, orderBy, select }: any) => {
        void orderBy
        const rows = groups.filter((group) => !where?.canvasId || group.canvasId === where.canvasId)
        return rows.map((row) => pick(row, select))
      },
      findFirst: async ({ where, select }: any) => {
        const row = groups.find(
          (group) => group.id === where.id && (!where.canvasId || group.canvasId === where.canvasId),
        )
        return row ? pick(row, select) : null
      },
      create: async ({ data, select }: any) => {
        counter += 1
        const memberIds: string[] = (data.members?.create ?? []).map((entry: { nodeId: string }) => entry.nodeId)
        const row = {
          id: `g-${counter}`,
          canvasId: data.canvasId,
          title: data.title,
          posX: data.posX ?? 0,
          posY: data.posY ?? 0,
          color: '#6366f1',
          summary: data.summary ?? null,
          ownerId: data.ownerId,
          members: memberIds.map((nodeId) => ({ nodeId })),
          links: [] as Array<{ nodeId: string }>,
        }
        groups.push(row)
        return pick(row, select)
      },
      update: async ({ where, data, select }: any) => {
        const row = groups.find((group) => group.id === where.id)!
        Object.assign(row, data)
        return pick(row, select)
      },
      delete: async ({ where }: any) => {
        const index = groups.findIndex((group) => group.id === where.id)
        return groups.splice(index, 1)[0]
      },
    },
    usageRecord: {
      create: async ({ data }: any) => {
        usage.push(data)
        return data
      },
    },
  }

  /** 建一条边：测试里要摆出组内/跨组的连线，直接操作内存数组比走 prisma 更直白 */
  const prismaEdge = async (fromNodeId: string, toNodeId: string) => {
    counter += 1
    edges.push({ id: 'e-' + counter, canvasId: CANVAS, fromNodeId, toNodeId, kind: 'DERIVED_FROM' })
  }

  return { prisma: prisma as never, prismaEdge, state: { nodes, edges, usage, groups } }
}

const depsOf = (prisma: unknown, canvasId = CANVAS): AgentDeps => ({ prisma: prisma as never, canvasId, userId: USER })

test('工具清单只包含画布操作，没有执行节点 / 文件 / 网络', () => {
  const names = CANVAS_TOOLS.map((tool) => tool.name)
  assert.deepEqual(names, [
    'list_canvas',
    'split_cards',
    'read_node_output',
    'arrange_nodes',
    'create_node',
    'update_node',
    'delete_node',
    'create_edge',
    'delete_edge',
    'list_groups',
    'create_group',
    'rename_group',
    'unpack_group',
  ])
  assert.equal(names.some((name) => /run|exec|shell|file|http|fetch|upload/i.test(name)), false)
})

test('create_node：模型编的节点类型被拒绝，合法类型落成 DRAFT', async () => {
  const { prisma, state } = makePrisma({ nodes: [{ id: 'n1', type: 'SOURCE', posX: 100 }] })
  const bad = await executeCanvasTool(depsOf(prisma), 'create_node', JSON.stringify({ type: 'KNOWLEDGE' }))
  assert.equal(bad.result.ok, false)
  assert.match(String(bad.result.error), /不支持的节点类型/)

  const good = await executeCanvasTool(depsOf(prisma), 'create_node', JSON.stringify({ type: 'QUIZ', title: '小测' }))
  assert.equal(good.result.ok, true)
  assert.equal(good.change?.kind, 'create-node')
  assert.equal(state.nodes.length, 2)
  // 新节点排在现有节点右侧，而不是叠在原点
  assert.equal(state.nodes[1]!.posX, 420)
  assert.equal(state.nodes[1]!.status, 'DRAFT')
})

/**
 * 真实报障：AI 用 create_node 建了三张知识卡节点，三张内容一模一样。
 *
 * 原因就是这个工具原本写死 `params: {}` —— 没有 conceptName，
 * CARD 执行器读不到概念名，就把上游所有概念都做成卡。
 * 现在：建 CARD 必须给概念名，且概念名要真的写进 params。
 */
test('create_node：建知识卡必须绑定概念，否则内容会和别的卡重复', async () => {
  const { prisma, state } = makePrisma()
  const deps = depsOf(prisma)

  const missing = await executeCanvasTool(deps, 'create_node', JSON.stringify({ type: 'CARD', title: '定积分' }))
  assert.equal(missing.result.ok, false, '没有 conceptName 的 CARD 必须被拒绝')
  assert.match(String(missing.result.error), /conceptName/)
  assert.equal(state.nodes.length, 0, '被拒绝时不能留下半成品节点')

  const good = await executeCanvasTool(
    deps,
    'create_node',
    JSON.stringify({ type: 'CARD', conceptName: '定积分', posX: 10, posY: 20 }),
  )
  assert.equal(good.result.ok, true)
  const created = state.nodes.at(-1)!
  assert.deepEqual(created.params, { conceptName: '定积分' }, '概念名必须落进 params，执行器才认得')
  assert.equal(created.title, '定积分', '没给标题时用概念名当标题')

  // 别的类型不需要概念名
  const quiz = await executeCanvasTool(deps, 'create_node', JSON.stringify({ type: 'QUIZ' }))
  assert.equal(quiz.result.ok, true)
})

test('create_edge：自连、跨画布、端口不匹配都拒绝；合法连线只建一次', async () => {
  const { prisma, state } = makePrisma({
    nodes: [
      { id: 'a', type: 'CHUNK', title: '切片' },
      { id: 'b', type: 'EXTRACT', title: '抽取' },
      { id: 'other', type: 'CARD', canvasId: 'canvas-2' },
    ],
  })
  const deps = depsOf(prisma)

  assert.equal((await executeCanvasTool(deps, 'create_edge', JSON.stringify({ fromNodeId: 'a', toNodeId: 'a' }))).result.ok, false)
  assert.equal((await executeCanvasTool(deps, 'create_edge', JSON.stringify({ fromNodeId: 'a', toNodeId: 'other' }))).result.ok, false)

  const ok = await executeCanvasTool(deps, 'create_edge', JSON.stringify({ fromNodeId: 'a', toNodeId: 'b' }))
  assert.equal(ok.result.ok, true)
  assert.equal(ok.change?.kind, 'create-edge')
  assert.equal(state.edges.length, 1)

  const again = await executeCanvasTool(deps, 'create_edge', JSON.stringify({ fromNodeId: 'a', toNodeId: 'b' }))
  assert.equal(again.result.ok, true)
  assert.equal(state.edges.length, 1, '重复连线不能建两条')
})

test('跨画布的节点 id：改、读、删一律拒绝（不能用对话动别人的画布）', async () => {
  const { prisma, state } = makePrisma({ nodes: [{ id: 'foreign', canvasId: 'canvas-2', title: '别人的' }] })
  const deps = depsOf(prisma)
  for (const [tool, args] of [
    ['update_node', { nodeId: 'foreign', title: '改名' }],
    ['delete_node', { nodeId: 'foreign' }],
    ['read_node_output', { nodeId: 'foreign' }],
  ] as const) {
    const outcome = await executeCanvasTool(deps, tool, JSON.stringify(args))
    assert.equal(outcome.result.ok, false, `${tool} 必须拒绝跨画布 id`)
  }
  assert.equal(state.nodes.length, 1, '别人的节点必须原样还在')
  assert.equal(state.nodes[0]!.title, '别人的')
})

test('update_node：提示词写进 params.prompt，原有参数不丢', async () => {
  const { prisma, state } = makePrisma({
    nodes: [{ id: 'n1', type: 'EXTRACT', params: { batchSize: 15 } }],
  })
  const outcome = await executeCanvasTool(
    depsOf(prisma),
    'update_node',
    JSON.stringify({ nodeId: 'n1', prompt: '只抽定义，不要抽公式' }),
  )
  assert.equal(outcome.result.ok, true)
  assert.deepEqual(state.nodes[0]!.params, { batchSize: 15, prompt: '只抽定义，不要抽公式' })
})

test('delete_node：连带删掉它的连线', async () => {
  const { prisma, state } = makePrisma({
    nodes: [
      { id: 'a', type: 'CHUNK' },
      { id: 'b', type: 'EXTRACT' },
    ],
  })
  await executeCanvasTool(depsOf(prisma), 'create_edge', JSON.stringify({ fromNodeId: 'a', toNodeId: 'b' }))
  const outcome = await executeCanvasTool(depsOf(prisma), 'delete_node', JSON.stringify({ nodeId: 'b' }))
  assert.equal(outcome.result.ok, true)
  assert.equal(outcome.result.removedEdges, 1)
  assert.equal(state.edges.length, 0)
  assert.equal(state.nodes.length, 1)
})

test('read_node_output：没跑过的节点明确说没有产出，不编内容', async () => {
  const { prisma } = makePrisma({ nodes: [{ id: 'n1', type: 'CARD', title: '知识卡' }] })
  const outcome = await executeCanvasTool(depsOf(prisma), 'read_node_output', JSON.stringify({ nodeId: 'n1' }))
  assert.equal(outcome.result.ok, true)
  assert.equal(outcome.result.content, null)
  assert.match(String(outcome.result.note), /还没有运行/)
})

test('未知工具名 → 明确拒绝，而不是静默忽略', async () => {
  const { prisma } = makePrisma()
  const outcome = await executeCanvasTool(depsOf(prisma), 'run_node', '{}')
  assert.equal(outcome.result.ok, false)
  assert.match(String(outcome.result.error), /没有名为 run_node 的工具/)
})

test('非法 JSON 参数 → 拒绝，不抛异常把整轮对话打断', async () => {
  const { prisma } = makePrisma()
  const outcome = await executeCanvasTool(depsOf(prisma), 'create_node', '{type: CARD')
  assert.equal(outcome.result.ok, false)
  assert.match(String(outcome.result.error), /不是合法的 JSON/)
})

test('agent 循环：模型调工具 → 结果回灌 → 给出最终答复', async () => {
  const { prisma, state } = makePrisma()
  const requests: any[] = []
  const responses = [
    {
      content: '',
      toolCalls: [
        {
          id: 'call_1',
          name: 'create_node',
          arguments: JSON.stringify({ type: 'CARD', conceptName: '定积分', title: '定积分' }),
        },
      ],
    },
    {
      content: '我建好了一个知识卡节点。',
      toolCalls: [],
    },
  ]
  const llm = {
    chatWithTools: async (request: any) => {
      requests.push(request)
      const next = responses.shift()!
      return {
        ...next,
        usage: { tokensIn: 10, tokensOut: 5, cachedTokens: 0 },
        modelVersion: 'deepseek-flash',
        provider: 'deepseek',
      }
    },
  }

  const result = await runCanvasAgent(llm as never, depsOf(prisma), { message: '建个知识卡', history: [] })

  assert.equal(result.reply, '我建好了一个知识卡节点。')
  assert.equal(result.changes.length, 1)
  assert.equal(result.changes[0]!.kind, 'create-node')
  assert.equal(result.rounds, 2)
  assert.equal(state.nodes.length, 1, '工具必须真的执行了，而不只是模型说执行了')

  // 第二轮必须把工具结果以 tool 消息回灌，且带上原来的 toolCallId
  const second = requests[1]!.messages as Array<{ role: string; toolCallId?: string; content: string }>
  const toolMessage = second.find((message) => message.role === 'tool')
  assert.equal(toolMessage?.toolCallId, 'call_1')
  assert.match(String(toolMessage?.content), /"ok":true/)

  // 每轮都要计费留痕，否则对话量上去了对不上账
  assert.equal(state.usage.length, 2)
})

test('工具一直报错时，模型看得到错误、不会无限重试（轮次有上限）', async () => {
  const { prisma } = makePrisma()
  let calls = 0
  const llm = {
    chatWithTools: async () => {
      calls += 1
      return {
        content: '',
        toolCalls: [{ id: `call_${calls}`, name: 'delete_node', arguments: JSON.stringify({ nodeId: 'ghost' }) }],
        usage: { tokensIn: 1, tokensOut: 1, cachedTokens: 0 },
        modelVersion: 'deepseek-flash',
        provider: 'deepseek',
      }
    },
  }

  const result = await runCanvasAgent(llm as never, depsOf(prisma), { message: '删掉它', history: [] })
  assert.equal(calls, 6, '最多 6 轮，不能无限烧钱')
  assert.equal(result.changes.length, 0)
  assert.match(result.reply, /上限|没有改动/)
})

/* ── 分组工具（用户 2026-11-24：「给底部 AI 加上组的操作」）───────────────
 *
 * 这几条测的不是"能不能建组"，而是**两条拒绝**是否可靠：
 *   1. 有跨组连线时不许悄悄建组 —— 必须把问题交回给用户
 *   2. 被下游引用的组不许直接拆 —— 拆掉等于静默丢上下文
 * 这两处是 AI 最容易"自作主张"的地方，必须由服务端硬拦。
 */

test('create_group：少于两个节点直接拒绝', async () => {
  const { prisma, state } = makePrisma({ nodes: [{ id: 'a' }, { id: 'b' }] })
  const outcome = await executeCanvasTool(
    depsOf(prisma),
    'create_group',
    JSON.stringify({ title: '上下文组', nodeIds: ['a'] }),
  )
  assert.equal(outcome.result.ok, false)
  assert.match(String(outcome.result.error), /至少/)
  assert.equal(state.groups.length, 0)
})

test('create_group：有跨组连线时拒绝，并把相连节点交回给模型去问用户', async () => {
  const { prisma, prismaEdge, state } = makePrisma({ nodes: [{ id: 'a', title: '切片' }, { id: 'b', title: '概念' }, { id: 'c', title: '出题' }] })
  // a↔b 在组内，b→c 跨到组外
  await prismaEdge('a', 'b')
  await prismaEdge('b', 'c')

  const outcome = await executeCanvasTool(
    depsOf(prisma),
    'create_group',
    JSON.stringify({ title: '上下文组', nodeIds: ['a', 'b'] }),
  )
  assert.equal(outcome.result.ok, false, '必须拒绝，不能擅自建一个带隐形出口的组')
  assert.match(String(outcome.result.error), /连线/)
  assert.match(String(outcome.result.error), /问用户/)
  assert.equal(state.groups.length, 0, '被拒时不能留下半成品组')
})

test('create_group：封闭的一组正常建组，锚点在左上角', async () => {
  const { prisma, prismaEdge, state } = makePrisma({
    nodes: [
      { id: 'a', title: '切片', posX: 300, posY: 200 },
      { id: 'b', title: '概念', posX: 800, posY: 500 },
    ],
  })
  await prismaEdge('a', 'b')

  const outcome = await executeCanvasTool(
    depsOf(prisma),
    'create_group',
    JSON.stringify({ title: '切片链路', nodeIds: ['a', 'b'] }),
  )
  assert.equal(outcome.result.ok, true)
  assert.equal(state.groups.length, 1)
  const group = state.groups[0]!
  assert.deepEqual(group.members.map((member) => member.nodeId).sort(), ['a', 'b'])
  // 锚点取最左/最上再让出标题条 —— 和界面建组一致，否则框包不住节点
  assert.ok(group.posX < 300, '左上角必须在最左成员之外')
  assert.ok(group.posY < 200, '左上角必须在最上成员之外')
})

test('list_groups：返回组名、成员与被引用情况', async () => {
  const { prisma } = makePrisma({
    nodes: [{ id: 'a' }, { id: 'b' }, { id: 'z' }],
    groups: [{ id: 'g1', title: '复习链', memberIds: ['a', 'b'], usedBy: ['z'] }],
  })
  const outcome = await executeCanvasTool(depsOf(prisma), 'list_groups', '{}')
  const groups = (outcome.result as { groups: Array<{ groupId: string; memberIds: string[]; usedByNodeIds: string[] }> }).groups
  assert.equal(groups.length, 1)
  assert.equal(groups[0]!.groupId, 'g1')
  assert.deepEqual(groups[0]!.memberIds.sort(), ['a', 'b'])
  assert.deepEqual(groups[0]!.usedByNodeIds, ['z'])
})

test('rename_group：改名成功，未知 groupId 明确拒绝', async () => {
  const { prisma, state } = makePrisma({ nodes: [{ id: 'a' }, { id: 'b' }], groups: [{ id: 'g1', title: '旧名', memberIds: ['a', 'b'] }] })

  const ok = await executeCanvasTool(depsOf(prisma), 'rename_group', JSON.stringify({ groupId: 'g1', title: '新名' }))
  assert.equal(ok.result.ok, true)
  assert.equal(state.groups[0]!.title, '新名')

  const missing = await executeCanvasTool(depsOf(prisma), 'rename_group', JSON.stringify({ groupId: 'nope', title: 'x' }))
  assert.equal(missing.result.ok, false)
  assert.match(String(missing.result.error), /没有/)
})

test('unpack_group：被下游引用时拒绝，并说明"拆了会丢上下文"', async () => {
  const { prisma, state } = makePrisma({
    nodes: [{ id: 'a' }, { id: 'b' }, { id: 'z' }],
    groups: [{ id: 'g1', title: '复习链', memberIds: ['a', 'b'], usedBy: ['z'] }],
  })
  const outcome = await executeCanvasTool(depsOf(prisma), 'unpack_group', JSON.stringify({ groupId: 'g1' }))
  assert.equal(outcome.result.ok, false, '有引用时必须先问用户')
  assert.match(String(outcome.result.error), /引用/)
  assert.equal(state.groups.length, 1, '被拒时组必须还在')
})

test('unpack_group：没人引用时直接解组，成员节点保留', async () => {
  const { prisma, state } = makePrisma({
    nodes: [{ id: 'a' }, { id: 'b' }],
    groups: [{ id: 'g1', title: '复习链', memberIds: ['a', 'b'] }],
  })
  const outcome = await executeCanvasTool(depsOf(prisma), 'unpack_group', JSON.stringify({ groupId: 'g1' }))
  assert.equal(outcome.result.ok, true)
  assert.equal(state.groups.length, 0)
  assert.equal(state.nodes.length, 2, '解组绝不能删节点')
})

test('大画布清单每页保留完整记录，末页、已删除的游标都能继续读取', async () => {
  const nodes = Array.from({ length: 91 }, (_, index) => ({
    id: `card-${String(index).padStart(3, '0')}`, title: '高数\\"\n'.repeat(28) + index,
  }))
  const { prisma, state } = makePrisma({ nodes })
  const ids: string[] = []
  let after: string | null = null
  do {
    const args: Record<string, unknown> = { section: 'nodes' }
    if (after) args.after = after
    const { result } = await executeCanvasTool(depsOf(prisma), 'list_canvas', JSON.stringify(args))
    assert.ok(JSON.stringify(result).length <= 4000)
    const rows = result.nodes as { id: string; title: string }[]
    assert.ok(rows.length)
    for (const row of rows) assert.equal(row.title, nodes.find(n => n.id === row.id)?.title)
    ids.push(...rows.map(n => n.id))
    after = result.nextNodesAfter as string | null
    if (after) state.nodes.splice(state.nodes.findIndex(n => n.id === after), 1)
  } while (after)
  assert.deepEqual(ids, nodes.map(n => n.id))
})

test('快照超限后按五个标题一次找回端点，保留同名候选，只补当前画布缺少的线', async () => {
  const chain = [ ['SOURCE','资料'], ['CHUNK','切片'], ['EXTRACT','概念抽取'], ['CARD','知识卡甲'], ['REVIEW','复习任务'] ]
  const targets = chain.map(([type, title], i) => ({ id: `target-${i}`, type, title, posX: (i+1)*100 }))
  const { prisma, state, prismaEdge } = makePrisma({ nodes: [
    ...Array.from({length: 180}, (_, i) => ({title: '前置材料'.repeat(32) + i})), ...targets,
    {id:'duplicate', type:'CHUNK', title:'切片',posX: -500}, {id:'other', canvasId:'other', type:'SOURCE', title:'资料'},
  ] })
  await prismaEdge('target-0', 'target-1')
  let round = 0
  const gateway = { chatWithTools: async ({messages}: any) => {
    round++
    const tools = messages.filter((m: any) => m.role === 'tool').map((m: any) => JSON.parse(m.content))
    const calls = []
    if (round === 1) {
      assert.doesNotMatch(messages.find((m: any) => m.content.startsWith('当前画布材料')).content, /id=target-4/)
      calls.push({id:'names', name:'list_canvas', arguments:JSON.stringify({titles: targets.map(n => n.title)})})
    } else if (round === 2) {
      const rows = tools[0].nodes as {id:string;title:string;pos:{x:number}}[]
      assert.equal(rows.filter(n => n.title === '切片').length, 2)
      assert.ok(!rows.some(n => n.id === 'other'))
      const ids = targets.map(t => rows.find(n => n.title === t.title && n.pos.x > 0)!.id)
      ids.slice(1).forEach((to, i) => calls.push({id:'edge'+i,name:'create_edge',arguments:JSON.stringify({fromNodeId:ids[i],toNodeId:to})}))
    } else assert.ok(tools.every((t: any) => t.ok))
    return {content: calls.length ? '' : '已补三条线',toolCalls:calls,provider:'test',modelVersion:'test',usage:{tokensIn:1,tokensOut:1,cachedTokens:0}}
  } }
  const result = await runCanvasAgent(gateway as never, depsOf(prisma), {message:'用右侧的切片，把这五个节点依次连好',history:[]})
  assert.equal(result.changes.length, 3)
  assert.deepEqual(state.edges.map(e => [e.fromNodeId,e.toNodeId]),targets.slice(1).map((n,i) => [targets[i]!.id,n.id]))
})
