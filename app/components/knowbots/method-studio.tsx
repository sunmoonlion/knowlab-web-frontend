'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { z } from 'zod'

import { CrossAppLink } from '@/components/common/cross-app-link'
import { Button } from '@/components/ui/button'
import {
  formalChecksSchema,
  receiptCoversCallers,
  type FormalSource,
  type FormalValidation,
  type FormalVersion,
} from '@/contracts/formal-methods'
import { Link, useRouter } from '@/i18n/navigation'
import { ApiClientError } from '@/lib/common/api-client'
import {
  toolResources,
  formalValidation,
  freezeFormalMethod,
  submitSelfListing,
  validateFormalMethod,
  type ValidationCommand,
} from '@/lib/knowbots/formal-methods'
import {
  bindGapResolution,
  createMethodDraft,
  createMethodVariantDraft,
  deleteMethodDraft,
  ensureMethodDraftRuntimeAnchor,
  fetchMethodDraft,
  fetchSlotVocabulary,
  injectSharedSupply,
  listMethodDrafts,
  listMethodVariants,
  patchMethodDraft,
  rebindMethodVariants,
  spawnGapChild,
  type ArchetypeId,
  type FormalMethodVariantBinding,
  type MethodDraftDetail,
  type MethodDraftSummary,
  type RebindVariantsResult,
} from '@/lib/knowbots/method-drafts'
import { FormalMethodExecution } from './formal-method-execution'
import { TrialPermissions } from './trial-permissions'
import { SelectionPanel } from './selection-panel'
import { DraftMethodDirectory } from './method-directory'
import { useWhen } from './shared'

const ARCHETYPES: readonly ArchetypeId[] = ['S1', 'S2', 'S3', 'S4']
const V0_KINDS = [
  'schema_and_range',
  'numeric_identity',
  'sourced_citation',
  'collection_coverage',
  'prohibited_terms',
] as const
const inputCls = 'mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm'

function errorCode(exc: unknown) {
  return exc instanceof ApiClientError ? exc.problem.code : 'request_failed'
}

export type StudioInitialParams = {
  title?: string
  purpose?: string
  archetype?: string
  method_kind?: string
}

