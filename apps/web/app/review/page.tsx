import { GuideButton } from '../../components/GuideHelp'
import { BackLink } from '../../components/BackLink'
import { ReadSection } from '../../components/ReadSection'
import { ReviewSession } from '../../components/ReviewSession'
import { API_BASE_URL, fetchDue, serverToken } from '../../lib/api'

export const dynamic = 'force-dynamic'

export default async function ReviewPage() {
  const due = await fetchDue(30).catch(() => null)

  return (
    <main style={{ padding: 'var(--sg-gutter)', maxWidth: 760, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <BackLink label="复习" />
        <h1 style={{ fontSize: 'var(--sg-text-h1)', fontWeight: 700, margin: 0, color: 'var(--sg-fg)' }}>今日到期</h1>
        <GuideButton topic="review" label="复习评分说明" />
        {due && <span style={{ fontSize: 'var(--sg-text-meta)', color: 'var(--sg-fg-subtle)' }}>{due.count} 张</span>}
      </div>

      <p style={{ fontSize: 'var(--sg-text-body)', color: 'var(--sg-fg-muted)', margin: '0 0 var(--sg-space-5)', maxWidth: 640 }}>
        按你的记忆强度排的：越难记的越早出现。答完之后系统会重新估下次什么时候再问。
      </p>

      <ReadSection error={due ? undefined : '复习队列'}>{due && <ReviewSession items={due.items} apiBaseUrl={API_BASE_URL} token={serverToken()} />}</ReadSection>
    </main>
  )
}
