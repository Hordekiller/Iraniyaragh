import 'server-only'
import { cache } from 'react'
import { apiOrigin } from './catalog'
import { editorialHelpTopics, fetchHelpEditorial } from '../lib/help-content'

export const publishedHelpTopics = cache(async () => {
  try { return editorialHelpTopics(await fetchHelpEditorial(apiOrigin())) }
  catch { return editorialHelpTopics({}) }
})
