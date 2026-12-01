'use client'

import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'

import { GuideButton } from './GuideHelp'

/**
 * 就地一次性提示（用户 2026-11-30：「把使用教程里的各个东西集成到分别应该在的地方，
 * 没有对应地方的就做成第一次使用的一次性教程」）。
 *
 * 为什么不用教程弹窗：手册已经能用 GuideButton 从 20 个入口打开，
 * 但用户不会主动去点 —— 他卡住的时候才知道该找说明。
 * 这里换一种做法：**在对应的位置上，第一次出现时直接说一句**，
 * 看过一次就记下，不再打扰。
 *
 * 与教程弹窗的分工：
 *   · 弹窗（GuideButton）＝ 我想看，完整的
 *   · 提示（CanvasHint）＝ 你没问，但我先告诉你这一处
 *
 * 存储：localStorage。桌面版每次重启端口都会变，localStorage 按 origin 隔离，
 * 所以这里**不走** Electron 的保存桥 —— 端口变了提示会重新出现一次，
 * 这反而是可接受的（比让它永远不出现更安全：新用户换端口也能看到）。
 */

const PREFIX = 'studygraph.hint.'

function seenKey(id: string) {
  return PREFIX + id
}

function readSeen(id: string): boolean {
  try {
    return window.localStorage.getItem(seenKey(id)) === '1'
  } catch {
    // 隐私模式 / 存储被禁用：宁可不显示，也不要每次刷新都弹
    return true
  }
}

function markSeen(id: string) {
  try {
    window.localStorage.setItem(seenKey(id), '1')
  } catch {
    // 写不进去就只在本次会话内有效，无害
  }
}

export interface CanvasHintProps {
  /** 稳定 id：改了它，用户会再看到一次 */
  id: string
  /** 一句话说明这一处能做什么。不要超过两行。 */
  children: ReactNode
  /** 需要更完整说明时的入口 */
  guideTopic?: string
  guideLabel?: string
  /** 主动触发（例如打开某个面板）时也算看过 */
  dismissOnMount?: boolean
}

export function CanvasHint({ id, children, guideTopic, guideLabel, dismissOnMount = false }: CanvasHintProps) {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (dismissOnMount) {
      if (!readSeen(id)) markSeen(id)
      return
    }
    setVisible(!readSeen(id))
  }, [dismissOnMount, id])

  const close = useCallback(() => {
    markSeen(id)
    setVisible(false)
  }, [id])

  if (!visible) return null

  return (
    <div className="sg-hint" data-testid={`hint-${id}`} role="note">
      <span className="sg-hint-icon" aria-hidden>
        ✦
      </span>
      <div className="sg-hint-body">
        {children}
        {guideTopic && (
          <div className="sg-hint-actions">
            <GuideButton topic={guideTopic} label={guideLabel ?? '看详细说明'} compact />
            <button type="button" onClick={close}>
              知道了
            </button>
          </div>
        )}
      </div>
      <button type="button" className="sg-hint-close" onClick={close} aria-label="不再显示这条提示" title="不再显示">
        ×
      </button>
    </div>
  )
}

/** 供测试与"重看全部提示"使用：清掉全部一次性提示的已读标记。 */
export function resetAllHints(): void {
  try {
    const keys: string[] = []
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index)
      if (key && key.startsWith(PREFIX)) keys.push(key)
    }
    for (const key of keys) window.localStorage.removeItem(key)
  } catch {
    // 存储不可用时不报错，交给界面自己处理
  }
}
