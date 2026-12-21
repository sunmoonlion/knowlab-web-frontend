'use client'
import { useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { fetchMethodDraft, type MethodDraftDetail } from '@/lib/knowbots/method-drafts'
import { type Adoption, type Scope, adopt, finish, resume } from './api'
import { RequestFailure, WorkshopHost } from './host'
import { Editor } from './shared/program-editor'
import { pendingSubmission } from './shared/pending-submission'
import { AdoptionReview, RegisteredReview } from './adoption'
import { presetFields, ToolContext } from './tool-contract'
import { WorkbenchError } from './error'

export default function Workshop({
  actorId,
  csrfToken,
  methodId,
  close,
}: {
  actorId: string
  csrfToken: string
  methodId: string
  close: (detail?: MethodDraftDetail, notice?: string) => void
}) {
  const t = useTranslations('toolCandidate')
  const client = useQueryClient()
  const [busy, working] = useState(false)
  const [failure, fail] = useState<unknown>(null)
  const sending = useRef(false)
  const pending = useMemo(
    () => pendingSubmission('studio-adoption/' + actorId + '/' + methodId),
    [actorId, methodId],
  )
  const query = useQuery({
    queryKey: ['tool-editor', actorId, methodId],
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () => {
      const detail = await fetchMethodDraft(methodId)
      const scope: Scope = { actorId, csrfToken, methodId, revision: detail.revision }
      const operation = pending.read()
      const { row, draft } = await resume(scope, operation || undefined)
      if (operation && row.state !== 'registering') {
        pending.clear(operation)
        if (row.state === 'empty') throw new WorkbenchError('tool_candidate_changed', 409)
      }
      return { scope, detail, row, draft, id: row.draft_id ?? crypto.randomUUID() }
    },
  })
  const check = () => {
    fail(null)
    void query.refetch()
  }
  const back = (detail?: MethodDraftDetail, notice?: string) => {
    void client.invalidateQueries({ queryKey: ['studio-sources', methodId], refetchType: 'none' })
    close(detail, notice)
  }
  const leave = (detail?: MethodDraftDetail, notice?: string) => (
    <Button
      type="button"
      variant="outline"
      className="min-h-11"
      onClick={() => back(detail, notice)}
    >
      {t('leave')}
    </Button>
  )
  if (query.isFetching || busy) return <p role="status">{t(busy ? 'saving' : 'loading')}</p>
  if (failure || query.isError || !query.data)
    return (
      <div className="space-y-3">
        <RequestFailure error={failure || query.error} retry={check} />
        {leave()}
      </div>
    )
  const { scope, detail, row, draft, id } = query.data
  async function submit(
    request: Omit<Adoption, 'operation_id'> | Adoption,
    action?: 'bind' | 'release',
  ) {
    if (sending.current) return
    sending.current = true
    working(true)
    try {
      const checked = await pending.submit(
        async (operation_id) => {
          const result =
            action && 'operation_id' in request
              ? await finish(scope, request, action)
              : await adopt(scope, { ...request, operation_id })
          const current = await fetchMethodDraft(methodId)
          if (result.bound_revision && result.bound_revision > current.revision)
            throw new WorkbenchError('wrong_program')
          return { result, current }
        },
        'operation_id' in request ? request.operation_id : undefined,
      )
      const { result, current } = checked
      if (result.state !== 'bound' && result.state !== 'released') return check()
      back(current, t(result.state, { revision: result.bound_revision ?? current.revision }))
    } catch (error) {
      fail(error)
    } finally {
      sending.current = false
      working(false)
    }
  }
  return (
    <div className="min-w-0 space-y-4">
      <ToolContext detail={detail} />
      {row.state === 'registered' ? (
        <>
          <RegisteredReview detail={detail} row={row} finish={submit} />
          {leave(detail)}
        </>
      ) : row.state === 'registering' ? (
        <>
          <p role="status">{t('pending')}</p>
          <Button type="button" className="min-h-11" onClick={check}>
            {t('check')}
          </Button>{' '}
          {leave(detail)}
        </>
      ) : row.state === 'discarded' ? (
        <>
          <p role="status">{t('discarded')}</p>
          {leave(detail)}
        </>
      ) : row.state === 'bound' || row.state === 'released' ? (
        <>
          <p role="status">
            {t(row.state, { revision: row.bound_revision ?? detail.revision })} ·{' '}
            {row.registered?.name} · v{row.registered?.version}
          </p>
          {leave(detail)}
        </>
      ) : (
        <WorkshopHost
          scope={scope}
          id={id}
          afterReceipt={(trial) =>
            trial.state === 'succeeded' &&
            trial.comparison === 'matched' &&
            trial.received_inputs?.length &&
            trial.expected &&
            'draft_id' in trial.source ? (
              <AdoptionReview
                key={trial.trial_id}
                trial={trial}
                detail={detail}
                pin={trial.source}
                submit={submit}
              />
            ) : null
          }
        >
          <Editor
            key={id}
            initial={draft}
            preset={{ id, fields: presetFields(detail) }}
            cancel={() => back(detail)}
            privateNotice={t('private')}
          />
        </WorkshopHost>
      )}
    </div>
  )
}
