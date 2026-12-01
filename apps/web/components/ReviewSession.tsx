'use client'

import { MathText } from './MathText'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import type { DueItem } from '../lib/api'

const GRADES = [
  { value: 'AGAIN', label: '忘了', hint: '完全想不起来', color: '#dc2626' },
  { value: 'HARD', label: '勉强', hint: '想起来了但很吃力', color: '#d97706' },
  { value: 'GOOD', label: '记得', hint: '正常回忆', color: '#059669' },
  { value: 'EASY', label: '太简单', hint: '一看就会', color: '#2563eb' },
] as const

const GRADE_LABELS: Record<string, string> = Object.fromEntries(GRADES.map((grade) => [grade.value, grade.label]))

/**
 * 复习会话：一张一张过，评完立刻排下一次。
 *
 * 为什么不做成"一次性提交整批"：FSRS 的下一次间隔取决于**这一次**的评分，
 * 批量提交会让「第 3 张其实是在第 1 张之后几分钟才答的」这种时间信息丢失。
 */
export function ReviewSession({ items, apiBaseUrl, token }: { items: DueItem[]; apiBaseUrl: string; token: string }) {
  const router = useRouter()
  const [index, setIndex] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Array<{ name: string; grade: string; days: number }>>([])
  /**
   * 上一张的复习间隔反馈（用户要求：评完要看到"下次复习 N 天后"）。
   * 接口本来就返回 scheduledDays，只是界面没显示 —— 学生评完不知道系统记住了什么。
   */
  const [lastResult, setLastResult] = useState<{ name: string; grade: string; days: number } | null>(null)

  const current = items[index]

  /**
   * 间隔说人话：0 天 = 一会儿再来，1 天 = 明天，30 天以上换成月。
   * 直接显示"30 天后"对长期记忆的卡不够直观。
   */
  function formatDays(days: number): string {
    if (!Number.isFinite(days) || days <= 0) return '几分钟'
    if (days === 1) return '1 天'
    if (days < 30) return `${days} 天`
    const months = Math.round(days / 30)
    return months >= 12 ? `${Math.round(months / 12)} 年` : `${months} 个月`
  }

  async function grade(value: string) {
    if (!current) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`${apiBaseUrl}/v1/concepts/${current.id}/grade`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ grade: value }),
      })
      const body = (await response.json().catch(() => null)) as
        | { scheduledDays?: number; error?: { message?: string } }
        | null
      if (!response.ok) {
        setError(body?.error?.message ?? `HTTP ${response.status}`)
        return
      }
      const entry = { name: current.name, grade: value, days: body?.scheduledDays ?? 0 }
      setDone((prev) => [...prev, entry])
      setLastResult(entry)
      setIndex((prev) => prev + 1)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }

  if (items.length === 0) {
    return (
      <div data-testid="review-empty" style={{ padding: 28, border: '1px solid var(--sg-border)', borderRadius: 'var(--sg-radius-dialog)', background: 'var(--sg-surface)', boxShadow: 'var(--sg-shadow-rest)' }}>
        <p style={{ color: 'var(--sg-fg-muted)', margin: '0 0 10px', fontSize: 'var(--sg-text-lead)' }}>今天没有到期的卡片。</p>
        <Link href="/" style={{ color: 'var(--sg-primary)', fontSize: 'var(--sg-text-body)', textDecoration: 'none' }}>
          返回首页
        </Link>
      </div>
    )
  }

  if (!current) {
    return (
      <div data-testid="review-done" style={{ padding: 28, border: '1px solid var(--sg-border)', borderRadius: 'var(--sg-radius-dialog)', background: 'var(--sg-surface)', boxShadow: 'var(--sg-shadow-rest)' }}>
        <h2 style={{ fontSize: 'var(--sg-text-h2)', fontWeight: 700, margin: '0 0 8px', color: 'var(--sg-fg)' }}>今天复习完了</h2>
        <p style={{ color: '#6b7280', fontSize: 13, marginBottom: 12 }}>共复习 {done.length} 张。</p>
        <ul style={{ listStyle: 'none', padding: 0, fontSize: 13, display: 'grid', gap: 6 }}>
          {done.map((entry, i) => (
            <li key={`$<MathText>{entry.name}</MathText>-${i}`} style={{ display: 'flex', gap: 8 }}>
              <span style={{ color: '#6b7280' }}>{entry.name}</span>
              <span style={{ color: '#9ca3af' }}>
                {GRADES.find((g) => g.value === entry.grade)?.label} · {formatDays(entry.days)}后再见
              </span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={() => router.refresh()}
          style={{ marginTop: 16, padding: '6px 14px', borderRadius: 6, border: 'none', background: '#2563eb', color: '#fff', cursor: 'pointer' }}
        >
          看看还有没有
        </button>
      </div>
    )
  }

  return (
    <div data-testid="review-card" style={{ border: '1px solid var(--sg-border)', borderRadius: 'var(--sg-radius-dialog)', padding: '28px 30px', background: 'var(--sg-surface)', boxShadow: 'var(--sg-shadow-rest)' }}>
      {/* 上一张的结果：学生要知道"我刚才那一下"被系统记成了什么 */}
      {lastResult && (
        <div
          data-testid="review-last-result"
          style={{
            marginBottom: 14,
            padding: '7px 11px',
            borderRadius: 8,
            background: '#f0fdf4',
            border: '1px solid #bbf7d0',
            fontSize: 12,
            color: '#166534',
          }}
        >
          上一张「<MathText>{lastResult.name}</MathText>」已记为 {GRADE_LABELS[lastResult.grade] ?? lastResult.grade} ·{' '}
          <strong>下次复习：{formatDays(lastResult.days)}后</strong>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
        <span style={{ fontSize: 12, color: '#9ca3af' }}>
          {index + 1} / {items.length}
        </span>
        <span style={{ fontSize: 12, color: current.isNew ? '#2563eb' : '#9ca3af' }}>
          {current.isNew ? '新卡' : `已复习 ${current.reps} 次`}
        </span>
        <span style={{ fontSize: 12, color: '#9ca3af', marginLeft: 'auto' }}>{current.canvasTitle}</span>
      </div>

      <h2 data-testid="review-name" style={{ fontSize: 24, fontWeight: 700, margin: '0 0 12px', color: 'var(--sg-fg)', lineHeight: 1.35 }}>
        <MathText>{current.name}</MathText>
      </h2>
      {/*
        定义是这张卡的主体：给足行高与字号，并用一道左侧竖线和上面的元信息分开。
        之前和元数据同色同字号，读起来像一行附带说明。
      */}
      <div style={{ borderLeft: '3px solid var(--sg-border)', paddingLeft: 16, marginBottom: 26 }}>
        <p style={{ fontSize: 15, lineHeight: 1.85, color: 'var(--sg-fg-body)', margin: 0 }}><MathText>{current.definition}</MathText></p>
      </div>

      {error && (
        <p data-testid="review-error" style={{ fontSize: 13, color: '#dc2626', marginBottom: 12 }}>
          {error}
        </p>
      )}

      <div style={{ display: 'flex', gap: 8 }}>
        {GRADES.map((gradeOption) => (
          <button
            key={gradeOption.value}
            type="button"
            disabled={busy}
            data-testid={`grade-${gradeOption.value}`}
            onClick={() => grade(gradeOption.value)}
            title={gradeOption.hint}
            style={{
              flex: 1,
              padding: '10px 8px',
              borderRadius: 8,
              border: `1px solid ${gradeOption.color}`,
              background: '#fff',
              color: gradeOption.color,
              cursor: busy ? 'wait' : 'pointer',
              fontSize: 14,
              fontWeight: 600,
            }}
          >
            {gradeOption.label}
          </button>
        ))}
      </div>
    </div>
  )
}

function formatDays(days: number): string {
  if (days < 1) return `${Math.round(days * 24 * 60)} 分钟`
  if (days < 30) return `${Math.round(days)} 天`
  return `${(days / 30).toFixed(1)} 个月`
}
