'use client'

import { createContext, useContext, type ReactNode } from 'react'

const PublishedIntro = createContext<string | null>(null)

export function IntroProvider({ value, children }: { value: string | null; children: ReactNode }) {
  return <PublishedIntro.Provider value={value}>{children}</PublishedIntro.Provider>
}

export function IntroText({ fallback }: { fallback: string }) {
  return useContext(PublishedIntro) ?? fallback
}
