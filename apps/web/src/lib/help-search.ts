import { HELP_TOPICS, type HelpTopic } from './help-content'

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase()
    .replace(/[يى]/gu, 'ی').replace(/ك/gu, 'ک').replace(/[أإآ]/gu, 'ا')
    .replace(/[۰-۹٠-٩]/gu, digit => String(digit.charCodeAt(0) & 15))
    .replace(/[\p{M}ـ\u200c\u200d]/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}

const buildIndex = (topics: readonly HelpTopic[]) => topics.map(topic => {
  const title = normalize(topic.title)
  const summary = normalize(topic.summary)
  const body = normalize([
    ...topic.sections.flatMap(section => [
      section.heading, ...(section.paragraphs ?? []), ...(section.bullets ?? []),
      ...(section.steps ?? []), section.note?.text,
    ]),
    ...(topic.faq?.flatMap(item => [item.question, item.answer]) ?? []),
  ].join(' '))
  return { topic, title, summary, body }
})

/** Search locally. Keep the original reading order for equally relevant results. */
export function searchHelp(query: string, topics: readonly HelpTopic[] = HELP_TOPICS) {
  const normalized = normalize(query)
  if (!normalized) return topics
  const words = normalized.split(' ')
  return buildIndex(topics).flatMap(({ topic, title, summary, body }) => {
    let score = 0
    for (const word of words) {
      if (title.includes(word)) score += 4
      else if (summary.includes(word)) score += 2
      else if (body.includes(word)) score++
      else return []
    }
    return [{ topic, score }]
  }).sort((a, b) => b.score - a.score).map(result => result.topic)
}
