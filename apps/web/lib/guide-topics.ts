// 每个入口引用手册的章节或小节。正文只维护在使用说明书中。
const subjects: Record<string, readonly string[]> = {
  welcome: ['1.', '2.', '打开软件是白屏 / 一直转圈', '软件能装到别的电脑吗', '在哪里看完整教程'],
  workflow: ['4.', '附：一条完整的链长什么样'],
  backup: ['14.', '你的数据存在哪', '卸载时怎么保留数据', '换电脑后模型密钥全部失效'],
  home: ['首页', '哪些操作会先问你一句', '在哪里看完整教程'],
  canvas: ['5. 鼠标操作速查', '连线 = 把上游节点的对话总结交给下游', '一键整理成图', '画布页', '选中多个节点后的批量操作', '画布上的节点变灰了（STALE）', '哪些操作会先问你一句', '附：一条完整的链长什么样'],
  groups: ['9.', '哪些操作会先问你一句'],
  skills: ['技能（skill）是什么', '改提示词 / 改参数'],
  nodes: ['6.', '两个必须先理解的概念', '节点大小会自己调整'],
  upload: ['步骤 1：上传课件', '上传后提示「没有文字层，是扫描件」', '上传 .ppt 提示不是旧版格式'],
  concepts: ['步骤 4：建知识卡', '步骤 3：抽概念', '运行节点报"没有通过复核的概念"'],
  split: ['一键按概念拆成多个卡节点', '步骤 3：抽概念', '知识卡按知识点拆成多个节点'],
  assistant: ['在画布上使用助手', '它看得到画布上的全部内容', '它能做和不能做的', '一次会话可以连续改', '也可以直接问节点里的内容', '它能听懂什么', '三条使用要点', '它用的是你自己的模型', '阅读数学公式', 'AI 对话栏没反应'],
  chat: ['每个节点自己也是一个会话', '阅读数学公式', '连线 = 把上游节点的对话总结交给下游'],
  review: ['10.', '步骤 5：排复习', '运行节点报"没有通过复核的概念"'],
  problems: ['11.', '几个必须知道的规则', '出题一直失败', '出的题进不了卷子'],
  analytics: ['12.'],
  providers: ['添加密钥', '密钥是怎么存的', '选模型', '配置模型供应商', 'DeepSeek 只拉到 2 个模型，下面又选不了', '换电脑后模型密钥全部失效'],
  endpoint: ['自定义端点', '提示自定义端点报 stream_required'],
  tasks: ['「各任务用哪个模型」', '选模型'],
  model: ['画布自己的 AI 配置（只影响这块画布）', '「各任务用哪个模型」'],
}

const nodeSubjects: Record<string, readonly string[]> = {
  SOURCE: subjects.upload!, CHUNK: ['步骤 2：切片'], EXTRACT: subjects.split!, CARD: subjects.concepts!,
  REVIEW: ['步骤 5：排复习'], DEEPEN: ['深入理解（DEEPEN）'], LECTURE: ['导出讲义（LECTURE）'],
  QUIZ: subjects.problems!, PAPER: ['组卷', '出的题进不了卷子'], CHECK: ['状态', '组卷'],
}

export interface GuideSection { chapter: string; title: string; body: string }

export function guideSections(markdown: string): GuideSection[] {
  const sections: GuideSection[] = []
  let current: GuideSection | undefined
  let chapter = '', fenced = false
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const heading = !fenced && /^(##|###) (.+)$/.exec(line)
    if (heading) {
      if (heading[1] === '##') chapter = heading[2]!
      current = { chapter, title: heading[2]!, body: '' }
      sections.push(current)
    } else if (current) current.body += line + '\n'
    if (line.startsWith('```')) fenced = !fenced
  }
  return sections.map(section => ({ ...section, body: section.body.trim().replace(/(?:^|\n)---$/, '').trim() }))
    .filter(section => section.body && section.chapter !== '目录')
}

export function topicSections(sections: GuideSection[], topic: string): GuideSection[] {
  const nodeType = /^node-([A-Z]+)$/.exec(topic)?.[1]
  const overview: GuideSection[] = []
  let refs: readonly string[]
  if (nodeType) {
    const table = sections.find(s => s.chapter.startsWith('6.') && s.body.split('\n').some(line => line.includes(`** ${nodeType} |`)))
    const rows = table?.body.split('\n').filter(line => line.startsWith('|'))
    const row = rows?.find(line => line.includes(`** ${nodeType} |`))
    if (!rows || !row) return []
    overview.push({ chapter: table!.chapter, title: '用途与参数', body: [...rows.slice(0, 2), row].join('\n') })
    refs = [...(nodeSubjects[nodeType] ?? []), '改提示词 / 改参数', '运行节点报"缺少 params.xxx"', '我改了提示词，但结果没变', '鼠标移开时提示词面板会收起', '提示词输入时面板会收起']
  } else {
    if (!Object.hasOwn(subjects, topic)) return []
    refs = subjects[topic]!
  }
  for (const ref of refs) {
    const matches = sections.filter(s => /^\d+\.$/.test(ref) ? s.chapter.startsWith(ref) : s.title === ref || s.title.replace(/^\d+\. /, '') === ref)
    for (const section of matches) if (!overview.includes(section)) overview.push(section)
  }
  return overview
}
