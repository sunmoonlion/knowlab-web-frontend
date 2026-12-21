'use client'

import { validRoundBudget } from './round-budget'
import { useBudgetDefault } from '@/components/platform/budget-default'

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState } from 'react'
import { TrialModelSettings, TrialModelReceipt } from './trial-model-settings'
import { PartialTrialResult } from './partial-trial-result'
import { ApprovalSubject } from './approval-subject'
import { OriginalPicker, OriginalList } from '@/components/program-editor/shared/trial-originals'
import { EditorMessages } from '@/components/program-editor/host'
import { listTrialOriginals } from '@/components/program-editor/api'
import type { OriginalRef } from '@/lib/program-editor/originals'
import { Button } from '@/components/ui/button'
import {
  formalExecutionSpecSchema,
  type TrialModelPreview,
  type TrialChoices,
  parseTrialJson,
  UnsafeTrialInteger,
  suiteCoversCallers,
  type FormalExecutionResult,
} from '@/contracts/formal-method-execution'
import type { FormalDraft } from '@/contracts/formal-methods'
import { ApiClientError } from '@/lib/common/api-client'
import { fetchRoundComputers } from '@/lib/knowbots/client'
import {
  cancelFormalExecution,
  decideFormalExecution,
  getFormalExecution,
  getFormalSuite,
  startFormalExecution,
  reviewTrialModels,
  type FormalExecutionCommand,
} from '@/lib/knowbots/formal-method-execution'
import type { ValidationCommand } from '@/lib/knowbots/formal-methods'
import { TrialExample } from './trial-example'
import { supportsOrchestrationExecution } from '@/lib/knowbots/formal-orchestration'

const input = 'mt-1 w-full rounded border bg-background p-2 text-sm'
const terminal = (r?: FormalExecutionResult) =>
  !!r && ['passed', 'failed', 'cancelled'].includes(r.status)
type CaseEditor = {
  originals?: OriginalRef[][]
  case_id: string
  caller: 'host' | 'model'
  model_prompt: string
  reference: string
  excerpt: string
  approvedExcerpt: boolean
  values: string
  assertions: string
  covers: string[]
  outcome: 'succeeded' | 'rejected'
  rejection_code: 'authorization_denied' | 'approval_denied' | 'input_invalid'
  repetitions: number
  minimum_passes: number
}
const blank = (n: number, caller: CaseEditor['caller'] = 'host'): CaseEditor => ({
  caller,
  model_prompt: '',
  reference: '',
  excerpt: '',
  approvedExcerpt: false,
  case_id: `case_${n}`,
  values: '{}',
  assertions: '[]',
  covers: [],
  outcome: 'succeeded',
  rejection_code: caller === 'model' ? 'approval_denied' : 'authorization_denied',
  repetitions: 1,
  minimum_passes: 1,
})

