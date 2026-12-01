import { ReplayIntro } from '../../components/GuideHelp'
import Link from 'next/link'

import { BackLink } from '../../components/BackLink'

import { guideToHtml, loadGuide } from '../../lib/guide'

export const dynamic = 'force-dynamic'

/**
 * 应用内使用教程。
 *
 * 用户要求「将整个说明教程植入到应用界面里面，用来快速告诉用户如何使用」。
 * 内容直接读 docs/使用说明书.md（见 lib/guide.ts 的说明：抄一份就会分叉），
 * 所以改说明书 = 改应用里的教程，不需要两处维护。
 */
export default function GuidePage() {
  const { markdown, source } = loadGuide()
  const html = guideToHtml(markdown)

  return (
    <main style={{ padding: '24px var(--sg-gutter) 48px', maxWidth: 900, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <BackLink label="使用教程" testId="guide-home" />
        <h1 style={{ fontSize: 'var(--sg-text-h1)', fontWeight: 700, margin: 0, color: 'var(--sg-fg)' }}>使用教程</h1>
        <ReplayIntro />
        <Link href="/settings" style={{ color: 'var(--sg-fg-muted)', fontSize: 'var(--sg-text-body)', marginLeft: 'auto', textDecoration: 'none' }}>
          模型供应商
        </Link>
      </div>

      <p style={{ fontSize: 'var(--sg-text-body)', color: 'var(--sg-fg-muted)', margin: '0 0 var(--sg-space-5)', maxWidth: 640 }}>
        这页就是随软件附带的《使用说明书》，跟着做一遍就能把课件变成知识卡、能复习、能刷题。
      </p>

      {source === null && (
        <div
          data-testid="guide-missing"
          style={{ background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', borderRadius: 8, padding: '8px 12px', fontSize: 12, marginBottom: 16 }}
        >
          没有找到说明书原文件，下面显示的是内置的精简版。
        </div>
      )}

      <article
        className="guide-scope"
        data-testid="guide-content"
        style={{ fontSize: 13.5, lineHeight: 1.85, color: '#1f2937' }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </main>
  )
}
