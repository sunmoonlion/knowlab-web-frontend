'use client'
import { createContext, useContext, useMemo, type ReactNode } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { NextIntlClientProvider, useLocale, useMessages, useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { TrialReceipt } from '@/lib/program-editor/trials'
import { candidateClient, type Scope } from './api'
import { WorkbenchError } from './error'
import zh from './shared/zh-CN.json'
import en from './shared/en.json'

export const receiptPrefix = ['studio-program'] as const
export function notifyUsage(client: QueryClient, owner: string) {
  void client.invalidateQueries({
    queryKey: [...receiptPrefix, 'program-trials', owner],
    refetchType: 'none',
  })
}

type Report = (row: TrialReceipt) => ReactNode
type Host = ReturnType<typeof candidateClient> & {
  user: { actorId: string }
  locale: string
  csrfToken: string
  workshop: boolean
  afterReceipt: Report
}
const Context = createContext<Host | null>(null)

export function EditorMessages({ children }: { children: ReactNode }) {
  const locale = useLocale()
  const messages = useMessages()
  return (
    <NextIntlClientProvider
      locale={locale}
      messages={{ ...messages, ...(locale === 'zh-CN' ? zh : en) }}
    >
      {children}
    </NextIntlClientProvider>
  )
}

export function WorkshopHost({
  scope,
  id,
  afterReceipt,
  children,
}: {
  scope: Scope
  id: string
  afterReceipt: Report
  children: ReactNode
}) {
  const locale = useLocale()
  const client = useMemo(() => candidateClient(scope, id), [scope, id])
  return (
    <EditorMessages>
      <Context.Provider
        value={{
          ...client,
          locale,
          csrfToken: scope.csrfToken,
          user: { actorId: scope.actorId },
          workshop: true,
          afterReceipt,
        }}
      >
        {children}
      </Context.Provider>
    </EditorMessages>
  )
}
export function useEditor() {
  const host = useContext(Context)
  if (!host) throw new Error('Missing workshop editor host')
  return host
}
export function RequestFailure({ error, retry }: { error: unknown; retry?: () => void }) {
  const t = useTranslations('toolCandidate')
  const status = error instanceof WorkbenchError ? error.status : undefined
  const reason =
    status === 401 || status === 403
      ? 'denied'
      : status === 409
        ? 'changed'
        : status === 422
          ? 'invalid'
          : 'unavailable'
  return (
    <div role="alert" className="space-y-2 text-sm">
      <p>{t(reason)}</p>
      {retry && (
        <Button variant="outline" type="button" onClick={retry}>
          {t('check')}
        </Button>
      )}
    </div>
  )
}
