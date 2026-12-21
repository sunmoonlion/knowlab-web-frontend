'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'

import { Button } from '@/components/ui/button'
import type { MethodDraftDetail } from '@/lib/knowbots/method-drafts'
import { programChecks, readProgramTrial, type ProgramCheck } from '@/lib/knowbots/program-checks'
import { useWhen } from './shared'

type Props = { actorId: string; detail: MethodDraftDetail }

function TrialOutcome({ actorId, detail, row }: Props & { row: ProgramCheck }) {
  const t = useTranslations('programChecks')
  const state = useTranslations('formalExecution.status')
  const lookup = useQuery({
    queryKey: [
      'program-trial-receipt',
      actorId,
      detail.workdraft_id,
      row.run_id,
      row.request_digest,
    ],
    queryFn: () => readProgramTrial(detail, row),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  if (lookup.isPending) return <p role="status">{t('loading')}</p>
  if (lookup.isError) return <p role="alert">{t('unavailable')}</p>
  return (
    <div className="text-sm">
      <p>
        {t('result')} · {state(lookup.data.status)}
      </p>
      <ul>
        {lookup.data.cases.map((c) => (
          <li key={c.case_id + '/' + c.repetition}>
            {c.case_id} · {c.repetition} · {state(c.status)}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Evidence({ actorId, detail, row }: Props & { row: ProgramCheck }) {
  const t = useTranslations('programChecks')
  const state = useTranslations('formalExecution.status')
  const when = useWhen()
  const [open, show] = useState(false)
  return (
    <li className="space-y-2 py-3">
      <p className="font-medium">
        {t('pin', { version: row.version, revision: row.revision })} · {row.source_id.slice(0, 8)} ·{' '}
        {when(row.submitted_at)}
      </p>
      <p>
        {row.suite ? t('trial') : t('governance')} ·{' '}
        {row.status === 'pending' ? t('pending') : state(row.status)}
      </p>
      {!row.matches && <p>{t('old')}</p>}
      {!!row.checks.length && (
        <p>{t('confirmed', { names: row.checks.map((k) => t(k)).join(' / ') })}</p>
      )}
      {!!row.missing.length && (
        <p>{t('missing', { names: row.missing.map((k) => t(k)).join(' / ') })}</p>
      )}
      {!!row.uncovered && <p>{t('uncovered', { count: row.uncovered })}</p>}
      <p className="text-muted-foreground">
        {t('run')} · {row.run_id}
      </p>
      {row.suite && (
        <>
          <p>
            {t('suite', { version: row.suite.version })} · {row.suite.suite_id.slice(0, 8)}
          </p>
          <ul>
            {row.cases.map((c) => (
              <li key={c.case_id}>
                {c.case_id} · {t(c.caller)} ·{' '}
                {t('threshold', { count: c.repetitions, required: c.minimum_passes })}
              </li>
            ))}
          </ul>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            aria-expanded={open}
            onClick={() => show(!open)}
          >
            {open ? t('hide') : t('view')}
          </Button>
          {open && <TrialOutcome actorId={actorId} detail={detail} row={row} />}
        </>
      )}
    </li>
  )
}

export function ProgramChecks({ actorId, detail, currentRun }: Props & { currentRun: string }) {
  const t = useTranslations('programChecks')
  const [after, move] = useState<string | null>(null)
  const query = useQuery({
    queryKey: [
      'program-checks',
      actorId,
      detail.method_id,
      detail.request_id,
      detail.workdraft_id,
      detail.revision,
      currentRun,
      after,
    ],
    queryFn: () => programChecks(detail, after),
    enabled: !!detail.request_id,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: 'always',
  })
  const page = query.isSuccess && !query.isFetching ? query.data : null
  const outputs = Object.keys(detail.draft_contract.procedure?.outputs ?? {})
  const covered = page?.rows.some((r) => r.matches && r.status === 'passed')
  const scope = detail.source
  if (!scope || scope.kind !== 'registered_script') return null
  return (
    <section
      aria-label={t('title')}
      className="min-w-0 space-y-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]"
    >
      <h3 className="font-semibold">
        {t('title')} · {t('pin', { version: scope.version, revision: detail.revision })}
      </h3>
      <p>{covered ? t('found') : t('scope')}</p>
      <ul className="list-disc space-y-1 pl-4">
        <li>{t('outputs', { names: outputs.join(', ') || t('incomplete') })}</li>
        <li>{t('cases', { callers: detail.allowed_callers.map((k) => t(k)).join(' / ') })}</li>
        <li>{t('permissions')}</li>
      </ul>
      {detail.request_id && (
        <>
          <Button
            type="button"
            className="min-h-11"
            variant="outline"
            disabled={query.isFetching}
            onClick={() => (after ? move(null) : void query.refetch())}
          >
            {after ? t('first') : t('refresh')}
          </Button>
          {query.isFetching ? (
            <p role="status">{t('loading')}</p>
          ) : query.isError ? (
            <p role="alert">{t('unavailable')}</p>
          ) : (
            page && (
              <>
                {!page.rows.length && <p>{t('empty')}</p>}
                {!covered && page.rows.some((r) => !r.matches) && <p>{t('retest')}</p>}
                <ul className="divide-y">
                  {page.rows.map((row) => (
                    <Evidence key={row.run_id} actorId={actorId} detail={detail} row={row} />
                  ))}
                </ul>
                {page.after && (
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => move(page.after)}
                  >
                    {t('next')}
                  </Button>
                )}
              </>
            )
          )}
        </>
      )}
    </section>
  )
}
