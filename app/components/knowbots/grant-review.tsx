'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useFormatter, useTranslations } from 'next-intl'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { requestJson, ApiClientError } from '@/lib/common/api-client'

const time = z.iso.datetime({ offset: true })
const status = z.enum(['active', 'pending', 'expired', 'ended', 'declined', 'revoked'])
const impact = z.strictObject({
  grant_id: z.uuid(),
  request_id: z.uuid(),
  title: z.string(),
  kind: z.enum(['incubate', 'test']),
  draft_id: z.uuid().nullable(),
  status,
  granted_at: time,
  expires_at: time.nullable(),
  ended_at: time.nullable(),
  runs: z.array(
    z.strictObject({
      number: z.number().int().positive(),
      status: z.enum([
        'queued',
        'running',
        'waiting',
        'succeeded',
        'failed',
        'over_budget',
        'cancelled',
        'passed',
        'platform_error',
      ]),
      spent: z.string().nullable(),
      pending: z.boolean(),
    }),
  ),
  proposals: z.number().int().nonnegative(),
  can_withdraw: z.boolean(),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
})
type Grant = z.infer<typeof impact>
type Phase =
  | 'loading'
  | 'ready'
  | 'confirm'
  | 'sending'
  | 'unknown'
  | 'changed'
  | 'unavailable'
  | 'missing'
export function GrantReview({ id, csrf }: { id: string; csrf: string }) {
  const t = useTranslations('grant')
  const fmt = useFormatter()
  const when = (value: string) =>
    fmt.dateTime(new Date(value), { dateStyle: 'medium', timeStyle: 'short' })
  const url = '/api/web/v1/authorizations/' + id
  const [row, setRow] = useState<Grant>()
  const [phase, setPhase] = useState<Phase>('loading')
  const current = useRef<AbortController | null>(null)
  const writing = useRef(false)
  const read = useCallback(async () => {
    if (writing.current) return
    current.current?.abort()
    const controller = new AbortController()
    current.current = controller
    setRow(undefined)
    setPhase('loading')
    if (document.hidden) return
    try {
      const value = impact.parse(
        await requestJson(url, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]),
        }),
      )
      if (controller.signal.aborted) return
      if (value.grant_id !== id) throw Error('grant')
      setRow(value)
      setPhase('ready')
    } catch (e) {
      if (!controller.signal.aborted)
        setPhase(e instanceof ApiClientError && e.status === 404 ? 'missing' : 'unavailable')
    }
  }, [id, url])
  useEffect(() => {
    const refresh = () => void read()
    refresh()
    window.addEventListener('pageshow', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      current.current?.abort()
      window.removeEventListener('pageshow', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [read])
  async function withdraw() {
    if (phase !== 'confirm' || writing.current || !row?.can_withdraw) return
    writing.current = true
    setPhase('sending')
    setRow(undefined)
    try {
      const saved = impact.parse(
        await requestJson(url + '/withdraw', {
          method: 'POST',
          body: { confirm: true, revision: row.revision },
          csrfToken: csrf,
          signal: AbortSignal.timeout(12000),
        }),
      )
      if (saved.grant_id !== id || saved.status !== 'revoked' || !saved.ended_at)
        throw Error('receipt')
      setRow(saved)
      setPhase('ready')
    } catch (e) {
      setPhase(e instanceof ApiClientError && e.status === 409 ? 'changed' : 'unknown')
    } finally {
      writing.current = false
    }
  }
  return (
    <section className="mx-auto w-full max-w-3xl min-w-0 space-y-5 pb-10 [overflow-wrap:anywhere]">
      <h1 className="text-2xl font-semibold">{t('title')}</h1>
      {!row ? (
        <div role="status" className="space-y-4">
          <p>{t(phase)}</p>
          {phase !== 'loading' && phase !== 'sending' && (
            <Button className="min-h-11" onClick={() => void read()}>
              {t('check')}
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="space-y-2 rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-xl font-medium">{row.title}</h2>
              <strong role="status">{t('states.' + row.status)}</strong>
            </div>
            <p>{t(row.kind)}</p>
            <dl className="grid gap-1 text-sm sm:grid-cols-[8rem_1fr] sm:gap-2">
              <dt>{t('grantId')}</dt>
              <dd>{row.grant_id}</dd>
              <dt>{t('requestId')}</dt>
              <dd>{row.request_id}</dd>
              {row.draft_id && (
                <>
                  <dt>{t('draftId')}</dt>
                  <dd>{row.draft_id}</dd>
                </>
              )}
              <dt>{t('since')}</dt>
              <dd>{when(row.granted_at)}</dd>
              <dt>{t('until')}</dt>
              <dd>{row.expires_at ? when(row.expires_at) : t('process')}</dd>
              {row.ended_at && (
                <>
                  <dt>{t('end')}</dt>
                  <dd>{when(row.ended_at)}</dd>
                </>
              )}
            </dl>
          </div>
          <section className="space-y-2" aria-labelledby="rounds">
            <h2 id="rounds" className="font-semibold">
              {t('runs')}
            </h2>
            {!row.runs.length && <p>{t('none')}</p>}
            {row.runs.map((r) => (
              <p key={r.number}>
                {t('number', { number: r.number })} · {t('states.' + r.status)} ·{' '}
                {r.spent === null ? t('costUnknown') : t('spent', { value: r.spent })}
              </p>
            ))}
            {row.runs.some((r) => r.pending) && <p role="status">{t('pendingResult')}</p>}
          </section>
          {row.can_withdraw && (
            <section className="space-y-3 rounded-lg border p-4">
              <h2 className="font-semibold">{t('impact')}</h2>
              <p>
                {row.kind === 'incubate'
                  ? t('incubationImpact', { count: row.proposals })
                  : t('testImpact')}
              </p>
              {phase === 'confirm' ? (
                <>
                  <p role="alert">{t('question')}</p>
                  <div className="flex flex-wrap gap-3">
                    <Button
                      className="min-h-11"
                      variant="outline"
                      onClick={() => setPhase('ready')}
                    >
                      {t('cancel')}
                    </Button>
                    <Button
                      className="min-h-11"
                      variant="destructive"
                      onClick={() => void withdraw()}
                    >
                      {t('confirm')}
                    </Button>
                  </div>
                </>
              ) : (
                <Button className="min-h-11" variant="outline" onClick={() => setPhase('confirm')}>
                  {t('withdraw')}
                </Button>
              )}
            </section>
          )}
          {!row.can_withdraw && row.status === 'active' && row.kind === 'test' && (
            <p>{t('alreadyStarted')}</p>
          )}
          <Button variant="outline" className="min-h-11" onClick={() => void read()}>
            {t('check')}
          </Button>
        </>
      )}
    </section>
  )
}
