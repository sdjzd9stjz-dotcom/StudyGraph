# StudyGraph

https://github.com/user-attachments/assets/eb32aac2-2529-4190-a0ff-404f53d9d2c4

面向大学生的**节点式 AI 学习平台**。把课堂材料拖进画布，用节点连线完成
`原料 → 理解 → 结构化 → 解题方法建模 → 训练 → 出题与组卷 → 复习`，
沉淀成一张可溯源、可复习、可导出的个人知识网络。

同时，**底部对话栏是一个能动手改画布的 agent**：用你自己配置的模型，
读得到画布上的全部内容，也能直接建节点、连线、拆卡、整理布局。

平台同等对待两种资产：

- **知识资产** `Concept` —— 概念是什么，携带**记忆掌握度**（FSRS 调度）
- **能力资产** `Method` —— 题目怎么做，携带**方法熟练度**（近期成功率 + 迁移成功率）

两者是两条独立的遗忘曲线，两套独立的状态变量，**永不合并**。
大多数笔记工具止步于"把材料变成卡片"，而学生真正的痛点是"上课听懂了，做题不会"——
`Method` 是解决这个痛点的载体。

---

## 当前状态

**Windows 桌面版 0.25.17** · [下载安装包（64 位）](https://github.com/sdjzd9stjz-dotcom/StudyGraph/releases/download/v0.25.17/StudyGraph-Setup-0.25.17.exe) · [发布说明与 SHA-256](https://github.com/sdjzd9stjz-dotcom/StudyGraph/releases/tag/v0.25.17)

- **让助手按标题补线。** 在底部对话中写出节点标题和连线方向。即使画布很大，助手也可以按标题查找节点，核对已有连线，只补缺少的线。遇到同名节点时，可用位置或相邻节点指明目标。
- **按分支整理画布。** 点击「一键整理」，父节点会居中对齐自己的子节点，不同分支之间留出更多空白。节点之间用加粗的贝塞尔曲线连接，便于沿线查看上下游。
- **边操作边查教程。** 上传课件、配置节点或复习时，可以直接在当前操作旁查看对应说明；完整手册仍可从首页打开。
- **按任务选择模型。** 在画布助手、卡片追问和自动命名对话框中直接选模型。在卡片参数区设置节点运行模型和推理强度，追问可单独设置。
- **扫描教材按全本识别。** 纯图片 PDF 勾选 OCR 后逐页处理。正文中的性质、判据和公式说明都可生成待复核知识卡，引用保留实际识别到的字。旧画布若提示漏页，依次重跑「课件 → 切片 → 概念」即可。
- **扫描件支持组合标题。** 「直纹面与直母线」这类卡名允许概括引文中的多个术语。旧版因完整卡名匹配而被拦的扫描候选，直接再次拆卡即可按原切片重新核对，全程在本机完成。
- **核对拆卡结果。** 课件在本地按完整的 Unicode 字符切片，保留数学字母和生僻汉字。概念抽取使用画布或全局配置的模型，右键抽取节点可查看哪些概念没有建卡，以及原因。
- **查看缓存用量。** 设置页显示供应商报告的缓存用量和输入命中率。长课件抽取、画布追问和调整出题数量时，会尽可能复用已有材料。

画布提供 19 种可运行的节点，覆盖课件解析、知识卡制作、练习、组卷和复习。画布、对话和导出的讲义 PDF 均支持离线 LaTeX 排版。

| 已交付 | 路径 |
| --- | --- |
| 桌面客户端（自带 Node / PostgreSQL 16.9 / pgvector / OCR 语言包） | `apps/desktop/`、`scripts/build-desktop.mjs` |
| 19 个节点执行器（含深入理解、导出讲义） | `apps/api/src/nodes/executors/` |
| 画布 agent（原生 function calling，工具只作用于画布） | `apps/api/src/routes/assistant-agent.ts` |
| LLM 分层：BYOK、模型路由、流式降级、JSON 降级 | `apps/api/src/llm/` |
| PDF / PPTX / 纯图片 PDF（OCR）解析 | `apps/api/src/storage/` |
| 概念拆分、一键整理布局 | `apps/api/src/domain/split-cards.ts`、`layout.ts` |
| Next.js 界面：画布、复习、题库、错题看板、模型配置、**内置教程** | `apps/web/app/` |
| 全量领域模型（50 个模型 / 33 个枚举） | `packages/db/prisma/schema.prisma` |
| 迁移（23 份，含物理约束与触发器） | `packages/db/prisma/migrations/` |
| 使用说明书（Markdown + PDF，应用内 `/guide` 直接读它） | `docs/使用说明书.md` |
| 架构决策与不变量 | `docs/architecture.md` |

可按当前用户安装，所需运行环境已随包提供。卸载时可选择保留学习数据，重装后继续使用。

---

## 桌面版怎么用

1. 双击安装包。安装路径可以包含中文，首次启动时客户端会为 PostgreSQL 自动选择可写的纯英文路径。
2. 打开后进「模型供应商」，填自己的密钥（DeepSeek / 通义 / Kimi / OpenAI / 自建 OpenAI 兼容端点都行）
3. 新建画布 → 上传 PPTX 或 PDF → 从左侧拖节点、连端口
4. 每个节点点 ▶ 运行；点 💬 就这个节点的内容提问
5. 底部对话框直接说人话：`把课件做成知识卡并出题`、`把概念拆成知识卡`、`帮我整理一下`

### 在画布和对话中阅读数学公式

卡片外侧的标题和产出、节点对话、底部助手的消息和思考摘要都支持 LaTeX。概念卡、今日复习、题库，以及导出的讲义 PDF 也会排版公式。公式渲染可离线使用；重新打开已有对话时，带定界符的历史消息会自动排版。

| 用法 | 可直接输入的示例 | 另一种写法 |
| --- | --- | --- |
| 行内公式，跟随正文 | `$\frac{a}{b}$` | `\(\frac{a}{b}\)` |
| 独立公式，另起一行 | `$$\sum_{i=1}^{n} i$$` | `\[\sum_{i=1}^{n} i\]` |

输入时可直接编辑 LaTeX 源码，发送后查看排版效果。反引号中的代码示例和未闭合的公式会保留原文。

### 用知识卡出题和复习

1. 依次运行「文件解析 → 语义切片 → 概念抽取 → 概念卡」。展开画布下方的「概念卡」面板，对照原文检查待复核的概念，内容正确时点「确认」。
2. 把知识卡连到出题节点。要练某类题，可在参数栏选择题型；参数栏留空时，也可以在提示词里写「只出证明题」。运行后只保留符合限定题型的题目，证明题和简答题按要点评分。
3. 把知识卡直接连到复习节点，点 ▶ 为当前画布已确认的概念生成复习计划。复习节点也接受判分结果。

首次打开会显示可跳过的三步入门教程，涵盖第一条学习链和本机备份。上传、节点参数、拆卡、对话、复习、组卷及模型设置旁都有对应的操作说明。首页「使用教程」可以重看引导或查阅完整手册，也可以打开[在线说明书](docs/使用说明书.md)和 [PDF 版](docs/使用说明书.pdf)。

---

## 开发

```bash
pnpm install --ignore-scripts   # 本机必须带 --ignore-scripts，原因见 docs/runbook.md
cp .env.example .env            # Windows: copy .env.example .env

pnpm db:validate                # 校验 schema
pnpm db:generate                # 生成 Prisma Client
pnpm db:deploy                  # 应用迁移（需要 DATABASE_URL）
```

跑测试：

```bash
# 契约测试（无依赖）
node packages/contracts/test/ports.test.ts

# 出题题型约束（使用模拟模型，在仓库根目录运行）
node --test apps/api/test/unit/quiz-type-constraint.test.ts apps/api/test/unit/quiz-executor-constraint.test.ts

# LaTeX 定界符、代码示例和讲义打印
node --test apps/web/test/math.test.ts

# 集成测试需要真实 PostgreSQL（DATABASE_URL 指向可用的测试库）
pnpm --filter @studygraph/api test:integration
```

打包桌面版：

```bash
node scripts/build-desktop.mjs                            # → dist-desktop/<时间戳>/StudyGraph
ISCC.exe scripts/desktop-installer.iss /DSourceDir=... /DAppVersion=x.y.z
```

注意：`npm install` 会破坏 pnpm 的 hoisted 布局（zod 解析失败、十几个测试变红），
要用 `npx pnpm@11 install` 恢复。

## 目录

```
studygraph/
├─ apps/
│  ├─ api/        Fastify：63 个 REST 接口 + LLM Gateway + 19 个节点执行器 + 画布 agent
│  ├─ web/        Next.js 14 App Router：画布、复习、题库、错题看板、模型配置、教程
│  └─ desktop/    Electron 壳：内置库生命周期、preload、PDF 打印
├─ packages/
│  ├─ contracts/  前后端共享：节点类型、端口矩阵、指纹、连线校验
│  ├─ db/         Prisma schema + 23 份迁移 + 手写 SQL（递归 CTE、物理约束）
│  └─ ui/         设计令牌与共享原语
├─ scripts/       prisma CLI 启动器、打包、审计、验收
├─ vendor/pg16/   打包用的 PostgreSQL 16 + pgvector 运行时
└─ docs/          architecture / runbook / milestone-N / 使用说明书
```

完整清单（含每个文件职责）见 [docs/structure.md](docs/structure.md)。

---

## 19 个节点

| 批次 | 节点 |
| --- | --- |
| 知识底座 | `SOURCE` `CHUNK` `EXTRACT` `CARD` `PREREQ` `QUIZ` `GRADE` `REVIEW` `GATE` |
| 解题方法建模 | `PROBE` `METHOD` `SOLVE` `DIAGNOSE` |
| 出题与组卷 | `VARIANT` `DISTRACTOR` `CHECK` `PAPER` |
| 知识网络 | `DEEPEN`（深入理解：只吃知识卡与题目）、`LECTURE`（导出讲义：可导出 PDF） |

端口类型在 `packages/contracts/src/ports.ts` 统一声明，前端连接时即时提示、
服务端再判一次 —— 双端同源，连不上就是真的连不上。

---

## 五条不可违反的硬约束

1. **溯源是物理约束** —— 任何 AI 生成的事实性论断必须携带 `source_span`；
   无引用的资产只能是 `UNVERIFIED`，不得进入卡片。数据库触发器强制这一点。
2. **执行必须显式触发** —— 上游变更只把下游标 `STALE`，绝不自动重跑；
   连底部 agent 也只能摆放节点，运行必须由用户点 ▶。
3. **写作类节点只给骨架** —— `Outline` / `Draft` 输出结构与证据槽位，不生成成段正文。
4. **只有通过质检的题目可以组卷。** 新题以 `PENDING` 进入题库。将「出题」直连「质量闸门」，留空题干和答案并运行，系统逐题检查可解性、答案正确性和干扰项有效性。三项全部通过后标为 `VERIFIED`，任一项未通过则记为 `REJECTED` 并保存理由。手动与自动组卷均只接受本画布的 `VERIFIED` 题目，自动组卷会报告合格题的缺口。
5. **每个干扰项必须诊断一个错因** —— 错误选项绑定 `ErrorTag`，禁止凑数选项。

另有一条关于 AI 的边界：**底部 agent 提供 13 个画布工具**
（查画布、读产出、建/改/删节点、建/删连线、拆卡、整理布局，以及查看、创建、重命名和拆开分组），
没有文件、网络、命令，也不能执行节点。

设计理由与实现落点见 [docs/architecture.md](docs/architecture.md)。

## 里程碑

| 里程碑 | 范围 | 状态 |
| --- | --- | --- |
| M1 | 画布底座：schema、画布 CRUD、节点卡片、端口校验连线 | 已完成 |
| M2 | 执行链路：registry、source/chunk/extract/card、溯源抽屉、指纹缓存 | 已完成 |
| M3 | 知识视图：prereq、掌握度热力、FSRS 调度、今日到期 | 已完成 |
| M4 | 开放能力：REST、PAT、克隆 | 已完成 |
| M5 | 解题方法：probe/method/solve/diagnose、双熟练度、错题看板 | 已完成 |
| M6 | 出题组卷：variant/distractor/check/paper、题库、组卷页 | 已完成 |
| M7 | 桌面化：内置数据库、安装包、卸载保留数据 | 已完成 |
| M8 | 知识网络：一概念一卡、连线带对话上下文、深入理解、导出讲义 PDF | 已完成 |
| 后续 | 移动端响应式（只读 / 可操作）、云同步 | 待评估 |

## 技术栈

Next.js 14 App Router · TypeScript · @xyflow/react · KaTeX · Fastify · Prisma 6 ·
PostgreSQL 16 + pgvector · Electron 33 · pdfjs-dist · tesseract.js（本机 OCR）

不直连厂商 API（所有调用经 Gateway 收口）、不上 Neo4j、不用 OT —— 理由见
[docs/architecture.md §5](docs/architecture.md)。

## 贡献者

- [sdjzd9stjz-dotcom](https://github.com/sdjzd9stjz-dotcom)
- [Hgiiii-w](https://github.com/Hgiiii-w)