export function MethodStudioHome({
  csrfToken,
  initial = {},
}: {
  csrfToken: string
  initial?: StudioInitialParams
}) {
  const t = useTranslations('studio')
  const when = useWhen()
  const router = useRouter()
  const client = useQueryClient()
  const [archetype, setArchetype] = useState<ArchetypeId>(
    ARCHETYPES.includes(initial.archetype as ArchetypeId)
      ? (initial.archetype as ArchetypeId)
      : 'S1',
  )
  const [methodKind, setMethodKind] = useState<'tool' | 'expert'>(
    initial.method_kind === 'tool' ? 'tool' : 'expert',
  )
  const [title, setTitle] = useState(initial.title ?? '')
  const [purpose, setPurpose] = useState(initial.purpose ?? '')

  const drafts = useQuery({
    queryKey: ['method-drafts'],
    queryFn: listMethodDrafts,
    retry: false,
  })

  const remove = useMutation({
    mutationFn: (draft: MethodDraftSummary) =>
      deleteMethodDraft(draft.method_id, draft.revision, csrfToken),
    onSuccess: async (_, draft) => {
      await client.cancelQueries({ queryKey: ['method-drafts'] })
      client.setQueryData<MethodDraftSummary[]>(['method-drafts'], (items) =>
        items?.filter((item) => item.method_id !== draft.method_id),
      )
      client.removeQueries({ queryKey: ['method-draft', draft.method_id] })
      await client.invalidateQueries({ queryKey: ['method-drafts'] })
    },
    onError: () => client.invalidateQueries({ queryKey: ['method-drafts'] }),
  })

  const create = useMutation({
    mutationFn: () =>
      createMethodDraft(
        {
          archetype,
          method_kind: methodKind,
          title: title.trim(),
          ...(purpose.trim() ? { purpose: purpose.trim() } : {}),
        },
        csrfToken,
      ),
    onSuccess: async (created) => {
      await client.invalidateQueries({ queryKey: ['method-drafts'] })
      router.push(`/studio/${created.method_id}`)
    },
  })

  return (
    <div className="space-y-8">
      <section className="space-y-4 rounded-xl border p-5" aria-label={t('createTitle')}>
        <div>
          <h2 className="text-lg font-semibold">{t('createTitle')}</h2>
          <p className="text-muted-foreground mt-1 text-sm">{t('createLead')}</p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {ARCHETYPES.map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={archetype === id}
              onClick={() => {
                setArchetype(id)
                if (id === 'S2' || id === 'S3') setMethodKind('expert')
              }}
              className={`rounded-lg border p-3 text-left text-sm transition-colors ${
                archetype === id
                  ? 'border-primary bg-primary/5 ring-primary ring-1'
                  : 'hover:bg-muted/50'
              }`}
            >
              <strong className="block">{t(`archetypes.${id}.title`)}</strong>
              <span className="text-muted-foreground mt-1 block text-xs">
                {t(`archetypes.${id}.desc`)}
              </span>
            </button>
          ))}
        </div>

        <form
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (title.trim()) create.mutate()
          }}
        >
          <label className="text-sm">
            {t('methodTitle')}
            <input
              required
              maxLength={200}
              className={inputCls}
              value={title}
              placeholder={t('titlePlaceholder')}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <label className="text-sm">
            {t('methodKind')}
            <select
              className={inputCls}
              value={methodKind}
              onChange={(e) => setMethodKind(e.target.value as 'tool' | 'expert')}
            >
              <option value="expert">{t('kind.expert')}</option>
              <option value="tool">{t('kind.tool')}</option>
            </select>
          </label>
          <label className="text-sm sm:col-span-2">
            {t('purposeOptional')}
            <textarea
              rows={2}
              maxLength={4000}
              className={inputCls}
              value={purpose}
              placeholder={t('purposePlaceholder')}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </label>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={!title.trim() || create.isPending}>
              {t('createAction')}
            </Button>
          </div>
          {create.isError ? (
            <p role="alert" className="text-destructive text-sm sm:col-span-2">
              {t('saveError', { code: errorCode(create.error) })}
            </p>
          ) : null}
        </form>
      </section>

      <section className="space-y-3" aria-label={t('draftsTitle')}>
        <h2 className="text-lg font-semibold">{t('draftsTitle')}</h2>
        {remove.isError && (
          <p role="alert" className="text-destructive text-sm">
            {t(
              errorCode(remove.error) === 'workdraft_revision' ? 'deleteChanged' : 'deleteFailed',
              {
                name: remove.variables.title,
              },
            )}
          </p>
        )}
        {drafts.isPending ? (
          <p className="text-muted-foreground text-sm">{t('loading')}</p>
        ) : drafts.isError ? (
          <p role="alert" className="text-destructive text-sm">
            {t('loadError')}
          </p>
        ) : drafts.data.length === 0 ? (
          <p className="text-muted-foreground rounded-xl border border-dashed p-6 text-center text-sm">
            {t('emptyDrafts')}
          </p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2">
            {drafts.data.map((d) => (
              <li key={d.method_id} className="space-y-2 rounded-xl border p-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Link href={`/studio/${d.method_id}`} className="font-semibold hover:underline">
                    {d.title}
                  </Link>
                  <span className="bg-muted rounded px-2 py-0.5 text-xs">
                    {d.archetype} · {t(`kind.${d.method_kind}`)} · rev {d.revision}
                  </span>
                </div>
                <p className="text-muted-foreground line-clamp-2 text-xs">{d.purpose}</p>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">
                    {t('draftNumber', { id: d.method_id.slice(0, 8) })}
                    {d.updated_at && <> · {when(d.updated_at)}</>}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={remove.isPending}
                    onClick={() => {
                      const prompt = t('confirmDelete', {
                        name: d.title,
                        id: d.method_id.slice(0, 8),
                      })
                      if (window.confirm(prompt)) remove.mutate(d)
                    }}
                  >
                    {t('deleteDraft')}
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span
                    className={
                      d.ready_to_freeze
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-amber-700 dark:text-amber-300'
                    }
                  >
                    {t(d.ready_to_freeze ? 'readyBadge' : 'editingBadge')}
                  </span>
                  {d.parent_gap ? (
                    <span className="text-muted-foreground">
                      · {t('childOfStep', { step: d.parent_gap.step_id })}
                    </span>
                  ) : null}
                </div>
                {d.variant_drafts && d.variant_drafts.length > 0 ? (
                  <div className="bg-muted/30 space-y-1 rounded-lg border p-2.5 text-xs">
                    <strong className="block">
                      {t('attachedVariantsTitle', { count: d.variant_drafts.length })}
                    </strong>
                    <ul className="space-y-1">
                      {d.variant_drafts.map((vd) => (
                        <li key={vd.method_id} className="flex items-center justify-between gap-2">
                          <Link href={`/studio/${vd.method_id}`} className="underline">
                            {vd.variant?.label ?? vd.title}
                          </Link>
                          <span className="text-muted-foreground">
                            {vd.variant ? t(`variantKind.${vd.variant.variant_kind}`) : ''} · rev{' '}
                            {vd.revision}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

export type StudioResume = {
  method?: string
  run?: string
  revision?: string
  version?: string
  execution?: string
}

export function MethodStudioEditor({
  resume = {},
  methodId,
  csrfToken,
}: {
  methodId: string
  resume?: StudioResume
  csrfToken: string
}) {
  const t = useTranslations('studio')
  const client = useQueryClient()
  const router = useRouter()
  const [stepTab, setStepTab] = useState<'contract' | 'procedure' | 'trial' | 'freeze'>(
    resume.run ? 'trial' : 'contract',
  )
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const vocab = useQuery({
    queryKey: ['slot-vocabulary'],
    queryFn: fetchSlotVocabulary,
    retry: false,
  })
  const [formGeneration, resetForm] = useState(0)
  const loaded = useQuery({
    queryKey: ['method-draft', methodId],
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: () => fetchMethodDraft(methodId),
    retry: false,
  })

  if (loaded.isPending) return <p>{t('loading')}</p>
  if (loaded.isError || !loaded.data)
    return (
      <p role="alert" className="text-destructive">
        {t('loadError')}
      </p>
    )

  return (
    <StudioForm
      key={`${loaded.data.method_id}:${formGeneration}`}
      detail={loaded.data}
      resume={resume}
      domains={vocab.data?.domains ?? [{ domain_id: 'core.record.object', label: '结构化记录' }]}
      csrfToken={csrfToken}
      stepTab={stepTab}
      setStepTab={setStepTab}
      notice={notice}
      setNotice={setNotice}
      error={error}
      setError={setError}
      onUpdated={(saved, keepEdits) => {
        client.setQueryData(['method-draft', methodId], saved)
        if (!keepEdits) resetForm((n) => n + 1)
      }}
      onNavigate={(href) => router.push(href)}
    />
  )
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type RawObj = Record<string, any>

function ValidationChecksField({
  rule,
  onEdit,
}: {
  rule: RawObj
  onEdit: (checks: RawObj[] | null) => void
}) {
  const t = useTranslations('studio')
  const [text, setText] = useState(() => JSON.stringify(rule.v0_checks ?? [], null, 2))
  const [kind, setKind] = useState<string>(rule.v0_checks?.[0]?.kind ?? '')
  const [invalid, setInvalid] = useState(false)
  const update = (raw: string) => {
    setText(raw)
    try {
      const checks = formalChecksSchema.parse(JSON.parse(raw))
      setKind(checks[0]?.kind ?? '')
      setInvalid(false)
      onEdit(checks)
    } catch {
      setInvalid(true)
      onEdit(null)
    }
  }
  const select = (selected: string) => {
    const pointer = '/' + (rule.outputs?.[0] ?? rule.promise_id)
    const operands =
      selected === 'numeric_identity'
        ? { lhs_pointer: pointer, rhs_pointer: null }
        : selected === 'collection_coverage'
          ? { items_pointer: pointer, key_field: '', expected_keys_input_slot: '' }
          : { pointer }
    setKind(selected)
    update(
      JSON.stringify(
        [
          ...(selected ? [{ kind: selected, ...operands }] : []),
          ...(rule.v0_checks ?? []).slice(1),
        ],
        null,
        2,
      ),
    )
  }
  return (
    <div className="space-y-2 text-xs">
      <label className="block">
        {t('v0Operator')}
        <select className={inputCls} value={kind} onChange={(e) => select(e.target.value)}>
          <option value="">{t('v0None')}</option>
          {V0_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`v0.${k}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        {t('v0Operands')}
        <textarea
          className={`${inputCls} font-mono`}
          rows={3}
          value={text}
          aria-invalid={invalid}
          onChange={(e) => update(e.target.value)}
        />
      </label>
      {invalid && <p role="alert">{t('invalidChecks')}</p>}
    </div>
  )
}

function StudioForm({
  resume,
  detail,
  domains,
  csrfToken,
  stepTab,
  setStepTab,
  notice,
  setNotice,
  error,
  setError,
  onUpdated,
  onNavigate,
}: {
  detail: MethodDraftDetail
  resume: StudioResume
  domains: { domain_id: string; label: string }[]
  csrfToken: string
  stepTab: 'contract' | 'procedure' | 'trial' | 'freeze'
  setStepTab: (v: 'contract' | 'procedure' | 'trial' | 'freeze') => void
  notice: string | null
  setNotice: (v: string | null) => void
  error: string | null
  setError: (v: string | null) => void
  onUpdated: (v: MethodDraftDetail, keepEdits?: boolean) => void
  onNavigate: (href: string) => void
}) {
  const t = useTranslations('studio')
  const client = useQueryClient()
  const raw = detail.draft_contract as RawObj
  const variantMeta = (detail.variant ?? raw.variant ?? null) as FormalMethodVariantBinding | null
  const [title, setTitle] = useState<string>(String(raw.title ?? ''))
  const [purpose, setPurpose] = useState<string>(String(raw.purpose ?? ''))
  const [appliesText, setAppliesText] = useState<string>(
    Array.isArray(raw.applies_when) ? raw.applies_when.join('\n') : '',
  )
  const [excludesText, setExcludesText] = useState<string>(
    Array.isArray(raw.excludes) ? raw.excludes.join('\n') : '',
  )
  const [deliverables, setDeliverables] = useState<RawObj[]>(() =>
    Array.isArray(raw.expected_deliverables) ? structuredClone(raw.expected_deliverables) : [],
  )
  const [rules, setRules] = useState<RawObj[]>(() =>
    Array.isArray(raw.validation_rules) ? structuredClone(raw.validation_rules) : [],
  )
  const [procedure, setProcedure] = useState<RawObj | null>(() =>
    raw.procedure ? structuredClone(raw.procedure) : null,
  )
  const [selectedSource, setSelectedSource] = useState<FormalSource | null>(detail.source ?? null)
  const [callers, setCallers] = useState<('host' | 'model')[]>(detail.allowed_callers ?? ['host'])
  const [graphJson, setGraphJson] = useState<string | null>(null)
  const [graphError, setGraphError] = useState(false)
  const [invalidChecks, setInvalidChecks] = useState<number[]>([])
  const [gapStepId, setGapStepId] = useState('')
  const [gapTitle, setGapTitle] = useState('')
  const [gapKind, setGapKind] = useState<'tool' | 'expert'>('tool')

  const [anchorRequestId, setAnchorRequestId] = useState<string | null>(detail.request_id)
  const savedRun =
    resume.method === detail.method_id &&
    detail.request_id &&
    Number(resume.revision) === detail.revision &&
    z.uuid().safeParse(resume.run).success
      ? { request_id: detail.request_id, revision: detail.revision, run_id: resume.run! }
      : null
  const [runCmd, setRunCmd] = useState<ValidationCommand | null>(savedRun)
  const [isTrialRun, setIsTrialRun] = useState(!!savedRun && resume.execution === '1')
  function rememberRun(cmd: ValidationCommand | null, trial: boolean) {
    const url = new URL(window.location.href)
    if (!cmd) {
      for (const key of ['run', 'revision', 'execution']) url.searchParams.delete(key)
      window.history.replaceState(null, '', url.pathname + url.search)
      setIsTrialRun(false)
      setRunCmd(null)
      setValidation(null)
      return
    }
    url.searchParams.set('method', detail.method_id)
    url.searchParams.set('run', cmd.run_id)
    url.searchParams.set('revision', String(cmd.revision))
    url.searchParams.set('version', String(versionNo))
    if (trial) url.searchParams.set('execution', '1')
    else url.searchParams.delete('execution')
    window.history.replaceState(null, '', url.pathname + url.search)
    setIsTrialRun(trial)
    setRunCmd(cmd)
  }
  const [validation, setValidation] = useState<FormalValidation | null>(null)
  const [executionActive, setExecutionActive] = useState(false)
  const [versionNo, setVersionNo] = useState(
    Number.isSafeInteger(Number(resume.version)) && Number(resume.version) > 0
      ? Number(resume.version)
      : 1,
  )
  const [visibility, setVisibility] = useState<'private' | 'public'>('private')
  const [frozenVersion, setFrozenVersion] = useState<FormalVersion | null>(null)
  const [selfListingState, setSelfListingState] = useState<string | null>(null)
  const [boundParent, setBoundParent] = useState(false)
  const [selectedSupplyStepIds, setSelectedSupplyStepIds] = useState<string[]>([])
  const [sharedSupplyVariantKey, setSharedSupplyVariantKey] = useState('')
  const [sharedSupplyPrefix, setSharedSupplyPrefix] = useState('shared_supply')
  const [sharedSupplyRecipeJson, setSharedSupplyRecipeJson] = useState('')
  const [sharedSupplyJsonError, setSharedSupplyJsonError] = useState(false)
  const [supplyUnauthorized, setSupplyUnauthorized] = useState(false)
  const [variantParentVersion, setVariantParentVersion] = useState<number | null>(null)
  const [newVariantKind, setNewVariantKind] = useState<'direct' | 'supply'>('direct')
  const [newVariantLabel, setNewVariantLabel] = useState('')
  const [newVariantApplies, setNewVariantApplies] = useState('')
  const [newVariantRecipeJson, setNewVariantRecipeJson] = useState('')
  const [newVariantJsonError, setNewVariantJsonError] = useState(false)
  const [rebindResult, setRebindResult] = useState<RebindVariantsResult | null>(null)

  const variantsQuery = useQuery({
    queryKey: ['method-variants', detail.method_id],
    queryFn: () => listMethodVariants(detail.method_id),
    enabled: stepTab === 'freeze' && raw.method_kind === 'tool' && !variantMeta,
    retry: false,
  })

  const stepCandidateIds = Array.from(
    new Set<string>(
      (procedure?.steps ?? [])
        .flatMap((s: RawObj) => (s.candidates ?? []).map((c: RawObj) => String(c.method_id ?? '')))
        .filter(Boolean),
    ),
  )

  const stepSupplyVariantsQuery = useQuery({
    queryKey: ['step-supply-variants', detail.method_id, ...stepCandidateIds],
    queryFn: async () => {
      const lists = await Promise.all(
        stepCandidateIds.map((id) => listMethodVariants(id).catch(() => null)),
      )
      return lists.flatMap((res) =>
        (res?.frozen_variants ?? []).filter(
          (fv) =>
            (fv.provenance as RawObj)?.variant?.variant_kind === 'supply' &&
            (fv.provenance as RawObj)?.variant?.supply_recipe,
        ),
      )
    },
    enabled:
      stepTab === 'procedure' &&
      raw.method_kind === 'expert' &&
      !variantMeta &&
      stepCandidateIds.length > 0,
    retry: false,
  })

  const sourcesQuery = useQuery({
    queryKey: ['studio-sources', detail.method_id, detail.revision],
    queryFn: () => toolResources(detail.method_id, detail.revision),
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    enabled: stepTab === 'procedure' && raw.method_kind === 'tool',
    retry: false,
  })

  const sourceList = sourcesQuery.isError ? undefined : sourcesQuery.data
  const lookup = selectedSource?.browser ?? selectedSource?.local
  const lookupTitle =
    lookup?.location === 'local_browser'
      ? t('localPage')
      : lookup?.location === 'local_desktop'
        ? t('localApp')
        : t('browserLookup')
  const selectedAvailable = sourceList?.items.some(
    (s) => s.license_basis !== 'pending' && JSON.stringify(s) === JSON.stringify(selectedSource),
  )
  const saveContract = useMutation({
    mutationFn: (change: 'contract' | { procedure: RawObj }) => {
      const paths = detail.projection.unconfirmed_paths
      const edit =
        change === 'contract'
          ? {
              revision: detail.revision,
              elements: {
                title: title.trim(),
                purpose: purpose.trim(),
                applies_when: appliesText
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean),
                excludes: excludesText
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean),
                expected_deliverables: deliverables,
                validation_rules: rules,
              },
              confirm_paths: paths.filter((path) => path !== 'element:procedure'),
              allowed_callers: callers,
            }
          : {
              revision: detail.revision,
              elements: change,
              confirm_paths: paths.filter((path) => path === 'element:procedure'),
              ...(selectedSource?.asset_id && selectedSource.asset_revision
                ? {
                    installation: [selectedSource.asset_id, selectedSource.asset_revision] as [
                      string,
                      number,
                    ],
                  }
                : {}),
            }
      return patchMethodDraft(detail.method_id, edit, csrfToken)
    },
    onSuccess: (saved, change) => {
      setError(null)
      setNotice(
        t(change === 'contract' ? 'savedNotice' : 'procedureSaved', { revision: saved.revision }),
      )
      if (change !== 'contract') setGraphJson(null)
      onUpdated(saved, true)
    },
    onError: (exc) => setError(errorCode(exc)),
  })

  const spawnChild = useMutation({
    mutationFn: () =>
      spawnGapChild(
        detail.method_id,
        {
          revision: detail.revision,
          step_id: gapStepId,
          title: gapTitle.trim(),
          purpose: gapTitle.trim(),
          kind: gapKind,
        },
        csrfToken,
      ),
    onSuccess: (child) => {
      onNavigate(`/studio/${child.method_id}`)
    },
    onError: (exc) => setError(errorCode(exc)),
  })

  const ensureAnchor = useMutation({
    mutationFn: () => ensureMethodDraftRuntimeAnchor(detail.method_id, csrfToken),
    onSuccess: async (res) => {
      setAnchorRequestId(res.request_id)
      const refreshed = await fetchMethodDraft(detail.method_id)
      onUpdated(refreshed)
    },
    onError: (exc) => setError(errorCode(exc)),
  })

  const runValidate = useMutation({
    mutationFn: async () => {
      const reqId =
        anchorRequestId ??
        (await ensureMethodDraftRuntimeAnchor(detail.method_id, csrfToken)).request_id
      setAnchorRequestId(reqId)
      const cmd = (!isTrialRun && runCmd) || {
        request_id: reqId,
        revision: detail.revision,
        run_id: crypto.randomUUID(),
      }
      rememberRun(cmd, false)
      return validateFormalMethod(detail.method_id, cmd, csrfToken)
    },
    onSuccess: (res) => {
      setError(null)
      setValidation(res)
    },
    onError: (exc) => setError(errorCode(exc)),
  })

  const refreshValidate = useMutation({
    mutationFn: async () => {
      if (!runCmd) throw new Error('no_run')
      return formalValidation(detail.method_id, runCmd)
    },
    onSuccess: (res) => setValidation(res),
    onError: (exc) => setError(errorCode(exc)),
  })

  const doFreeze = useMutation({
    mutationFn: async () => {
      if (!runCmd) throw new Error('missing_validation')
      return freezeFormalMethod(detail.method_id, versionNo, { ...runCmd, visibility }, csrfToken)
    },
    onSuccess: (frozen) => {
      setError(null)
      setFrozenVersion(frozen)
      setNotice(t('frozenNotice', { version: frozen.version }))
    },
    onError: (exc) => setError(errorCode(exc)),
  })

  const bindBackToParent = useMutation({
    mutationFn: async () => {
      if (!detail.parent_gap || !frozenVersion) throw new Error('missing_parent_or_frozen')
      const parentInfo = await fetchMethodDraft(detail.parent_gap.parent_method_id)
      return bindGapResolution(
        detail.parent_gap.parent_method_id,
        {
          revision: parentInfo.revision,
          step_id: detail.parent_gap.step_id,
          child_reference: {
            method_id: frozenVersion.method_id,
            version: frozenVersion.version,
            digest: frozenVersion.digest,
          },
        },
        csrfToken,
      )
    },
    onSuccess: () => {
      setBoundParent(true)
      if (detail.parent_gap) onNavigate(`/studio/${detail.parent_gap.parent_method_id}`)
    },
    onError: (exc) => setError(errorCode(exc)),
  })

  const applySharedSupplyMut = useMutation({
    mutationFn: async () => {
      setSupplyUnauthorized(false)
      setSharedSupplyJsonError(false)
      const foundVariant = (stepSupplyVariantsQuery.data ?? []).find(
        (fv) => `${fv.method_id}@${fv.version}` === sharedSupplyVariantKey,
      )
      let parsedRecipe: Record<string, unknown> | undefined
      if (!foundVariant) {
        try {
          parsedRecipe = JSON.parse(sharedSupplyRecipeJson)
          if (!parsedRecipe || typeof parsedRecipe !== 'object' || Array.isArray(parsedRecipe))
            throw new Error('invalid_recipe')
        } catch {
          setSharedSupplyJsonError(true)
          throw new Error('invalid_recipe_json')
        }
      }
      return injectSharedSupply(
        detail.method_id,
        {
          revision: detail.revision,
          target_step_ids: selectedSupplyStepIds,
          ...(foundVariant
            ? {
                source_variant_ref: {
                  method_id: foundVariant.method_id,
                  version: foundVariant.version,
                  digest: foundVariant.digest,
                },
              }
            : { supply_recipe: parsedRecipe }),
          shared_prefix: sharedSupplyPrefix.trim() || 'shared_supply',
        },
        csrfToken,
      )
    },
    onSuccess: (saved) => {
      setError(null)
      setSupplyUnauthorized(false)
      setProcedure(
        saved.draft_contract.procedure ? structuredClone(saved.draft_contract.procedure) : null,
      )
      setGraphJson(null)
      setNotice(t('sharedSupplyApplied', { revision: saved.revision }))
      onUpdated(saved)
    },
    onError: (exc) => {
      if (exc instanceof Error && exc.message === 'invalid_recipe_json') return
      const code = errorCode(exc)
      if (code === 'supply_provider_unauthorized') setSupplyUnauthorized(true)
      setError(code)
    },
  })

  const createVariantMut = useMutation({
    mutationFn: async () => {
      setNewVariantJsonError(false)
      const targetVer = variantParentVersion ?? frozenVersion?.version ?? versionNo
      let recipe: Record<string, unknown> | undefined
      if (newVariantKind === 'supply') {
        try {
          recipe = JSON.parse(newVariantRecipeJson)
          if (!recipe || typeof recipe !== 'object' || Array.isArray(recipe))
            throw new Error('invalid_recipe')
        } catch {
          setNewVariantJsonError(true)
          throw new Error('invalid_variant_recipe_json')
        }
      }
      const appliesLines = newVariantApplies
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
      const defaultLabel =
        newVariantKind === 'direct' ? t('defaultDirectLabel') : t('defaultSupplyLabel')
      return createMethodVariantDraft(
        detail.method_id,
        {
          parent_version: targetVer,
          variant_kind: newVariantKind,
          label: newVariantLabel.trim() || defaultLabel,
          ...(recipe ? { supply_recipe: recipe } : {}),
          ...(appliesLines.length > 0 ? { applies_when: appliesLines } : {}),
        },
        csrfToken,
      )
    },
    onSuccess: async (created) => {
      setError(null)
      await client.invalidateQueries({ queryKey: ['method-variants', detail.method_id] })
      await client.invalidateQueries({ queryKey: ['method-drafts'] })
      onNavigate(`/studio/${created.method_id}`)
    },
    onError: (exc) => {
      if (exc instanceof Error && exc.message === 'invalid_variant_recipe_json') return
      setError(errorCode(exc))
    },
  })

  const rebindVariantsMut = useMutation({
    mutationFn: async () => {
      const targetVer = frozenVersion?.version ?? versionNo
      return rebindMethodVariants(detail.method_id, targetVer, {}, csrfToken)
    },
    onSuccess: async (res) => {
      setError(null)
      setRebindResult(res)
      setNotice(t('rebindSummary', { rebound: res.rebound.length, skipped: res.skipped.length }))
      await client.invalidateQueries({ queryKey: ['method-variants', detail.method_id] })
      await client.invalidateQueries({ queryKey: ['method-drafts'] })
    },
    onError: (exc) => setError(errorCode(exc)),
  })

  const canFreeze =
    Number.isInteger(versionNo) &&
    versionNo >= 1 &&
    versionNo <= 999999 &&
    validation?.status === 'passed' &&
    !!validation.receipt &&
    !!runCmd &&
    validation.receipt.run_id === runCmd.run_id &&
    validation.receipt.revision === detail.revision &&
    validation.receipt.method_id === detail.method_id &&
    validation.receipt.request_id === detail.request_id &&
    validation.receipt.definition_digest === detail.definition_digest &&
    receiptCoversCallers(validation.receipt, callers)

  return (
    <div className="space-y-6 pb-24">
      {detail.feedback.length > 0 && (
        <section>
          <h2 className="font-medium">{t('handoffFeedback')}</h2>
          <ul className="list-disc pl-5">
            {detail.feedback.map((message, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Link href="/studio" className="underline">
            {t('backToStudio')}
          </Link>
          {detail.parent_gap ? (
            <span className="rounded-md bg-amber-100 px-2.5 py-1 text-xs text-amber-950 dark:bg-amber-950 dark:text-amber-100">
              {t('fractalGapBanner', { step: detail.parent_gap.step_id })} ·{' '}
              <Link href={`/studio/${detail.parent_gap.parent_method_id}`} className="underline">
                {t('openParentDraft')}
              </Link>
            </span>
          ) : null}
          {variantMeta ? (
            <span className="rounded-md bg-sky-100 px-2.5 py-1 text-xs text-sky-950 dark:bg-sky-950 dark:text-sky-100">
              {t('variantBanner', {
                kind: t(`variantKind.${variantMeta.variant_kind}`),
                label: variantMeta.label,
                version: variantMeta.variant_of.version,
              })}{' '}
              ·{' '}
              <Link href={`/studio/${variantMeta.variant_of.method_id}`} className="underline">
                {t('openParentTool')}
              </Link>
            </span>
          ) : null}
        </div>
        <span className="text-muted-foreground text-xs">
          {String(raw.archetype_id ?? '')} · {t(`kind.${String(raw.method_kind ?? 'expert')}`)} ·
          rev {detail.revision}
        </span>
      </div>

      <div role="tablist" className="flex flex-wrap gap-2 border-b pb-2">
        {(['contract', 'procedure', 'trial', 'freeze'] as const).map((tab, idx) => (
          <Button
            key={tab}
            role="tab"
            type="button"
            size="sm"
            variant={stepTab === tab ? 'default' : 'outline'}
            aria-selected={stepTab === tab}
            onClick={() => setStepTab(tab)}
          >
            {idx + 1}. {t(`steps.${tab}`)}
          </Button>
        ))}
      </div>

      {detail.projection.unconfirmed_paths.length > 0 ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm dark:bg-amber-950/50"
        >
          <div>
            <strong>
              {t('unconfirmedTitle', { count: detail.projection.unconfirmed_paths.length })}
            </strong>
            <p className="text-muted-foreground text-xs">
              {detail.projection.unconfirmed_paths.join(' · ')}
            </p>
          </div>
          {stepTab === 'contract' && (
            <Button
              type="button"
              size="sm"
              disabled={saveContract.isPending}
              onClick={() => saveContract.mutate('contract')}
            >
              {t('confirmAllProvenance')}
            </Button>
          )}
        </div>
      ) : null}

      {stepTab === 'contract' ? (
        <section className="space-y-4 rounded-xl border p-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              {t('methodTitle')}
              <input
                className={inputCls}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <fieldset className="text-sm">
              <legend className="font-medium">{t('allowedCallers')}</legend>
              <div className="mt-2 flex gap-4">
                {(['host', 'model'] as const).map((c) => (
                  <label key={c} className="flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      disabled={!!variantMeta && c === 'model'}
                      checked={callers.includes(c)}
                      onChange={(e) =>
                        setCallers(
                          e.target.checked ? [...callers, c] : callers.filter((x) => x !== c),
                        )
                      }
                    />
                    {t(`caller.${c}`)}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
          <label className="block text-sm">
            {t('purpose')}
            <textarea
              rows={2}
              className={inputCls}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              {t('appliesWhen')}
              <textarea
                rows={3}
                className={inputCls}
                value={appliesText}
                onChange={(e) => setAppliesText(e.target.value)}
              />
            </label>
            <label className="text-sm">
              {t('excludes')}
              <textarea
                rows={3}
                className={inputCls}
                value={excludesText}
                onChange={(e) => setExcludesText(e.target.value)}
              />
            </label>
          </div>

          <div className="space-y-3 border-t pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t('deliverablesTitle')}</h3>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  const pid = `deliverable_${deliverables.length + 1}`
                  setDeliverables([
                    ...deliverables,
                    {
                      promise_id: pid,
                      summary: t('defaultDeliverableSummary'),
                      expected_domain_id: domains[0]?.domain_id ?? 'core.record.object',
                      expected_schema: { type: 'object' },
                      delivery_mode: 'always',
                    },
                  ])
                  setRules([
                    ...rules,
                    {
                      promise_id: pid,
                      outputs: [pid],
                      check: t('defaultValidationCheck'),
                      evidence: t('defaultValidationEvidence'),
                      on_failure: 'fail',
                      v0_checks: [{ kind: 'schema_and_range', pointer: '/' + pid }],
                    },
                  ])
                }}
              >
                {t('addDeliverable')}
              </Button>
            </div>
            {deliverables.map((item, idx) => (
              <div
                key={item.promise_id}
                className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3"
              >
                <label className="text-xs">
                  {t('promiseId')}
                  <input className={inputCls} value={item.promise_id} readOnly />
                </label>
                <label className="text-xs">
                  {t('domainVocabulary')}
                  <select
                    className={inputCls}
                    value={item.expected_domain_id ?? 'core.record.object'}
                    onChange={(e) => {
                      const next = [...deliverables]
                      next[idx] = { ...item, expected_domain_id: e.target.value }
                      setDeliverables(next)
                    }}
                  >
                    {domains.map((d) => (
                      <option key={d.domain_id} value={d.domain_id}>
                        {d.label} ({d.domain_id})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs">
                  {t('deliveryMode')}
                  <select
                    className={inputCls}
                    value={item.delivery_mode ?? 'always'}
                    onChange={(e) => {
                      const next = [...deliverables]
                      next[idx] = { ...item, delivery_mode: e.target.value }
                      setDeliverables(next)
                    }}
                  >
                    <option value="always">{t('mode.always')}</option>
                    <option value="conditional">{t('mode.conditional')}</option>
                    <option value="partial_allowed">{t('mode.partial_allowed')}</option>
                  </select>
                </label>
                <label className="text-xs sm:col-span-3">
                  {t('promiseSummary')}
                  <input
                    className={inputCls}
                    value={item.summary}
                    onChange={(e) => {
                      const next = [...deliverables]
                      next[idx] = { ...item, summary: e.target.value }
                      setDeliverables(next)
                    }}
                  />
                </label>
              </div>
            ))}
          </div>

          <div className="space-y-3 border-t pt-4">
            <h3 className="text-sm font-semibold">{t('v0RulesTitle')}</h3>
            {rules.map((r, idx) => (
              <div
                key={r.promise_id + idx}
                className="grid gap-2 rounded-lg border p-3 sm:grid-cols-3"
              >
                <label className="text-xs sm:col-span-2">
                  {t('ruleCheck')} ({r.promise_id})
                  <input
                    className={inputCls}
                    value={r.check}
                    onChange={(e) => {
                      const next = [...rules]
                      next[idx] = { ...r, check: e.target.value }
                      setRules(next)
                    }}
                  />
                </label>
                <ValidationChecksField
                  rule={r}
                  onEdit={(checks) => {
                    setInvalidChecks((current) =>
                      checks ? current.filter((i) => i !== idx) : [...new Set([...current, idx])],
                    )
                    if (checks)
                      setRules((current) =>
                        current.map((rule, i) =>
                          i === idx ? { ...rule, v0_checks: checks } : rule,
                        ),
                      )
                  }}
                />
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2 pt-2">
            <Button
              type="button"
              disabled={
                saveContract.isPending ||
                invalidChecks.length > 0 ||
                !title.trim() ||
                !purpose.trim()
              }
              onClick={() => saveContract.mutate('contract')}
            >
              {t('saveAndConfirm')}
            </Button>
          </div>
        </section>
      ) : null}

      {stepTab === 'procedure' ? (
        <section className="space-y-4 rounded-xl border p-5">
          {raw.method_kind === 'expert' &&
            (anchorRequestId ? (
              <SelectionPanel
                requestId={anchorRequestId}
                revision={detail.revision}
                methodId={detail.method_id}
                csrfToken={csrfToken}
                binding={{
                  template: 'checked_delivery/v1',
                  goal: raw.purpose ?? '',
                  deliverable: (raw.expected_deliverables ?? [])
                    .map((d: RawObj) => d.summary)
                    .join('；'),
                  check: (raw.validation_rules ?? []).map((rule: RawObj) => rule.check).join('；'),
                  evidence: (raw.validation_rules ?? [])
                    .map((rule: RawObj) => rule.evidence)
                    .join('；'),
                }}
                onConfirmed={async () => onUpdated(await fetchMethodDraft(detail.method_id))}
              />
            ) : (
              <Button
                disabled={ensureAnchor.isPending || !detail.provenance_verified}
                onClick={() => ensureAnchor.mutate()}
              >
                {t('prepareRuntimeAnchor')}
              </Button>
            ))}
          {raw.method_kind === 'tool' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">{t('toolSourceTitle')}</h3>
                <CrossAppLink to="knowbench.methods" className="text-sm underline">
                  {t('openCenter')}
                </CrossAppLink>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={sourcesQuery.isFetching}
                  onClick={() => void sourcesQuery.refetch()}
                >
                  {t('refreshSources')}
                </Button>
              </div>
              {sourcesQuery.isError && <p role="alert">{t('resourcesFailed')}</p>}
              <label className="block text-sm">
                {t('selectBoundSource')}
                <select
                  className={inputCls}
                  disabled={sourcesQuery.isError || sourcesQuery.isFetching}
                  value={selectedSource ? JSON.stringify(selectedSource) : ''}
                  onChange={(e) => {
                    const picked =
                      sourceList?.items.find((s) => JSON.stringify(s) === e.target.value) ?? null
                    setSelectedSource(picked)
                    if (picked) {
                      const scope = picked.browser ?? picked.local
                      setProcedure({
                        ...(procedure ?? {}),
                        kind: 'direct',
                        instructions: procedure?.instructions || raw.purpose?.trim() || raw.title,
                        stop_conditions: procedure?.stop_conditions ?? ['输入不合法'],
                        human_role: 'not_required',
                        ai_role: ['registered_instruction', 'skill_instruction'].includes(
                          picked.kind,
                        )
                          ? 'executor'
                          : 'not_required',
                        max_model_turns: ['registered_instruction', 'skill_instruction'].includes(
                          picked.kind,
                        )
                          ? 1
                          : 0,
                        inputs: procedure?.inputs ?? {
                          [scope?.sends ?? 'query']: {
                            description: scope?.input_label ?? '输入参数',
                            schema: { type: 'string' },
                            required: true,
                            meaning: { domain_id: 'core.text.question', vocab_version: '1' },
                            on_missing: 'fail',
                          },
                        },
                        outputs:
                          procedure?.outputs ??
                          Object.fromEntries(
                            (raw.expected_deliverables ?? []).map((d: RawObj) => [
                              d.promise_id,
                              {
                                description: d.summary,
                                schema: d.expected_schema ?? { type: 'object' },
                                required: d.delivery_mode === 'always',
                                meaning: {
                                  domain_id: d.expected_domain_id ?? 'core.record.object',
                                  vocab_version: '1',
                                },
                                on_missing: 'fail',
                              },
                            ]),
                          ),
                        implementation: {
                          kind: picked.kind,
                          source: picked.source,
                          version: picked.version,
                          digest: picked.digest,
                          entry: picked.entry,
                          ...(picked.browser ? { browser: picked.browser } : {}),
                          ...(picked.local ? { local: picked.local } : {}),
                          requirement_ids: [],
                        },
                      })
                    }
                  }}
                >
                  <option value="">{t('chooseSourceOption')}</option>
                  {(sourceList?.items ?? []).map((s, i) => (
                    <option
                      key={JSON.stringify(s)}
                      value={JSON.stringify(s)}
                      disabled={s.license_basis === 'pending'}
                    >
                      {[
                        sourceList?.labels[i]?.title,
                        s.entry,
                        s.source,
                        'v' + s.version,
                        sourceList?.labels[i]?.purpose,
                        sourceList?.labels[i]?.category,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </option>
                  ))}
                </select>
              </label>
              {lookup && selectedSource && (
                <section
                  className="space-y-2 rounded-lg border p-3 text-sm break-words"
                  aria-label={lookupTitle}
                >
                  <h4 className="font-semibold">{lookupTitle}</h4>
                  <p className="break-all">{selectedSource.source}</p>
                  <p>
                    {t('browserScope', {
                      input: lookup.input_label,
                      key: lookup.sends,
                      button: lookup.submit_label,
                    })}
                  </p>
                  <p className="break-words">
                    {t('browserResult', {
                      path:
                        lookup.location === 'cloud_browser'
                          ? lookup.result_path
                          : lookup.location === 'local_browser'
                            ? lookup.site
                            : lookup.image + ' v' + lookup.version,
                      heading: lookup.result_heading,
                      field: lookup.result_label,
                      value: lookup.returns,
                      format: t(lookup.format === 'date' ? 'browserDate' : 'browserDecimal'),
                    })}
                  </p>
                  {lookup.location !== 'cloud_browser' && (
                    <p>{t('localConfirmation', { echo: lookup.echo_label })}</p>
                  )}
                  <p>{t('browserApproval')}</p>
                </section>
              )}
              {selectedSource && sourcesQuery.isSuccess && !selectedAvailable && (
                <p role="alert" className="break-all">
                  {t('unavailableVersion', {
                    name: selectedSource.entry,
                    version: selectedSource.version,
                  })}
                </p>
              )}
              {procedure && (
                <label className="block text-sm">
                  {t('resourceInstructions')}
                  <textarea
                    className={inputCls}
                    rows={2}
                    maxLength={20000}
                    value={procedure.instructions ?? ''}
                    onChange={(e) => setProcedure({ ...procedure, instructions: e.target.value })}
                  />
                </label>
              )}
              {procedure && (
                <p role="status">
                  {t(procedure.ai_role === 'executor' ? 'executorDuty' : 'programDuty')}
                </p>
              )}

              <div className="space-y-3 rounded-lg border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold">{t('toolInputsPolicyTitle')}</h4>
                    <p className="text-muted-foreground text-xs">{t('toolInputsPolicyHint')}</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const currentInputs = { ...(procedure?.inputs ?? {}) }
                      const slotId = `input_${Object.keys(currentInputs).length + 1}`
                      currentInputs[slotId] = {
                        description: '输入数据槽',
                        schema: { type: 'object' },
                        required: true,
                        meaning: {
                          domain_id: domains[0]?.domain_id ?? 'core.record.object',
                          vocab_version: '1',
                        },
                        on_missing: 'fail',
                      }
                      setProcedure({ ...(procedure ?? { kind: 'direct' }), inputs: currentInputs })
                    }}
                  >
                    {t('addToolInputSlot')}
                  </Button>
                </div>
                {Object.entries((procedure?.inputs ?? {}) as Record<string, RawObj>).map(
                  ([slotName, slotSpec]) => {
                    const policyMode: string = slotSpec?.source_policy?.mode ?? 'any'
                    const allowedIdsText: string = Array.isArray(
                      slotSpec?.source_policy?.allowed_method_ids,
                    )
                      ? slotSpec.source_policy.allowed_method_ids.join(', ')
                      : ''
                    const updateSlot = (patch: RawObj) => {
                      const nextSlot = { ...slotSpec, ...patch }
                      if (!nextSlot.source_policy || nextSlot.source_policy.mode === 'any') {
                        delete nextSlot.source_policy
                      }
                      setProcedure({
                        ...(procedure ?? {}),
                        inputs: {
                          ...(procedure?.inputs ?? {}),
                          [slotName]: nextSlot,
                        },
                      })
                    }
                    return (
                      <div
                        key={slotName}
                        className="grid gap-2 rounded-lg border p-3 text-xs sm:grid-cols-2"
                      >
                        <label>
                          {t('inputSlotName')}
                          <input className={inputCls} value={slotName} readOnly />
                        </label>
                        <label>
                          {t('domainVocabulary')}
                          <select
                            className={inputCls}
                            value={slotSpec?.meaning?.domain_id ?? 'core.record.object'}
                            onChange={(e) =>
                              updateSlot({
                                meaning: {
                                  ...(slotSpec?.meaning ?? { vocab_version: '1' }),
                                  domain_id: e.target.value,
                                },
                              })
                            }
                          >
                            {domains.map((d) => (
                              <option key={d.domain_id} value={d.domain_id}>
                                {d.label} ({d.domain_id})
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="sm:col-span-2">
                          {t('slotDescription')} ({slotName})
                          <input
                            className={inputCls}
                            value={String(slotSpec?.description ?? '')}
                            onChange={(e) => updateSlot({ description: e.target.value })}
                          />
                        </label>
                        <label className="sm:col-span-2">
                          {t('sourcePolicyMode')} ({slotName})
                          <select
                            className={inputCls}
                            value={policyMode}
                            onChange={(e) => {
                              const nextMode = e.target.value
                              if (nextMode === 'any') {
                                updateSlot({ source_policy: undefined })
                              } else {
                                updateSlot({
                                  source_policy: {
                                    mode: nextMode,
                                    ...(slotSpec?.source_policy?.allowed_method_ids?.length
                                      ? {
                                          allowed_method_ids:
                                            slotSpec.source_policy.allowed_method_ids,
                                        }
                                      : {}),
                                  },
                                })
                              }
                            }}
                          >
                            <option value="any">{t('sourcePolicy.any')}</option>
                            <option value="verified_step">{t('sourcePolicy.verified_step')}</option>
                            <option value="pinned_material_lineage">
                              {t('sourcePolicy.pinned_material_lineage')}
                            </option>
                          </select>
                        </label>
                        {policyMode !== 'any' ? (
                          <label className="sm:col-span-2">
                            {t('allowedMethodIds')} ({slotName})
                            <input
                              className={`${inputCls} font-mono`}
                              value={allowedIdsText}
                              placeholder="00000000-0000-4000-8000-000000000001"
                              onChange={(e) => {
                                const ids = e.target.value
                                  .split(/[,\s]+/)
                                  .map((x) => x.trim())
                                  .filter(Boolean)
                                updateSlot({
                                  source_policy: {
                                    mode: policyMode,
                                    ...(ids.length > 0 ? { allowed_method_ids: ids } : {}),
                                  },
                                })
                              }}
                            />
                          </label>
                        ) : null}
                      </div>
                    )
                  },
                )}
              </div>

              <Button
                type="button"
                disabled={
                  saveContract.isPending ||
                  !procedure ||
                  !selectedSource ||
                  !sourcesQuery.isSuccess ||
                  sourcesQuery.isFetching ||
                  !selectedAvailable ||
                  !procedure.instructions?.trim()
                }
                onClick={() => procedure && saveContract.mutate({ procedure })}
              >
                {t('saveProcedure')}
              </Button>
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="space-y-3 rounded-lg border p-3">
                <h3 className="text-sm font-semibold">{t('canvasSteps')}</h3>
                <ul className="space-y-2 text-xs">
                  {(procedure?.steps ?? []).map((s: RawObj) => (
                    <li key={s.id} className="rounded border p-2">
                      <strong>{s.id}</strong>
                      {Array.from(
                        new Set<string>(
                          Object.values(s.inputs ?? {}).flatMap((entry) => {
                            const binding = (entry as RawObj).binding
                            return binding?.source === 'step' &&
                              s.depends_on?.includes(binding.step)
                              ? [binding.step as string]
                              : []
                          }),
                        ),
                      ).map((producer) => (
                        <label key={producer} className="my-2 block">
                          {t('dutyForOutput', { producer })}
                          <select
                            className="block w-full rounded border p-1"
                            disabled={
                              graphJson !== null || !!procedure?.collaboration?.[s.id]?.comparison
                            }
                            value={
                              procedure?.collaboration?.[s.id]?.review_requirements?.[producer] ??
                              ''
                            }
                            onChange={(event) => {
                              const collaboration = { ...procedure?.collaboration }
                              const role = { ...collaboration[s.id] }
                              const requirements = { ...role.review_requirements }
                              if (event.target.value) requirements[producer] = event.target.value
                              else delete requirements[producer]
                              if (Object.keys(requirements).length)
                                role.review_requirements = requirements
                              else delete role.review_requirements
                              if (
                                role.review_requirements ||
                                role.handoff_from?.length ||
                                role.isolation_group
                              )
                                collaboration[s.id] = role
                              else delete collaboration[s.id]
                              const next: RawObj = { ...procedure, collaboration }
                              if (!Object.keys(collaboration).length) delete next.collaboration
                              setProcedure(next)
                            }}
                          >
                            <option value="">{t('useAsInput')}</option>
                            <option value="isolated_reviewer">{t('independentReview')}</option>
                            <option value="different_model_family">{t('familyReview')}</option>
                          </select>
                        </label>
                      ))}
                      <p className="text-muted-foreground">
                        {s.candidates?.length
                          ? t('pinnedCandidates', { count: s.candidates.length })
                          : t('gapUnbound')}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-1"
                        onClick={() => {
                          setGapStepId(s.id)
                          setGapTitle(`${title} - ${s.id}`)
                        }}
                      >
                        {t('spawnFromStep')}
                      </Button>
                    </li>
                  ))}
                </ul>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const nextSteps = [...(procedure?.steps ?? [])]
                    const stepId = `step_${nextSteps.length + 1}`
                    const outSlot = deliverables[0]?.promise_id ?? 'result'
                    nextSteps.push({
                      id: stepId,
                      candidates: [],
                      select_when: '满足输入条件时执行',
                      required_when: '需要交付目标承诺时必做',
                      always_required: true,
                      depends_on: nextSteps.length ? [nextSteps[nextSteps.length - 1].id] : [],
                      inputs: {},
                      outputs: {
                        [outSlot]: {
                          description: deliverables[0]?.summary ?? '步骤产物',
                          schema: deliverables[0]?.expected_schema ?? { type: 'object' },
                          required: true,
                          meaning: {
                            domain_id: deliverables[0]?.expected_domain_id ?? 'core.record.object',
                            vocab_version: '1',
                          },
                          on_missing: 'fail',
                        },
                      },
                      on_failure: 'fail',
                    })
                    setProcedure({
                      ...(procedure ?? {}),
                      kind: 'orchestration',
                      instructions: procedure?.instructions || purpose,
                      steps: nextSteps,
                      exports: {
                        ...(procedure?.exports ?? {}),
                        [outSlot]: { step: stepId, output: outSlot, always_present: true },
                      },
                      max_depth: 4,
                      max_expansions: 16,
                      max_steps: 16,
                      max_replans: 0,
                    })
                  }}
                >
                  {t('addStepNode')}
                </Button>
              </div>

              <div className="space-y-3 rounded-lg border p-3">
                <h3 className="text-sm font-semibold">{t('stepBindingColumn')}</h3>
                <DraftMethodDirectory
                  requestId={detail.request_id ?? undefined}
                  revision={detail.revision}
                  onPick={({ reference }) => {
                    const steps = [...(procedure?.steps ?? [])]
                    if (!steps.length) return
                    const targetIdx = gapStepId
                      ? Math.max(
                          0,
                          steps.findIndex((s) => s.id === gapStepId),
                        )
                      : steps.length - 1
                    steps[targetIdx] = { ...steps[targetIdx], candidates: [reference] }
                    setProcedure({ ...(procedure ?? {}), steps })
                  }}
                />
                {gapStepId ? (
                  <form
                    className="space-y-2 border-t pt-3 text-xs"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (gapTitle.trim()) spawnChild.mutate()
                    }}
                  >
                    <strong>{t('spawnGapTitle', { step: gapStepId })}</strong>
                    <input
                      required
                      className={inputCls}
                      value={gapTitle}
                      onChange={(e) => setGapTitle(e.target.value)}
                    />
                    <select
                      className={inputCls}
                      value={gapKind}
                      onChange={(e) => setGapKind(e.target.value as 'tool' | 'expert')}
                    >
                      <option value="tool">{t('kind.tool')}</option>
                      <option value="expert">{t('kind.expert')}</option>
                    </select>
                    <Button type="submit" size="sm" disabled={spawnChild.isPending}>
                      {t('confirmSpawnGap')}
                    </Button>
                  </form>
                ) : null}
              </div>

              <div className="space-y-3 rounded-lg border p-3 text-xs">
                <h3 className="text-sm font-semibold">{t('rollupColumn')}</h3>
                <label className="block">
                  {t('graphJson')}
                  <textarea
                    className={`${inputCls} font-mono`}
                    rows={10}
                    value={graphJson ?? JSON.stringify(procedure ?? {}, null, 2)}
                    onChange={(event) => {
                      setGraphJson(event.target.value)
                      setGraphError(false)
                    }}
                  />
                </label>
                {graphError && <p role="alert">{t('graphInvalid')}</p>}
                <p className="text-muted-foreground">{t('rollupHint')}</p>
                <Button
                  type="button"
                  size="sm"
                  disabled={saveContract.isPending}
                  onClick={() => {
                    if (graphJson === null) {
                      if (procedure) saveContract.mutate({ procedure })
                      return
                    }
                    try {
                      const graph = JSON.parse(graphJson)
                      if (graph?.kind !== 'orchestration') throw new Error()
                      saveContract.mutate({ procedure: graph })
                    } catch {
                      setGraphError(true)
                    }
                  }}
                >
                  {t('saveProcedure')}
                </Button>
              </div>

              {!variantMeta && (procedure?.steps?.length ?? 0) > 0 ? (
                <div className="space-y-3 rounded-lg border p-4 text-xs lg:col-span-3">
                  <div>
                    <h3 className="text-sm font-semibold">{t('sharedSupplyTitle')}</h3>
                    <p className="text-muted-foreground mt-0.5">{t('sharedSupplyHint')}</p>
                  </div>
                  <fieldset className="space-y-1.5">
                    <legend className="font-medium">{t('sharedSupplyTargetSteps')}</legend>
                    <div className="flex flex-wrap gap-3">
                      {(procedure?.steps ?? []).map((s: RawObj) => (
                        <label key={s.id} className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={selectedSupplyStepIds.includes(s.id)}
                            onChange={(e) =>
                              setSelectedSupplyStepIds(
                                e.target.checked
                                  ? [...selectedSupplyStepIds, s.id]
                                  : selectedSupplyStepIds.filter((id) => id !== s.id),
                              )
                            }
                          />
                          <span>{s.id}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label>
                      {t('sharedSupplySourceSelect')}
                      <select
                        className={inputCls}
                        value={sharedSupplyVariantKey}
                        onChange={(e) => setSharedSupplyVariantKey(e.target.value)}
                      >
                        <option value="">{t('sharedSupplyCustomOption')}</option>
                        {(stepSupplyVariantsQuery.data ?? []).map((fv) => {
                          const vb = (fv.provenance as RawObj)?.variant
                          return (
                            <option
                              key={`${fv.method_id}@${fv.version}`}
                              value={`${fv.method_id}@${fv.version}`}
                            >
                              {vb?.label ?? fv.definition.capability_declaration.title} (v
                              {fv.version})
                            </option>
                          )
                        })}
                      </select>
                    </label>
                    <label>
                      {t('sharedSupplyPrefix')}
                      <input
                        className={inputCls}
                        value={sharedSupplyPrefix}
                        onChange={(e) => setSharedSupplyPrefix(e.target.value)}
                      />
                    </label>
                  </div>
                  {!sharedSupplyVariantKey ? (
                    <label className="block">
                      {t('sharedSupplyRecipeJson')}
                      <textarea
                        rows={4}
                        className={`${inputCls} font-mono`}
                        value={sharedSupplyRecipeJson}
                        onChange={(e) => {
                          setSharedSupplyRecipeJson(e.target.value)
                          setSharedSupplyJsonError(false)
                        }}
                      />
                    </label>
                  ) : null}
                  {sharedSupplyJsonError ? (
                    <p role="alert" className="text-destructive">
                      {t('sharedSupplyInvalidJson')}
                    </p>
                  ) : null}
                  {supplyUnauthorized ? (
                    <p role="alert" className="text-destructive">
                      {t('supplyProviderUnauthorized')}
                    </p>
                  ) : null}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      applySharedSupplyMut.isPending ||
                      selectedSupplyStepIds.length === 0 ||
                      (!sharedSupplyVariantKey && !sharedSupplyRecipeJson.trim())
                    }
                    onClick={() => applySharedSupplyMut.mutate()}
                  >
                    {t('applySharedSupply')}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {stepTab === 'trial' ? (
        <section className="space-y-4 rounded-xl border p-5">
          {!anchorRequestId ? (
            <div className="space-y-2">
              <p className="text-muted-foreground text-sm">{t('anchorHint')}</p>
              <Button
                type="button"
                disabled={ensureAnchor.isPending || !detail.provenance_verified}
                onClick={() => ensureAnchor.mutate()}
              >
                {t('prepareRuntimeAnchor')}
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={runValidate.isPending || executionActive}
                  onClick={() => runValidate.mutate()}
                >
                  {t('runGovernanceCheck')}
                </Button>
                {runCmd ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={refreshValidate.isPending}
                    onClick={() => refreshValidate.mutate()}
                  >
                    {t('refreshGovernanceCheck')}
                  </Button>
                ) : null}
              </div>
              {validation ? (
                <div role="status" className="rounded-lg border p-3 text-sm">
                  <strong>{validation.status}</strong>
                  {validation.details.map((line, i) => (
                    <p key={i} className="text-muted-foreground text-xs">
                      {line}
                    </p>
                  ))}
                </div>
              ) : null}
              <TrialPermissions
                key={anchorRequestId}
                requestId={anchorRequestId}
                csrfToken={csrfToken}
              />
              <FormalMethodExecution
                methodId={detail.method_id}
                requestId={anchorRequestId}
                revision={detail.revision}
                draft={detail.formal_method ?? null}
                disabled={!detail.formal_method}
                csrfToken={csrfToken}
                resume={isTrialRun ? runCmd : null}
                onRun={(cmd) => rememberRun(cmd, true)}
                onResult={(res) => setValidation(res.admission)}
                onActiveChange={setExecutionActive}
              />
            </>
          )}
        </section>
      ) : null}

      {stepTab === 'freeze' ? (
        <section className="space-y-4 rounded-xl border p-5 text-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              {t('freezeVersion')}
              <input
                type="number"
                min={1}
                className={inputCls}
                max={999999}
                value={versionNo}
                onChange={(e) => setVersionNo(Number(e.target.value))}
              />
            </label>
            <label>
              {t('freezeVisibility')}
              <select
                className={inputCls}
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as 'private' | 'public')}
              >
                <option value="private">{t('private')}</option>
                <option value="public">{t('public')}</option>
              </select>
            </label>
          </div>
          <Button
            type="button"
            disabled={!canFreeze || doFreeze.isPending}
            onClick={() => doFreeze.mutate()}
          >
            {t('confirmFreeze')}
          </Button>
          {frozenVersion ? (
            <div className="bg-muted/30 space-y-3 rounded-lg border p-4">
              <p className="font-medium">
                {t('frozenNotice', { version: frozenVersion.version })} ·{' '}
                {frozenVersion.digest.slice(0, 20)}…
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const status = await submitSelfListing(
                      {
                        method_id: frozenVersion.method_id,
                        version: frozenVersion.version,
                        digest: frozenVersion.digest,
                      },
                      csrfToken,
                    )
                    setSelfListingState(status)
                  }}
                >
                  {t('syncSelfListing')}
                </Button>
                <CrossAppLink to="knowmart.shop" className="underline">
                  {t('openKnowMartShop')}
                </CrossAppLink>
                {detail.parent_gap && !boundParent ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={bindBackToParent.isPending}
                    onClick={() => bindBackToParent.mutate()}
                  >
                    {t('bindBackToParent', { step: detail.parent_gap.step_id })}
                  </Button>
                ) : null}
              </div>
              {selfListingState ? <p role="status">{selfListingState}</p> : null}
            </div>
          ) : null}

          {raw.method_kind === 'tool' && !variantMeta ? (
            <div className="space-y-4 border-t pt-4">
              <div>
                <h3 className="font-semibold">{t('variantsPanelTitle')}</h3>
                <p className="text-muted-foreground mt-1 text-xs">{t('variantsPanelHint')}</p>
              </div>

              {(variantsQuery.data?.frozen_variants.length ?? 0) > 0 ? (
                <div className="space-y-1.5 text-xs">
                  <strong>{t('existingFrozenVariants')}</strong>
                  <ul className="space-y-1">
                    {variantsQuery.data!.frozen_variants.map((fv) => {
                      const vb = (fv.provenance as RawObj)?.variant
                      return (
                        <li
                          key={`${fv.method_id}:${fv.version}`}
                          className="flex flex-wrap items-center justify-between gap-2 rounded border p-2"
                        >
                          <span>
                            <strong>
                              {vb?.label ?? fv.definition.capability_declaration.title}
                            </strong>{' '}
                            · v{fv.version} ·{' '}
                            {vb?.variant_kind ? t(`variantKind.${vb.variant_kind}`) : ''}
                          </span>
                          <span className="text-muted-foreground">
                            parent v{vb?.variant_of?.version ?? 1}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ) : null}

              {(variantsQuery.data?.draft_variants.length ?? 0) > 0 ? (
                <div className="space-y-1.5 text-xs">
                  <strong>{t('existingDraftVariants')}</strong>
                  <ul className="space-y-1">
                    {variantsQuery.data!.draft_variants.map((dv) => (
                      <li
                        key={dv.method_id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border p-2"
                      >
                        <span>
                          <strong>{dv.variant?.label ?? dv.title}</strong> · rev {dv.revision} ·{' '}
                          {dv.variant ? t(`variantKind.${dv.variant.variant_kind}`) : ''}
                        </span>
                        <Link href={`/studio/${dv.method_id}`} className="underline">
                          {t('openVariantStudio')}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="grid gap-3 rounded-lg border p-3 text-xs sm:grid-cols-2">
                <label>
                  {t('variantParentVersion')}
                  <input
                    type="number"
                    min={1}
                    className={inputCls}
                    value={variantParentVersion ?? frozenVersion?.version ?? versionNo}
                    onChange={(e) => setVariantParentVersion(Number(e.target.value))}
                  />
                </label>
                <label>
                  {t('variantKindLabel')}
                  <select
                    className={inputCls}
                    value={newVariantKind}
                    onChange={(e) => setNewVariantKind(e.target.value as 'direct' | 'supply')}
                  >
                    <option value="direct">{t('variantKind.direct')}</option>
                    <option value="supply">{t('variantKind.supply')}</option>
                  </select>
                </label>
                <label className="sm:col-span-2">
                  {t('variantLabelInput')}
                  <input
                    className={inputCls}
                    value={newVariantLabel}
                    placeholder={
                      newVariantKind === 'direct'
                        ? t('defaultDirectLabel')
                        : t('defaultSupplyLabel')
                    }
                    onChange={(e) => setNewVariantLabel(e.target.value)}
                  />
                </label>
                <label className="sm:col-span-2">
                  {t('variantAppliesInput')}
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={newVariantApplies}
                    onChange={(e) => setNewVariantApplies(e.target.value)}
                  />
                </label>
                {newVariantKind === 'supply' ? (
                  <label className="sm:col-span-2">
                    {t('variantRecipeInput')}
                    <textarea
                      rows={4}
                      className={`${inputCls} font-mono`}
                      value={newVariantRecipeJson}
                      onChange={(e) => {
                        setNewVariantRecipeJson(e.target.value)
                        setNewVariantJsonError(false)
                      }}
                    />
                  </label>
                ) : null}
                {newVariantJsonError ? (
                  <p role="alert" className="text-destructive sm:col-span-2">
                    {t('variantRecipeInvalid')}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2 sm:col-span-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={createVariantMut.isPending}
                    onClick={() => createVariantMut.mutate()}
                  >
                    {t('createVariantAction')}
                  </Button>
                  {(frozenVersion?.version ?? versionNo) > 1 ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={rebindVariantsMut.isPending}
                      onClick={() => rebindVariantsMut.mutate()}
                    >
                      {t('rebindVariantsAction', {
                        version: frozenVersion?.version ?? versionNo,
                      })}
                    </Button>
                  ) : null}
                </div>
              </div>

              {rebindResult ? (
                <div className="rounded-lg border p-3 text-xs">
                  <p className="font-medium">
                    {t('rebindSummary', {
                      rebound: rebindResult.rebound.length,
                      skipped: rebindResult.skipped.length,
                    })}
                  </p>
                  {rebindResult.rebound.length > 0 ? (
                    <ul className="mt-1.5 space-y-1">
                      {rebindResult.rebound.map((rv) => (
                        <li key={rv.method_id}>
                          <Link href={`/studio/${rv.method_id}`} className="underline">
                            {rv.variant?.label ?? String(rv.draft_contract.title ?? rv.method_id)}
                          </Link>{' '}
                          → v{rv.next_version}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {rebindResult.skipped.length > 0 ? (
                    <ul className="text-muted-foreground mt-1.5 list-disc pl-4">
                      {rebindResult.skipped.map((sk) => (
                        <li key={sk.variant_method_id}>
                          {sk.label}: {sk.reason}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {notice ? (
        <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-destructive text-sm">
          {t('saveError', { code: error })}
        </p>
      ) : null}

      <aside
        aria-label={t('twoViewBar')}
        className="bg-background/95 sticky bottom-2 z-10 rounded-xl border p-3 text-xs shadow-sm backdrop-blur"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>{t('twoViewBar')}</strong>
          <span>
            {detail.provenance_verified ? t('cl1Verified') : t('cl1Pending')} ·{' '}
            {t(detail.projection.ready_to_freeze ? 'readyBadge' : 'editingBadge')}
          </span>
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <span className="text-muted-foreground font-medium">{t('viewInputs')}: </span>
            {detail.projection.public_inputs.length
              ? detail.projection.public_inputs
                  .map((s) => {
                    const domLabel =
                      domains.find((domain) => domain.domain_id === s.domain_id)?.label ||
                      s.domain_id ||
                      s.schema_type ||
                      'any'
                    const policySuffix =
                      s.source_policy_mode && s.source_policy_mode !== 'any'
                        ? `[${t(`sourcePolicyShort.${s.source_policy_mode}`)}]`
                        : ''
                    return `${s.name}(${domLabel})${policySuffix}`
                  })
                  .join(' · ')
              : t('none')}
          </div>
          <div>
            <span className="text-muted-foreground font-medium">{t('viewReturns')}: </span>
            {detail.projection.what_to_return.length
              ? detail.projection.what_to_return
                  .map(
                    (s) =>
                      `${s.name}(${domains.find((domain) => domain.domain_id === s.domain_id)?.label || s.domain_id || s.schema_type || 'any'})`,
                  )
                  .join(' · ')
              : t('none')}
          </div>
        </div>
        {detail.projection.missing_promise_sources.length > 0 ? (
          <p className="mt-1 text-amber-700 dark:text-amber-300">
            {t('missingSources', { names: detail.projection.missing_promise_sources.join(', ') })}
          </p>
        ) : null}
      </aside>
    </div>
  )
}
