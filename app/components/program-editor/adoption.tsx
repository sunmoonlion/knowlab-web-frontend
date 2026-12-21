'use client'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import { ProgramAccess, ProgramExecutor } from '@/components/knowbots/program-executor'
import { validExtraction } from '@/components/knowbots/program-wiring'
import { PortReview, useExtractionReview } from '@/components/knowbots/tool-program-review'
import type { MethodDraftDetail } from '@/lib/knowbots/method-drafts'
import { launchKey, programEntries } from '@/lib/program-editor/launch'
import type { TrialReceipt, TrialTarget } from '@/lib/program-editor/trials'
import { type Adoption, type CandidateState } from './api'
import { useEditor, RequestFailure } from './host'
import { currentTool } from './tool-contract'

type Pin = Extract<TrialTarget, { draft_id: string }>
type Intent = Omit<Adoption, 'operation_id'>
const input = 'mt-1 block w-full rounded-md border bg-background p-2 text-sm'
export function AdoptionReview({
  detail,
  pin,
  trial,
  submit,
}: {
  detail: MethodDraftDetail
  pin: Pin
  trial: TrialReceipt
  submit: (request: Intent) => void
}) {
  const t = useTranslations('toolCandidate')
  const { readCandidate, user } = useEditor()
  const previous = currentTool(detail)
  const query = useQuery({
    queryKey: ['draft-candidate', user.actorId, pin.draft_id, pin.revision, pin.stamp],
    queryFn: () => readCandidate(pin),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })
  const extraction = useExtractionReview(previous, query.data?.suggested ?? null, true)
  const [choice, setChoice] = useState<{ plan: typeof extraction.plan }>()
  const plan = choice ? choice.plan : extraction.plan
  const [instructions, describe] = useState(previous?.instructions ?? '')
  const [stop, limit] = useState(previous?.stop_conditions.join('\n') ?? '')
  if (query.isError)
    return <RequestFailure error={query.error} retry={() => void query.refetch()} />
  const candidate = query.data
  if (!candidate) return <p role="status">{t('loading')}</p>
  const { suggested, source, contract_digest, program_access } = candidate
  if (!program_access) return <ProgramAccess access={null} />
  const contract = source.program_contract
  const selected = contract.alternatives
    ? programEntries(contract).find((row) => launchKey(row) === trial.entry_key)
    : trial.entry_key
      ? undefined
      : contract.entrypoint
  if (!suggested || source.digest !== pin.digest || !selected || selected.kind !== trial.entry)
    return <p role="alert">{t('incompatible')}</p>
  const entry = trial.entry_key ?? selected.path
  const stop_conditions = stop
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
  return (
    <section
      aria-label={t('review')}
      className="min-w-0 space-y-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]"
    >
      <h4 className="font-semibold">
        {t('review')} · {source.name} · {entry}
      </h4>
      <ProgramAccess access={program_access} />
      {extraction.notice}
      <ProgramExecutor
        callerLimit={source.program_contract.caller_limit}
        inputs={suggested.inputs}
        plan={plan}
        onChange={(value) => setChoice({ plan: value })}
      />
      <PortReview fields={suggested} current={previous} />
      <details>
        <summary className="cursor-pointer">{t('proof')}</summary>
        <p>
          {t('trial')} · {trial.trial_id}
        </p>
        <p>
          {t('program', { revision: pin.revision })} · {pin.digest}
        </p>
        <p>
          {t('contract')} · {contract_digest}
        </p>
        <pre className="max-h-64 overflow-auto text-xs whitespace-pre-wrap">
          {JSON.stringify({ entry: selected, ...suggested }, null, 2)}
        </pre>
      </details>
      <label className="block">
        {t('instructions')}
        <textarea
          rows={2}
          className={input}
          maxLength={20000}
          value={instructions}
          onChange={(e) => describe(e.target.value)}
        />
      </label>
      <label className="block">
        {t('stop')}
        <textarea
          rows={2}
          className={input}
          maxLength={20000}
          value={stop}
          onChange={(e) => limit(e.target.value)}
        />
      </label>
      <p>{t('confirm', { revision: detail.revision })}</p>
      <Button
        type="button"
        className="min-h-11"
        disabled={
          extraction.required ||
          !validExtraction(suggested.inputs, plan, source.program_contract.caller_limit) ||
          !instructions.trim() ||
          !stop_conditions.length ||
          stop_conditions.length > 30
        }
        onClick={() =>
          submit({
            draft_id: pin.draft_id,
            revision: detail.revision,
            candidate_revision: pin.revision,
            stamp: pin.stamp,
            digest: pin.digest,
            trial_id: trial.trial_id,
            binding: {
              ...suggested,
              program_access,
              entry,
              contract_digest,
              ai_role: plan ? 'executor' : 'not_required',
              ...(plan ? { program_extraction: plan } : {}),
              instructions: instructions.trim(),
              stop_conditions,
            },
          })
        }
      >
        {t('adopt')}
      </Button>
    </section>
  )
}

export function RegisteredReview({
  detail,
  row,
  finish,
}: {
  detail: MethodDraftDetail
  row: CandidateState
  finish: (intent: Adoption, action: 'bind' | 'release') => void
}) {
  const t = useTranslations('toolCandidate')
  const { intent, registered } = row
  if (!intent || !registered) return <p role="alert">{t('unavailable')}</p>
  const { binding } = intent
  return (
    <section
      aria-label={t('registered')}
      className="min-w-0 space-y-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]"
    >
      <h4 className="font-semibold">{t('registered')}</h4>
      <p>
        {registered.name} · v{registered.version} · {binding.entry}
      </p>
      <p>{registered.digest}</p>
      <p>
        {t('trial')} · {intent.trial_id}
      </p>
      <p>{t('recheck', { before: intent.revision, after: detail.revision })}</p>
      <ProgramAccess access={binding.program_access} />
      <PortReview fields={binding} current={currentTool(detail)} />
      <p>{binding.instructions}</p>
      <ul>
        {binding.stop_conditions.map((condition, i) => (
          <li key={i}>{condition}</li>
        ))}
      </ul>
      <details>
        <summary className="cursor-pointer">{t('proof')}</summary>
        <pre className="max-h-64 overflow-auto text-xs whitespace-pre-wrap">
          {JSON.stringify(intent, null, 2)}
        </pre>
      </details>
      <ProgramExecutor inputs={binding.inputs} plan={binding.program_extraction} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" className="min-h-11" onClick={() => finish(intent, 'bind')}>
          {t('bind')}
        </Button>
        <Button
          type="button"
          className="min-h-11"
          variant="outline"
          onClick={() => finish(intent, 'release')}
        >
          {t('release')}
        </Button>
      </div>
    </section>
  )
}
