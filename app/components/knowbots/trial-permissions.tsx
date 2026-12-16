'use client'

import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { requestJson } from '@/lib/common/api-client'
import { parseFormalReply } from '@/lib/knowbots/formal-methods'

const item = z
  .object({
    question_id: z.uuid(),
    run_id: z.string().min(1),
    case_id: z.string().min(1),
    step_id: z.string().nullable(),
    pending: z.boolean(),
  })
  .strict()
const list = z.object({ items: z.array(item) }).strict()
const choice = z.enum(['accept', 'decline', 'cancel'])
const permission = z
  .object({
    run_id: z.string().min(1),
    interaction_id: z.uuid(),
    case_id: z.string().min(1),
    approval_kind: z.literal('codex'),
    subject_digest: z.string().regex(/^[0-9a-f]{64}$/),
    target_state_version: z.number().int().nonnegative(),
    expires_at: z.iso.datetime({ offset: true }),
    subject: z.record(z.string(), z.json()),
    choices: z.array(choice).max(3),
    decision: choice.nullable(),
  })
  .strict()
  .refine((v) =>
    v.decision
      ? !v.choices.length && !Object.keys(v.subject).length
      : v.subject.approval_kind === 'codex' &&
        v.subject.capability_call_id == null &&
        v.choices.length > 0 &&
        new Set(v.choices).size === v.choices.length,
  )
type Card = z.infer<typeof permission>
type Choice = z.infer<typeof choice>
type Props = { requestId: string; csrfToken: string }
const actionLabel = { accept: 'allow', decline: 'decline', cancel: 'stop' } as const

export function TrialPermissions({ requestId, csrfToken }: Props) {
  const t = useTranslations('trialPermission')
  const path =
    '/api/web/v1/knowbot-requests/' + encodeURIComponent(requestId) + '/trial-permissions'
  const query = useQuery({
    queryKey: ['trial-permissions', requestId],
    queryFn: async () => parseFormalReply(list, await requestJson(path)),
    retry: false,
    gcTime: 0,
  })
  if (query.isError)
    return (
      <div role="alert">
        {t('unavailable')}{' '}
        <Button type="button" variant="outline" onClick={() => void query.refetch()}>
          {t('check')}
        </Button>
      </div>
    )
  if (!query.data?.items.length) return null
  const renderCard = (origin: z.infer<typeof item>) => (
    <Permission
      key={origin.question_id}
      origin={origin}
      csrfToken={csrfToken}
      path={path + '/' + origin.question_id}
    />
  )
  const history = query.data.items.filter((entry) => !entry.pending)
  return (
    <section aria-label={t('title')} className="space-y-3">
      <h3 className="font-semibold">{t('title')}</h3>
      {query.data.items.filter((entry) => entry.pending).map(renderCard)}
      {history.length > 0 ? (
        <details>
          <summary className="min-h-11 cursor-pointer">{t('history')}</summary>
          {history.map(renderCard)}
        </details>
      ) : null}
    </section>
  )
}

function Permission({
  origin,
  csrfToken,
  path,
}: {
  origin: z.infer<typeof item>
  csrfToken: string
  path: string
}) {
  const t = useTranslations('trialPermission')
  const [card, setCard] = useState<Card | null>(null)
  const [busy, setBusy] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const [missing, setMissing] = useState(false)

  async function read() {
    const value = parseFormalReply(permission, await requestJson(path))
    if (
      value.run_id !== origin.run_id ||
      value.case_id !== origin.case_id ||
      (!origin.pending && !value.decision)
    )
      throw new Error('trial mismatch')
    setCard(value)
    setMissing(false)
    if (value.decision) setUncertain(false)
  }

  async function check() {
    if (busy) return
    setBusy(true)
    try {
      await read()
    } catch {
      setMissing(true)
      setCard(null)
    } finally {
      setBusy(false)
    }
  }

  async function decide(current: Card, decision: Choice) {
    if (
      busy ||
      uncertain ||
      !current.choices.includes(decision) ||
      Date.parse(current.expires_at) <= Date.now()
    )
      return
    setBusy(true)
    setUncertain(true)
    const { approval_kind, case_id, run_id, interaction_id, target_state_version, subject_digest } =
      current
    const binding = {
      approval_kind,
      case_id,
      run_id,
      interaction_id,
      target_state_version,
      subject_digest,
    }
    try {
      const value = parseFormalReply(
        permission,
        await requestJson(path, { method: 'POST', csrfToken, body: { ...binding, decision } }),
      )
      if (
        value.decision !== decision ||
        Object.entries(binding).some(([k, v]) => value[k as keyof Card] !== v)
      )
        throw new Error('trial mismatch')
      setCard(value)
      setUncertain(false)
    } catch {
      try {
        await read()
      } catch {
        setCard(null)
        setMissing(true)
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className="min-w-0 space-y-3 rounded border p-3 [overflow-wrap:anywhere]">
      <p>
        {t('case', { id: origin.case_id })}
        {origin.step_id ? ' · ' + origin.step_id : ''}
      </p>
      <p className="text-sm">{t('run', { id: origin.run_id })}</p>
      {missing ? <p role="alert">{t('unavailable')}</p> : null}
      {uncertain && !busy ? <p role="status">{t('unknown')}</p> : null}
      {card?.decision ? (
        <p role="status">
          {t('receipt', { choice: t(actionLabel[card.decision]), id: card.interaction_id })}
        </p>
      ) : null}
      {card && !card.decision && !uncertain ? (
        <>
          <p>{t('scope')}</p>
          <p className="text-sm">
            {t('expires', { time: new Date(card.expires_at).toLocaleString() })}
          </p>
          <pre
            dir="ltr"
            className="bg-muted rounded p-2 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap"
          >
            {JSON.stringify(card.subject, null, 2)}
          </pre>
          {Date.parse(card.expires_at) <= Date.now() ? (
            <p>{t('expired')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {card.choices.map((c) => (
                <Button
                  type="button"
                  disabled={busy}
                  variant={c === 'accept' ? 'default' : 'outline'}
                  className="h-auto min-h-11 max-w-full whitespace-normal"
                  key={c}
                  onClick={() => void decide(card, c)}
                >
                  {t(actionLabel[c])}
                </Button>
              ))}
            </div>
          )}
        </>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {!card || uncertain || Date.parse(card.expires_at) <= Date.now() ? (
          <Button
            type="button"
            disabled={busy}
            className="min-h-11"
            variant="outline"
            onClick={() => void check()}
          >
            {t(!origin.pending || uncertain || missing || card ? 'check' : 'open')}
          </Button>
        ) : null}
        {card ? (
          <Button
            type="button"
            disabled={busy}
            className="min-h-11"
            variant="ghost"
            onClick={() => setCard(null)}
          >
            {t('close')}
          </Button>
        ) : null}
      </div>
    </article>
  )
}
