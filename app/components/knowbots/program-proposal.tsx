'use client'

import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { requestJson } from '@/lib/common/api-client'
import type { ToolProgram, FormalSource } from '@/contracts/formal-methods'

const pin = z.strictObject({
  source_id: z.uuid(),
  entry: z.string().min(1).max(200),
  version: z.number().int().positive(),
  digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
  contract_digest: z.string().regex(/^sha256:[a-f0-9]{64}$/),
})
const reply = z.strictObject({
  contract_version: z.literal(1),
  review: z
    .strictObject({
      grant_id: z.uuid(),
      deadline: z.iso.datetime({ offset: true }),
      request_version: z.number().int().positive(),
      revision: z.number().int().nonnegative(),
      previous: z.uuid().nullable(),
      open: z.boolean(),
      candidate: pin.nullable(),
      proposal: z
        .strictObject({
          id: z.uuid(),
          state: z.enum(['pending', 'accepted', 'rejected', 'withdrawn', 'void']),
          reason: z.string(),
          proposed_at: z.iso.datetime({ offset: true }),
        })
        .nullable(),
    })
    .nullable(),
})
const rejection = z.strictObject({ contract_version: z.literal(1), proposal_id: z.uuid() })

function identity({ source_id, version, digest, contract_digest, entry }: ToolProgram) {
  return { source_id, version, digest, contract_digest, entry }
}

export function ProgramProposal({
  methodId,
  revision,
  original,
  program,
  csrfToken,
  canAccept,
  saving,
  onAccept,
}: {
  methodId: string
  revision: number
  original: FormalSource
  program: ToolProgram | null
  csrfToken: string
  canAccept: boolean
  saving: boolean
  onAccept: (id: string) => void
}) {
  const t = useTranslations('programProposal')
  const path = '/api/web/v1/method-drafts/' + encodeURIComponent(methodId) + '/program-review'
  const view = useQuery({
    queryKey: ['program-review', methodId, revision],
    queryFn: async () => {
      const data = reply.parse(await requestJson(path + '?revision=' + revision))
      if (data.review && data.review.revision !== revision) throw Error('program_review_changed')
      return data.review
    },
    refetchInterval: (query) => (query.state.data ? 15000 : false),
    refetchOnWindowFocus: 'always',
    gcTime: 0,
    retry: false,
  })
  const review = view.data
  const proposal = review?.proposal
  const candidate = review?.candidate
  const comparing =
    program?.program_access &&
    program.source_id === original.source &&
    String(program.version) !== original.version
  const selected =
    !!candidate &&
    !!program &&
    candidate.source_id === program.source_id &&
    candidate.entry === program.entry &&
    candidate.version === program.version &&
    candidate.digest === program.digest &&
    candidate.contract_digest === program.contract_digest
  const change = useMutation({
    mutationFn: async (action: 'allow' | 'close' | 'reject') => {
      if (!review) throw Error('program_review_changed')
      const { grant_id, deadline, request_version, previous } = review
      if (action === 'reject') {
        if (!proposal || !previous) throw Error('program_review_changed')
        const result = rejection.parse(
          await requestJson(path, {
            method: 'POST',
            csrfToken,
            body: { action, review_id: previous, proposal_id: proposal.id, revision },
          }),
        )
        if (result.proposal_id !== proposal.id) throw Error('program_review_changed')
      } else {
        if (action === 'allow' && !comparing) throw Error('program_review_changed')
        reply.parse(
          await requestJson(path, {
            method: 'POST',
            csrfToken,
            body: {
              grant_id,
              deadline,
              request_version,
              revision,
              previous,
              candidate: action === 'allow' && program ? identity(program) : null,
            },
          }),
        )
      }
    },
    onSettled: () => view.refetch(),
    retry: false,
  })
  if (view.isError) return <p role="alert">{t('failed')}</p>
  if (!review) return null
  const busy = change.isPending || saving || view.isFetching
  return (
    <section
      className="min-w-0 space-y-3 rounded-lg border p-4 text-sm [overflow-wrap:anywhere]"
      aria-label={t('heading')}
    >
      <h4 className="font-semibold">{t('heading')}</h4>
      <p>{t('current', { version: original.version, revision })}</p>
      {change.isError && <p role="alert">{t('failed')}</p>}
      {review.open ? (
        <>
          {candidate ? (
            <p>
              {t(proposal?.state ?? 'shared', { version: candidate.version })} · {candidate.entry}
            </p>
          ) : (
            <p>{t('stale')}</p>
          )}
          {proposal && <p className="whitespace-pre-wrap">{proposal.reason}</p>}
          {proposal?.state === 'pending' && candidate && (
            <>
              <p>{t('compare', { version: candidate.version })}</p>
              <div className="flex flex-wrap gap-3">
                <Button
                  type="button"
                  className="min-h-11"
                  disabled={!selected || !canAccept || busy}
                  onClick={() => onAccept(proposal.id)}
                >
                  {t('accept', { version: candidate.version })}
                </Button>
                <Button
                  type="button"
                  className="min-h-11"
                  variant="outline"
                  disabled={busy}
                  onClick={() => change.mutate('reject')}
                >
                  {t('decline')}
                </Button>
              </div>
            </>
          )}
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            disabled={busy}
            onClick={() => change.mutate('close')}
          >
            {t('close')}
          </Button>
        </>
      ) : (
        <>
          <p>{t('boundary')}</p>
          {program && comparing ? (
            <Button
              type="button"
              className="min-h-11"
              variant="outline"
              disabled={busy}
              onClick={() => change.mutate('allow')}
            >
              {t('allow', { from: original.version, to: program.version })}
            </Button>
          ) : (
            <p>{t('select')}</p>
          )}
        </>
      )}
    </section>
  )
}
