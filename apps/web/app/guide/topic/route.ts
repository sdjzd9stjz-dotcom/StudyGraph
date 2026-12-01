import { guideToHtml, loadGuide } from '../../../lib/guide'
import { guideSections, topicSections } from '../../../lib/guide-topics'

export const dynamic = 'force-dynamic'

export function GET(request: Request) {
  const topic = new URL(request.url).searchParams.get('id') ?? ''
  const { markdown, source } = loadGuide()
  if (!source) return new Response(null, { status: 503 })
  const sections = topicSections(guideSections(markdown), topic)
  if (!sections.length) return new Response(null, { status: 404 })
  return Response.json(sections.map(s => ({ title: s.title, html: guideToHtml(s.body) })))
}