export function FormalMethodExecution({
  actorId,
  methodId,
  requestId,
  revision,
  draft,
  disabled,
  csrfToken,
  resume,
  onRun,
  onResult,
  onActiveChange,
}: {
  actorId: string
  methodId: string
  requestId: string
  revision: number
  draft: FormalDraft | null
  disabled: boolean
  csrfToken: string
  resume?: ValidationCommand | null
  onRun: (command: ValidationCommand | null) => void
  onResult: (result: FormalExecutionResult) => void
  onActiveChange: (active: boolean) => void
}) {
  const t = useTranslations('formalExecution')
  const cache = useQueryClient()
  const procedure = draft?.definition.procedure
  const extraction = procedure?.kind === 'direct' ? procedure.program_extraction : undefined
  const orchestration = procedure?.kind === 'orchestration'
  const instruction =
    procedure?.kind === 'direct' &&
    (procedure.implementation.kind === 'skill_instruction' ||
      procedure.implementation.kind === 'registered_instruction')
  const licensedInstruction =
    instruction &&
    draft?.source?.kind === procedure.implementation.kind &&
    draft.source.license_basis !== 'pending' &&
    draft.allowed_callers.length === 1 &&
    draft.allowed_callers[0] === 'host' &&
    procedure.max_model_turns === 1 &&
    !procedure.implementation.requirement_ids.length &&
    !draft.definition.access_requirements.length &&
    !draft.definition.what_requires_approval.length
  const supported =
    licensedInstruction ||
    supportsOrchestrationExecution(draft) ||
    (draft?.definition.procedure.kind === 'direct' &&
      (draft.definition.procedure.implementation.kind === 'mcp' ||
        (draft.definition.procedure.implementation.kind === 'service_function' &&
          draft.definition.procedure.implementation.source === 'knowbase' &&
          draft.definition.procedure.implementation.entry === 'read_method_input' &&
          draft.source?.kind === 'service_function' &&
          draft.source.source === 'knowbase' &&
          draft.source.entry === 'read_method_input') ||
        (['a2a', 'skill_script', 'registered_script', 'service_function'].includes(
          draft.definition.procedure.implementation.kind,
        ) &&
          draft.allowed_callers.length === 1 &&
          draft.allowed_callers[0] === 'host')) &&
      (extraction
        ? draft.source?.kind === 'registered_script' &&
          draft.definition.procedure.max_model_turns === 1 &&
          draft.definition.procedure.ai_role === 'executor'
        : draft.definition.procedure.max_model_turns === 0))
  const [command, setCommand] = useState<ValidationCommand | null>(resume ?? null)
  const [reviewed, setReviewed] = useState<{
    scope: string
    command: FormalExecutionCommand
    choices: TrialChoices
    preview: TrialModelPreview
  } | null>(null)
  const sending = useRef(false)
  const [suite, setSuite] = useState(() => ({ suite_id: crypto.randomUUID(), version: 1 }))
  const [cases, setCases] = useState<CaseEditor[]>(() =>
    (draft?.allowed_callers ?? ['host']).map((caller, i) => blank(i + 1, caller)),
  )
  const [environment, setEnvironment] = useState('')
  const [root, setRoot] = useState('')
  const {
    amount: budget,
    setAmount: setBudget,
    notice: budgetNote,
  } = useBudgetDefault(
    'trial',
    requestId + '/' + methodId + '/' + revision,
    !!supported && !command,
  )
  const validBudget = validRoundBudget(budget)
  const [timeout, setTimeoutSeconds] = useState(300)
  const [wait, setWait] = useState(3600)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const computers = useQuery({
    queryKey: ['formal-computers', requestId],
    queryFn: () => fetchRoundComputers(requestId),
    enabled: !!supported && !command,
    retry: false,
  })
  const needsReview =
    orchestration || instruction || !!extraction || cases.some((c) => c.caller === 'model')
  const scope = JSON.stringify([
    requestId,
    methodId,
    revision,
    suite,
    cases,
    environment,
    root,
    budget,
    timeout,
    wait,
  ])
  const review = reviewed?.scope === scope ? reviewed : null
  const key = ['formal-execution', methodId, command?.run_id]
  const run = useQuery({
    queryKey: key,
    queryFn: () =>
      getFormalExecution(methodId, command!, cache.getQueryData<FormalExecutionResult>(key)),
    enabled: !!command && !busy,
    retry: false,
    refetchInterval: (query) =>
      terminal(query.state.data) ||
      (query.state.error instanceof ApiClientError && query.state.error.status === 404)
        ? false
        : 3000,
  })
  const result = run.data
  const missing = !result && run.error instanceof ApiClientError && run.error.status === 404
  const active = !!command && !missing && !terminal(result)
  useEffect(() => {
    onActiveChange(active)
  }, [active, onActiveChange])
  useEffect(() => {
    if (result) onResult(result)
  }, [result, onResult])
  const selected = computers.data?.computers.find((c) => c.environment_id === environment)
  const validRoot = !!selected?.roots.includes(root)
  const problem = (e: unknown) =>
    e instanceof ApiClientError ? e.problem.code : 'contract_or_network_error'
  const perform = async (action: () => Promise<FormalExecutionResult>, target = command) => {
    setBusy(true)
    setError(null)
    try {
      await cache.cancelQueries({ queryKey: ['formal-execution', methodId, target?.run_id] })
      const value = await action()
      cache.setQueryData(['formal-execution', methodId, target?.run_id], value)
    } catch (e) {
      const refused =
        e instanceof ApiClientError &&
        ([400, 403, 404, 422].includes(e.status) || e.problem.code === 'trial_models_changed')
      // Only a definitive refusal can clear the new run. A later GET supersedes a lost response.
      if (command || refused) setError(problem(e))
      if (refused) return false
    } finally {
      setBusy(false)
    }
    return true
  }
  const reprice = async (next: FormalExecutionCommand, choices: TrialChoices) => {
    setBusy(true)
    setError(null)
    setReviewed(null)
    try {
      const preview = await reviewTrialModels(methodId, next, choices, csrfToken)
      setReviewed({ scope, command: next, choices, preview })
    } catch (e) {
      setError(problem(e))
    } finally {
      setBusy(false)
    }
  }
  const start = async () => {
    if (!supported || !validBudget || disabled || busy || sending.current) return
    try {
      if (
        extraction &&
        cases.some((c) => !c.reference.trim() || !c.excerpt.trim() || !c.approvedExcerpt)
      ) {
        setError('receipt_approval')
        return
      }
      const originals = cases.flatMap((c) =>
        (c.originals ?? []).flatMap((files, i) =>
          files.length ? [{ case_id: c.case_id, repetition: i + 1, files }] : [],
        ),
      )
      const execution = formalExecutionSpecSchema.parse({
        ...(originals.length ? { originals } : {}),
        suite: {
          ...suite,
          cases: cases.map((c) => ({
            case_id: c.case_id,
            ...(c.outcome === 'succeeded' && c.covers.length ? { covers_promises: c.covers } : {}),
            ...(c.caller === 'model' ? { caller: 'model' } : {}),
            input: {
              values: parseTrialJson(c.values),
              ...(extraction
                ? { program_excerpt: { reference: c.reference, text: c.excerpt } }
                : {}),
              ...(c.caller === 'model' ? { model_prompt: c.model_prompt } : {}),
            },
            repetitions: c.repetitions,
            minimum_passes: c.minimum_passes,
            expected: {
              outcome: c.outcome,
              rejection_code:
                c.outcome === 'rejected'
                  ? extraction
                    ? 'approval_denied'
                    : c.rejection_code
                  : null,
              assertions: c.outcome === 'succeeded' ? parseTrialJson(c.assertions) : [],
            },
          })),
        },
        runner: { kind: 'user', environment_id: environment, workspace_root: root },
        budget: { limit: budget, currency: 'CNY' },
        timeout_seconds: timeout,
        max_wait_seconds: wait,
        ...(extraction || cases.some((c) => c.caller === 'model')
          ? { model_probe: { max_turns: 1, max_method_calls: 1 } }
          : {}),
      })
      if (
        extraction &&
        execution.suite.cases.some((c) =>
          Object.keys(c.input.values).some((key) => Object.hasOwn(extraction.anchors, key)),
        )
      ) {
        setError('duplicate_value')
        return
      }
      if (!draft || !suiteCoversCallers(execution.suite, draft.allowed_callers)) {
        setError('caller_coverage')
        return
      }
      const declaration = draft.definition.capability_declaration
      const covered = new Set(execution.suite.cases.flatMap((c) => c.covers_promises ?? []))
      if (
        declaration.conditions &&
        Object.keys(declaration.promises).some((id) => !covered.has(id))
      ) {
        setError('promise_coverage')
        return
      }
      const identity = {
        request_id: requestId,
        revision,
        run_id: review?.command.run_id ?? crypto.randomUUID(),
      }
      const next: FormalExecutionCommand = { ...identity, execution }
      if (needsReview && !review) {
        await reprice(next, {})
        return
      }
      if (review?.preview.issues.length) return
      if (review?.preview.approval)
        next.selection = { basis: review.preview.approval.basis, choices: review.choices }
      sending.current = true
      setCommand(identity)
      onRun(identity)
      setReviewed(null)
      try {
        if (!(await perform(() => startFormalExecution(methodId, next, csrfToken), next))) {
          setCommand(null)
          onRun(null)
        }
      } finally {
        sending.current = false
      }
    } catch (cause) {
      setError(cause instanceof UnsafeTrialInteger ? 'unsafe_integer' : 'suite_invalid')
    }
  }
  const update = (index: number, change: Partial<CaseEditor>) =>
    setCases((items) => items.map((c, i) => (i === index ? { ...c, ...change } : c)))
  const nextSuite = async () => {
    if (!result) return
    setBusy(true)
    setError(null)
    try {
      const saved = await getFormalSuite(requestId, result.suite)
      setSuite({ suite_id: saved.suite_id, version: saved.version + 1 })
      setCases(
        saved.cases.map((c) => ({
          case_id: c.case_id,
          caller: c.caller ?? 'host',
          model_prompt: c.input.model_prompt ?? '',
          reference: c.input.program_excerpt?.reference ?? '',
          excerpt: c.input.program_excerpt?.text ?? '',
          approvedExcerpt: false,
          covers: c.covers_promises ?? [],
          values: JSON.stringify(c.input.values, null, 2),
          assertions: JSON.stringify(c.expected.assertions, null, 2),
          outcome: c.expected.outcome,
          rejection_code: c.expected.rejection_code ?? 'authorization_denied',
          repetitions: c.repetitions,
          minimum_passes: c.minimum_passes,
        })),
      )
      setCommand(null)
      setReviewed(null)
      onRun(null)
    } catch (e) {
      setError(problem(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-3 rounded border p-4">
      <h2 className="font-medium">{t('title')}</h2>
      <p className="text-muted-foreground text-sm">{t('hint')}</p>
      <p className="text-muted-foreground text-sm">{t('callerCoverage')}</p>
      {orchestration ? <p>{t('orchestrationHint')}</p> : null}
      {licensedInstruction ? <p>{t('instructionTrial')}</p> : null}
      {!supported ? <p>{t(instruction ? 'instructionValidation' : 'unsupported')}</p> : null}
      {supported && !command ? (
        <fieldset disabled={disabled || busy} className="space-y-3">
          <p>{t('suiteVersion', { version: suite.version })}</p>
          {cases.map((c, i) => (
            <fieldset key={i} className="space-y-2 rounded border p-3">
              <legend>{t('caseNumber', { number: i + 1 })}</legend>
              <label className="block">
                {t('caseId')}
                <input
                  className={input}
                  value={c.case_id}
                  onChange={(e) => update(i, { case_id: e.target.value })}
                />
              </label>
              <label className="block">
                {t('caller')}
                <select
                  className={input}
                  value={c.caller}
                  onChange={(e) =>
                    update(i, {
                      caller: e.target.value as CaseEditor['caller'],
                      originals: [],
                      ...(e.target.value === 'model' ? { rejection_code: 'approval_denied' } : {}),
                    })
                  }
                >
                  {draft?.allowed_callers.map((caller) => (
                    <option key={caller} value={caller}>
                      {t(`callers.${caller}`)}
                    </option>
                  ))}
                </select>
              </label>
              {extraction && (
                <fieldset className="min-w-0 space-y-3 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
                  <legend>{t('extraction')}</legend>
                  <p>{t('excerptHint')}</p>
                  {Object.entries(extraction.anchors).map(([name, anchor]) => (
                    <p key={name}>{t('fromLabel', { name, anchor })}</p>
                  ))}
                  <label className="block">
                    {t('reference')}
                    <input
                      className={input}
                      value={c.reference}
                      maxLength={160}
                      onChange={(e) =>
                        update(i, { reference: e.target.value, approvedExcerpt: false })
                      }
                    />
                  </label>
                  <label className="block">
                    {t('excerpt')}
                    <textarea
                      className={input}
                      rows={5}
                      maxLength={16000}
                      value={c.excerpt}
                      onChange={(e) =>
                        update(i, { excerpt: e.target.value, approvedExcerpt: false })
                      }
                    />
                  </label>
                  <label className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={c.approvedExcerpt}
                      onChange={(e) => update(i, { approvedExcerpt: e.target.checked })}
                    />
                    {t('allowExcerpt')}
                  </label>
                </fieldset>
              )}
              {c.caller === 'model' ? (
                <label className="block">
                  {t('modelPrompt')}
                  <textarea
                    className={input}
                    rows={4}
                    maxLength={4000}
                    value={c.model_prompt}
                    onChange={(e) => update(i, { model_prompt: e.target.value })}
                  />
                  <span className="text-muted-foreground text-sm">{t('modelPromptHint')}</span>
                </label>
              ) : null}
              {draft && (
                <TrialExample
                  definition={draft.definition}
                  values={c.values}
                  assertions={c.assertions}
                  success={c.outcome === 'succeeded'}
                  onChange={(delta) => update(i, delta)}
                />
              )}
              <details>
                <summary>{t('values')}</summary>
                <label className="block">
                  {t('values')}
                  <textarea
                    className={input}
                    rows={4}
                    value={c.values}
                    onChange={(e) => update(i, { values: e.target.value })}
                  />
                </label>
              </details>
              <label className="block">
                {t('outcome')}
                <select
                  className={input}
                  value={c.outcome}
                  onChange={(e) => update(i, { outcome: e.target.value as CaseEditor['outcome'] })}
                >
                  <option value="succeeded">{t('succeeded')}</option>
                  {!instruction && <option value="rejected">{t('rejected')}</option>}
                </select>
              </label>
              {draft && c.outcome === 'succeeded' && (
                <fieldset>
                  <legend>{t('coversPromises')}</legend>
                  {Object.entries(draft.definition.capability_declaration.promises).map(
                    ([id, label]) => (
                      <label key={id} className="block">
                        <input
                          type="checkbox"
                          checked={c.covers.includes(id)}
                          onChange={(e) =>
                            update(i, {
                              covers: e.target.checked
                                ? [...c.covers, id]
                                : c.covers.filter((key) => key !== id),
                            })
                          }
                        />{' '}
                        {label}
                      </label>
                    ),
                  )}
                </fieldset>
              )}
              {c.outcome === 'succeeded' ? (
                <details>
                  <summary>{t('assertions')}</summary>{' '}
                  <label className="block">
                    {t('assertions')}
                    <textarea
                      className={input}
                      rows={4}
                      value={c.assertions}
                      onChange={(e) => update(i, { assertions: e.target.value })}
                    />
                    <span className="text-muted-foreground text-sm">{t('assertionHint')}</span>
                  </label>
                </details>
              ) : (
                <label className="block">
                  {t('rejection')}
                  <select
                    className={input}
                    value={extraction ? 'approval_denied' : c.rejection_code}
                    onChange={(e) =>
                      update(i, { rejection_code: e.target.value as CaseEditor['rejection_code'] })
                    }
                  >
                    {(['authorization_denied', 'approval_denied', 'input_invalid'] as const)
                      .filter(
                        (code) =>
                          (!extraction && c.caller !== 'model') || code === 'approval_denied',
                      )
                      .map((code) => (
                        <option key={code} value={code}>
                          {t(code)}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label className="block">
                {t('repetitions')}
                <input
                  className={input}
                  type="number"
                  min={1}
                  max={10}
                  value={c.repetitions}
                  onChange={(e) =>
                    update(i, {
                      repetitions: Number(e.target.value),
                      originals: c.originals?.slice(0, Math.max(0, Number(e.target.value))),
                    })
                  }
                />
              </label>
              <label className="block">
                {t('minimumPasses')}
                <input
                  className={input}
                  type="number"
                  min={1}
                  max={c.repetitions}
                  value={c.minimum_passes}
                  onChange={(e) => update(i, { minimum_passes: Number(e.target.value) })}
                />
              </label>
              {draft?.source?.kind === 'registered_script' && c.caller === 'host' && (
                <div className="min-w-0 space-y-2 [overflow-wrap:anywhere]">
                  <p>{t('originalsScope')}</p>
                  <EditorMessages>
                    {Array.from({ length: Math.min(c.repetitions, 10) }, (_, n) => (
                      <section key={n} className="min-w-0 space-y-1">
                        <p className="font-medium">
                          {t('approvalCase', { id: c.case_id, number: n + 1 })}
                        </p>
                        <OriginalPicker
                          owner={JSON.stringify([actorId, methodId, revision])}
                          load={(after) => listTrialOriginals(methodId, revision, after)}
                          selected={c.originals?.[n] ?? []}
                          unavailable={cases.flatMap((row, index) =>
                            (row.originals ?? []).flatMap((files, j) =>
                              index === i && j === n ? [] : files.map((f) => f.call_id),
                            ),
                          )}
                          choose={(selected) =>
                            update(i, {
                              originals: Array.from({ length: c.repetitions }, (_, j) =>
                                j === n ? selected : (c.originals?.[j] ?? []),
                              ),
                            })
                          }
                        />
                      </section>
                    ))}
                  </EditorMessages>
                </div>
              )}
              <Button
                variant="outline"
                disabled={cases.length === 1}
                onClick={() => setCases(cases.filter((_, n) => n !== i))}
              >
                {t('remove')}
              </Button>
            </fieldset>
          ))}
          <Button
            variant="outline"
            disabled={cases.length >= 50}
            onClick={() => {
              let number = 1
              while (cases.some((item) => item.case_id === `case_${number}`)) number++
              setCases([...cases, blank(number, draft?.allowed_callers[0])])
            }}
          >
            {t('add')}
          </Button>
          {cases.some((c) => c.caller === 'model') ? (
            <p className="rounded border p-3 text-sm">{t('modelProbe')}</p>
          ) : null}
          <label className="block">
            {t('computer')}
            <select
              className={input}
              value={environment}
              onChange={(e) => {
                setEnvironment(e.target.value)
                setRoot('')
              }}
            >
              <option value="">{t('chooseComputer')}</option>
              {computers.data?.computers.map((c) => (
                <option key={c.environment_id} value={c.environment_id}>
                  {c.name}
                  {c.online ? '' : ` · ${t('offline')}`}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            {t('workspace')}
            <select className={input} value={root} onChange={(e) => setRoot(e.target.value)}>
              <option value="">{t('chooseWorkspace')}</option>
              {selected?.roots.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          {computers.isError ? <p role="alert">{t('computersFailed')}</p> : null}
          <label className="block">
            {t('budget')}
            <input
              inputMode="decimal"
              className={input}
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
            />
          </label>
          <p className="text-sm">{budgetNote}</p>
          {budget && !validBudget && <p role="alert">{t('invalidBudget')}</p>}
          <label className="block">
            {t('timeout')}
            <input
              className={input}
              type="number"
              min={60}
              max={86400}
              value={timeout}
              onChange={(e) => setTimeoutSeconds(Number(e.target.value))}
            />
          </label>
          <label className="block">
            {t('maxWait')}
            <input
              className={input}
              type="number"
              min={60}
              max={604800}
              value={wait}
              onChange={(e) => setWait(Number(e.target.value))}
            />
          </label>
          {review ? (
            <TrialModelSettings
              review={review.preview}
              choices={review.choices}
              change={(next) => void reprice(review.command, next)}
            />
          ) : null}
          <Button
            className="min-h-11"
            disabled={!validRoot || !validBudget || !!review?.preview.issues.length}
            onClick={() => void start()}
          >
            {t(needsReview && !review ? 'reviewTrial' : 'start')}
          </Button>
        </fieldset>
      ) : null}
      {command ? (
        <div className="space-y-3">
          <p>
            {t('runReference')}: {command.run_id}
          </p>
          {result?.models ? <TrialModelReceipt models={result.models} /> : null}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={busy || run.isFetching}
              onClick={() => void run.refetch()}
            >
              {t('refresh')}
            </Button>
            {active && result ? (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() =>
                  void perform(() => cancelFormalExecution(methodId, command, csrfToken, result))
                }
              >
                {t('cancel')}
              </Button>
            ) : null}
            {!busy && !result ? <p role="status">{t('verifyOnly')}</p> : null}
            {missing ? (
              <Button
                disabled={busy}
                onClick={() => {
                  setCommand(null)
                  setError(null)
                  onRun(null)
                }}
              >
                {t('backToSuite')}
              </Button>
            ) : null}
            {terminal(result) ? (
              <Button
                variant="outline"
                disabled={busy || disabled}
                onClick={() => void nextSuite()}
              >
                {t('nextVersion')}
              </Button>
            ) : null}
          </div>
          {result ? (
            <>
              <p role="status">
                {t(`status.${result.status}`)} · {t('spent', { value: result.spent })}
              </p>
              {result.program_charges &&
                result.program_charges.program !== null &&
                result.program_charges.model !== null && (
                  <p>
                    {t('charges', {
                      program: result.program_charges.program,
                      model: result.program_charges.model,
                    })}
                  </p>
                )}
              {result.program_charges?.pending && <p role="status">{t('chargesPending')}</p>}
              <p>{t('suiteVersion', { version: result.suite.version })}</p>
              {result.cases.map((c) => (
                <div key={`${c.case_id}:${c.repetition}`} className="rounded border p-2 text-sm">
                  <p>
                    {c.case_id} · {c.repetition} · {t(`status.${c.status}`)} ·{' '}
                    {t(`outcomes.${c.outcome}`)} · {t(`callers.${c.caller ?? 'host'}`)}
                  </p>
                  <p>{c.detail}</p>
                  {(c.partial || c.verified_steps) && (
                    <PartialTrialResult
                      key={(c.partial ?? c.verified_steps)?.scope_digest}
                      result={result}
                      trialCase={c}
                      csrfToken={csrfToken}
                      onReceived={() => void run.refetch()}
                    />
                  )}
                  {c.program_files && (
                    <div className="[overflow-wrap:anywhere]">
                      <EditorMessages>
                        <OriginalList items={c.program_files} />
                      </EditorMessages>
                    </div>
                  )}
                  {c.program_trace && (
                    <div className="space-y-1 [overflow-wrap:anywhere]">
                      <strong>
                        {t(c.program_trace.executor === 'codex' ? 'extraction' : 'directProgram')}
                      </strong>
                      {c.program_trace.locked.length > 0 && (
                        <p>{t('locked', { names: c.program_trace.locked.join(', ') })}</p>
                      )}
                      {Object.entries(c.program_trace.lines).map(([name, line]) => (
                        <p key={name}>{t('citation', { name, line })}</p>
                      ))}
                      <details>
                        <summary className="min-h-11">{t('programProof')}</summary>
                        <p>
                          {t('argumentsDigest')} · {c.program_trace.arguments_digest}
                        </p>
                        {c.program_trace.excerpt_digest && (
                          <p>
                            {t('excerptDigest')} · {c.program_trace.excerpt_digest}
                          </p>
                        )}
                        <p>
                          {t('toolCall')} · {c.call_id}
                        </p>
                      </details>
                    </div>
                  )}
                  {c.caller === 'model' || c.program_trace?.executor === 'codex' ? (
                    c.model_trace ? (
                      <details>
                        <summary>{t('modelTrace')}</summary>
                        <dl className="break-all">
                          <dt>{t('thread')}</dt>
                          <dd>{c.model_trace.thread_id}</dd>
                          <dt>{t('turn')}</dt>
                          <dd>{c.model_trace.turn_id}</dd>
                          <dt>{t('toolCall')}</dt>
                          <dd>{c.model_trace.tool_call_id}</dd>
                          <dt>{t('methodCall')}</dt>
                          <dd>{c.model_trace.method_call_id}</dd>
                        </dl>
                      </details>
                    ) : (
                      <p>{t('tracePending')}</p>
                    )
                  ) : null}
                  {c.assertions.map((a) => (
                    <p key={a.index}>
                      {a.index + 1}: {t(a.passed ? 'assertionPassed' : 'assertionFailed')} ·{' '}
                      {a.detail}
                    </p>
                  ))}
                </div>
              ))}
              {result.actions.map((action) => (
                <section
                  key={action.interaction_id}
                  className="min-w-0 space-y-3 rounded border p-3 [overflow-wrap:anywhere]"
                >
                  <p className="text-sm font-medium">{t('businessApproval')}</p>
                  <h3 className="font-semibold">{action.title}</h3>
                  <p>{action.question}</p>
                  <p className="text-sm">
                    {t('approvalCase', { id: action.case_id, number: action.repetition })}
                    {' · '}
                    {t('approvalExpires', { time: new Date(action.expires_at).toLocaleString() })}
                  </p>
                  <p>{t('onceOnly')}</p>
                  <ApprovalSubject subject={action.subject} />
                  <div className="flex flex-wrap gap-2">
                    {action.decisions.map((decision) => (
                      <Button
                        key={decision}
                        className="h-auto min-h-11 max-w-full whitespace-normal"
                        variant={decision === 'accept' ? 'default' : 'outline'}
                        disabled={busy || Date.parse(action.expires_at) <= Date.now()}
                        onClick={() =>
                          void perform(() =>
                            decideFormalExecution(
                              methodId,
                              command,
                              action,
                              decision,
                              csrfToken,
                              result,
                            ),
                          )
                        }
                      >
                        {t(decision)}
                      </Button>
                    ))}
                  </div>
                </section>
              ))}
            </>
          ) : (
            <p>{t('loading')}</p>
          )}
        </div>
      ) : null}
      {error || run.isError ? (
        <p role="alert">
          {error === 'receipt_approval'
            ? t('receiptApproval')
            : error === 'duplicate_value'
              ? t('duplicateValue')
              : error === 'trial_models_changed'
                ? t('changed')
                : error === 'caller_coverage'
                  ? t('callerCoverage')
                  : error === 'method_template_examples'
                    ? t('templateExample')
                    : error === 'promise_coverage'
                      ? t('missingPromiseCase')
                      : error === 'unsafe_integer'
                        ? t('unsafeInteger')
                        : error === 'suite_invalid'
                          ? t('invalid')
                          : t('failed', { code: error ?? problem(run.error) })}
        </p>
      ) : null}
    </section>
  )
}
