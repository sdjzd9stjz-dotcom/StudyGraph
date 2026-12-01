'use client'

import { createContext, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'

const tour = [
  { topic: 'welcome', title: '从一份课件开始', text: '在首页新建画布，上传一份 PDF 或 PPTX。扫描版 PDF 可以在上传时勾选「扫描件（OCR）」。第一次抽取概念前，在「模型供应商」填入密钥。' },
  { topic: 'workflow', title: '运行第一条学习链', text: '把课件连到切片，再连到概念抽取，依次点每个节点的 ▶。抽取完成后，右键按概念拆卡，运行知识卡并对照原文确认，就可以开始复习。' },
  { topic: 'backup', title: '保存与备份', text: '画布、课件和学习记录保存在本机。备份前先退出桌面版，再复制整个数据目录。平常遇到问题，点操作旁的「说明」；首页「使用教程」可以重看这三步。' },
] as const

type View = { kind: 'topic'; topic: string; title: string } | { kind: 'tour'; step: number }
const HelpContext = createContext<(view: View) => void>(() => {})
const marker = 'studygraph.intro.dismissed'
type GuideBridge = { hasSeenIntro(): Promise<boolean>; finishIntro(): Promise<void> }
function desktop() { return (window as Window & { studygraph?: Partial<GuideBridge> }).studygraph }

async function hasSeenIntro() {
  try { if (await desktop()?.hasSeenIntro?.()) return true } catch { /* 浏览器存储可在桌面配置目录暂时不可读时接替。 */ }
  try { return localStorage.getItem(marker) === '1' } catch { return false }
}
function rememberIntro() {
  try { localStorage.setItem(marker, '1') } catch { /* 桌面版另存一份跨端口的标记。 */ }
  void desktop()?.finishIntro?.().catch(() => {})
}

export function GuideProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<View | null>(null)
  const interacted = useRef(false)
  useEffect(() => {
    let active = true
    void hasSeenIntro().then(seen => {
      if (active && !seen && !interacted.current) setView({ kind: 'tour', step: 0 })
    })
    return () => { active = false }
  }, [])
  const open = (next: View) => { interacted.current = true; setView(next) }
  const close = () => {
    interacted.current = true
    if (view?.kind === 'tour') rememberIntro()
    setView(null)
  }
  return <HelpContext.Provider value={open}>
    {children}
    {view && <GuideDialog view={view} onClose={close} onStep={step => setView({ kind: 'tour', step })} />}
  </HelpContext.Provider>
}

export function GuideButton({ topic, label, compact = false }: { topic: string; label: string; compact?: boolean }) {
  const open = useContext(HelpContext)
  return <button type="button" className="sg-guide-trigger nodrag nopan nowheel" data-guide={topic}
    aria-label={label} title={label} aria-haspopup="dialog" onPointerDown={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); open({ kind: 'topic', topic, title: label }) }}>
    {compact ? '说明' : label}
  </button>
}

export function ReplayIntro() {
  const open = useContext(HelpContext)
  return <button type="button" className="sg-guide-trigger" onClick={() => open({ kind: 'tour', step: 0 })}>重看入门教程</button>
}

function GuideDialog({ view, onStep, onClose }: { view: View; onStep(step: number): void; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const step = view.kind === 'tour' ? tour[view.step] : undefined
  const topic = view.kind === 'topic' ? view.topic : tour[view.step]!.topic
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => { scroll.current?.scrollTo(0, 0) }, [view])
  return <dialog ref={dialog} className="sg-guide-dialog" aria-labelledby="sg-guide-title"
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); onClose() }}>
    <header>
      <div aria-live="polite">{view.kind === 'tour' && <small>入门教程 · {view.step + 1} / {tour.length}</small>}
        <h2 id="sg-guide-title">{view.kind === 'topic' ? view.title : step?.title}</h2></div>
      <button type="button" onClick={onClose} autoFocus>{step ? '跳过教程' : '关闭'}</button>
    </header>
    <div ref={scroll} className="sg-guide-body">
      {step && <p className="sg-intro-text">{step.text}</p>}
      <TopicBody key={topic} topic={topic} expandFirst={!step} />
    </div>
    {view.kind === 'tour' && <footer>
      {view.step > 0 && <button type="button" onClick={() => onStep(view.step - 1)}>上一步</button>}
      {view.step === tour.length - 1 ? <button type="button" className="sg-primary" onClick={onClose}>完成教程</button> :
        <button type="button" className="sg-primary" onClick={() => onStep(view.step + 1)}>下一步</button>}
    </footer>}
  </dialog>
}

interface Article { title: string; html: string }
const cache = new Map<string, Article[]>()
function TopicBody({ topic, expandFirst }: { topic: string; expandFirst: boolean }) {
  const [sections, setSections] = useState(() => cache.get(topic))
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (cache.has(topic)) return
    const abort = new AbortController()
    setError(false)
    void (async () => {
      const res = await fetch(`/guide/topic?id=${encodeURIComponent(topic)}`, { signal: abort.signal })
      if (!res.ok) throw new Error()
      const articles: Article[] = await res.json()
      if (!abort.signal.aborted) { cache.set(topic, articles); setSections(articles) }
    })().catch(() => { if (!abort.signal.aborted) setError(true) })
    return () => abort.abort()
  }, [topic, attempt])
  if (error) return <p role="alert">暂时无法读取说明书。 <button onClick={() => setAttempt(n => n + 1)}>重新读取</button></p>
  if (!sections) return <p role="status">正在读取说明…</p>
  return <div className="guide-scope">{sections.map((s, i) => <details key={s.title} open={expandFirst && i === 0}>
    <summary>{s.title}</summary><div dangerouslySetInnerHTML={{ __html: s.html }} />
  </details>)}</div>
}
