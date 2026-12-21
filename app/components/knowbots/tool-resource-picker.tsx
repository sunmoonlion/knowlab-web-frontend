'use client'

import { hashKey, skipToken, useQuery } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

import { CrossAppLink } from '@/components/common/cross-app-link'
import { Button } from '@/components/ui/button'
import type { FormalDefinition, FormalSource } from '@/contracts/formal-methods'
import { loadToolSamples, toolProgram, toolResources } from '@/lib/knowbots/formal-methods'
import type { MethodDraftDetail } from '@/lib/knowbots/method-drafts'
import { EditorMessages } from '@/components/program-editor/host'
import { ProgramSamples } from '@/components/program-editor/shared/program-samples'
import { ProgramExecutor } from './program-executor'
import { matchesProgram, validExtraction } from './program-wiring'
import { ToolProgramReview } from './tool-program-review'

type Direct = Extract<FormalDefinition['procedure'], { kind: 'direct' }>
type DraftOutput = {
  promise_id: string
  summary: string
  expected_schema?: Record<string, unknown>
  expected_domain_id?: string
  delivery_mode: string
}

function isAvailable(items: FormalSource[], selected: FormalSource | null) {
  return (
    !!selected &&
    items.some(
      (item) => item.license_basis !== 'pending' && hashKey([item]) === hashKey([selected]),
    )
  )
}

export function useToolResource(
  detail: MethodDraftDetail,
  enabled: boolean,
  procedure: Partial<Direct> | null,
  link: { program?: string; bound?: string; draft_revision?: string; candidate?: string },
) {
  const [choice, setSelectedSource] = useState<FormalSource | null>()
  const [appliedContract, setAppliedContract] = useState<string | null>(null)

  const sourcesQuery = useQuery({
    queryKey: ['studio-sources', detail.method_id, detail.revision],
    queryFn: () => toolResources(detail.method_id, detail.revision),
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    enabled,
    retry: false,
  })

  const sourceList = sourcesQuery.isError ? undefined : sourcesQuery.data
  // A link is only a request to compare. Resolve its identity from this
  // revision and the live authorized catalog, never from URL fields alone.
  const original = detail.source
  const matches =
    original?.kind === 'registered_script' &&
    original.source === link.program &&
    original.version === link.bound &&
    String(detail.revision) === link.draft_revision
  const newer =
    original?.kind === 'registered_script'
      ? (sourceList?.items ?? []).filter(
          (s) =>
            s.kind === 'registered_script' &&
            s.source === original.source &&
            Number(s.version) > Number(original.version) &&
            s.license_basis !== 'pending',
        )
      : []
  const linked = matches && link.candidate ? newer.filter((s) => s.version === link.candidate) : []
  const preview = linked.length === 1 ? linked[0] : undefined
  const latest = Math.max(0, ...newer.map((row) => Number(row.version)))
  const upgrades = newer.filter((row) => Number(row.version) === latest)
  const expiredLink =
    !!link.program &&
    choice === undefined &&
    sourcesQuery.isSuccess &&
    (!matches || (!!link.candidate && linked.length === 0))
  const selectedSource = choice === undefined ? (preview ?? original ?? null) : choice
  const stillBound =
    original?.kind === 'registered_script' &&
    procedure?.implementation?.source === original.source &&
    procedure.implementation.version === original.version &&
    procedure.implementation.entry === original.entry
  const selectedAvailable = isAvailable(sourceList?.items ?? [], selectedSource)
  const selectedProgram = selectedSource?.kind === 'registered_script' ? selectedSource : null
  const interfaceQuery = useQuery({
    queryKey: ['studio-program', detail.method_id, detail.revision, selectedProgram],
    queryFn: selectedProgram
      ? () => toolProgram(detail.method_id, detail.revision, selectedProgram)
      : skipToken,
    gcTime: 0,
    enabled: enabled && !!selectedProgram && !!selectedAvailable,
    refetchOnWindowFocus: 'always',
    retry: false,
  })
  const program =
    selectedProgram && selectedAvailable && interfaceQuery.isSuccess ? interfaceQuery.data : null
  const programReady =
    !!program?.program_access &&
    matchesProgram(procedure, program) &&
    (appliedContract
      ? appliedContract === hashKey([program.contract_digest, program.program_access])
      : hashKey([detail.draft_contract.access_ceiling]) === hashKey([[program.program_access]]))

  return {
    sourcesQuery,
    interfaceQuery,
    sourceList,
    selectedSource,
    setSelectedSource,
    setAppliedContract,
    selectedAvailable,
    selectedProgram,
    program,
    programReady,
    expiredLink,
    chooseEntry: choice === undefined && linked.length > 1,
    samples:
      original?.kind === 'registered_script' &&
      program &&
      isAvailable(sourceList?.items ?? [], original) &&
      program.source_id === original.source &&
      String(program.version) !== original.version
        ? {
            scope: detail.workdraft_id + ':' + detail.revision,
            from: {
              source_id: original.source,
              entry: original.entry,
              version: Number(original.version),
              digest: original.digest,
            },
            to: program,
            load: loadToolSamples(detail.method_id, detail.revision),
          }
        : null,
    preview:
      stillBound &&
      selectedAvailable &&
      newer.find((item) => hashKey([item]) === hashKey([selectedProgram])),
    upgrades:
      stillBound &&
      selectedProgram?.source === original.source &&
      selectedProgram.version === original.version
        ? linked.length > 1
          ? linked
          : upgrades
        : [],
    original,
    canSave:
      selectedAvailable &&
      sourcesQuery.isSuccess &&
      !sourcesQuery.isFetching &&
      (!selectedProgram ||
        (programReady &&
          !!procedure?.inputs &&
          validExtraction(procedure.inputs, procedure.program_extraction, program.caller_limit) &&
          !interfaceQuery.isFetching)),
  }
}

export function ToolResourcePicker({
  resource,
  procedure,
  setProcedure,
  raw,
}: {
  resource: ReturnType<typeof useToolResource>
  procedure: Partial<Direct> | null
  setProcedure: (procedure: Direct) => void
  raw: { purpose?: string; title?: string; expected_deliverables?: DraftOutput[] }
}) {
  const t = useTranslations('studio')
  const {
    sourcesQuery,
    interfaceQuery,
    sourceList,
    selectedSource,
    setSelectedSource,
    setAppliedContract,
    selectedAvailable,
    selectedProgram,
    program,
    programReady,
  } = resource
  const lookup = selectedSource?.browser ?? selectedSource?.local
  const lookupTitle =
    lookup?.location === 'local_browser'
      ? t('localPage')
      : lookup?.location === 'local_desktop'
        ? t('localApp')
        : t('browserLookup')

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('toolSourceTitle')}</h3>
        <CrossAppLink to="knowbench.methods" className="text-sm underline">
          {t('openCenter')}
        </CrossAppLink>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={sourcesQuery.isFetching || interfaceQuery.isFetching}
          onClick={async () => {
            const refreshed = await sourcesQuery.refetch()
            if (
              selectedProgram &&
              refreshed.isSuccess &&
              isAvailable(refreshed.data.items, selectedProgram)
            )
              await interfaceQuery.refetch()
          }}
        >
          {t('refreshSources')}
        </Button>
      </div>
      {sourcesQuery.isError && <p role="alert">{t('resourcesFailed')}</p>}
      {resource.expiredLink && <p role="alert">{t('programLinkChanged')}</p>}
      {resource.chooseEntry && <p>{t('chooseEntry')}</p>}
      {resource.upgrades.map((item) => (
        <Button
          key={hashKey([item])}
          type="button"
          variant="outline"
          className="min-h-11 max-w-full [overflow-wrap:anywhere] whitespace-normal"
          disabled={sourcesQuery.isFetching}
          onClick={() => setSelectedSource(item)}
        >
          {t('newerProgram', { version: item.version })}
          {resource.upgrades.length > 1 && ' · ' + item.entry}
        </Button>
      ))}
      {resource.preview && resource.original && (
        <div className="space-y-2 rounded border p-3 text-sm">
          <p role="status">
            {t('previewProgram', {
              bound: resource.original.version,
              candidate: resource.preview.version,
            })}
          </p>
          <Button
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => setSelectedSource(resource.original ?? null)}
          >
            {t('leavePreview')}
          </Button>
        </div>
      )}
      <label className="block text-sm">
        {t('selectBoundSource')}
        <select
          className="bg-background mt-1 w-full max-w-full min-w-0 rounded-md border px-3 py-2 text-sm"
          disabled={sourcesQuery.isError || sourcesQuery.isFetching}
          value={
            selectedSource
              ? JSON.stringify(
                  sourceList?.items.find((item) => hashKey([item]) === hashKey([selectedSource])) ??
                    selectedSource,
                )
              : ''
          }
          onChange={(e) => {
            const picked =
              sourceList?.items.find((s) => JSON.stringify(s) === e.target.value) ?? null
            setSelectedSource(picked)
            if (picked && picked.kind !== 'registered_script') {
              setAppliedContract(null)
              const instruction = picked.kind === 'skill_instruction'
              const reuse = procedure?.implementation?.kind !== 'registered_script'
              const scope = picked.browser ?? picked.local
              setProcedure({
                kind: 'direct',
                instructions:
                  procedure?.instructions || raw.purpose?.trim() || raw.title || picked.entry,
                stop_conditions: procedure?.stop_conditions ?? [t('programReview.invalidInput')],
                human_role: 'not_required',
                ai_role: instruction ? 'executor' : 'not_required',
                max_model_turns: instruction ? 1 : 0,
                inputs: (reuse ? procedure?.inputs : null) ?? {
                  [scope?.sends ?? 'query']: {
                    description: scope?.input_label ?? '输入参数',
                    schema: { type: 'string' },
                    required: true,
                    meaning: { domain_id: 'core.text.question', vocab_version: '1' },
                    on_missing: 'fail',
                  },
                },
                outputs:
                  (reuse ? procedure?.outputs : null) ??
                  Object.fromEntries(
                    (raw.expected_deliverables ?? []).map((d) => [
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
                s.license_basis === 'pending' && t('licensePending'),
                s.kind === 'registered_script' &&
                  s.license_basis !== 'pending' &&
                  t(s.license_basis === 'owner' ? 'ownProgram' : 'platformProgram'),
                sourceList?.labels[i] &&
                  'recommended' in sourceList.labels[i] &&
                  sourceList.labels[i].recommended &&
                  t('recommendedVersion'),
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
      {sourceList?.items.some((item) => item.license_basis === 'pending') && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('licensePendingHint')}
        </p>
      )}
      {selectedProgram && selectedAvailable && selectedProgram.license_basis !== 'owner' && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('platformReference')}
        </p>
      )}
      {selectedProgram && selectedAvailable && interfaceQuery.isFetching && (
        <p role="status">{t('programReview.loading')}</p>
      )}
      {selectedProgram && selectedAvailable && interfaceQuery.isError && (
        <p role="alert">{t('programReview.failed')}</p>
      )}
      {resource.samples && (
        <EditorMessages>
          <ProgramSamples {...resource.samples} />
        </EditorMessages>
      )}
      {selectedProgram && program && (
        <ToolProgramReview
          key={hashKey([selectedProgram, program.contract_digest])}
          program={program}
          current={procedure}
          applied={programReady}
          onApply={(fields, plan) => {
            if (!program.program_access) return
            setSelectedSource(selectedProgram)
            setAppliedContract(hashKey([program.contract_digest, program.program_access]))
            setProcedure({
              kind: 'direct',
              instructions: procedure?.instructions || raw.purpose?.trim() || program.purpose,
              stop_conditions: procedure?.stop_conditions ?? [t('programReview.invalidInput')],
              human_role: 'not_required',
              ai_role: plan ? 'executor' : 'not_required',
              max_model_turns: plan ? 1 : 0,
              ...(plan ? { program_extraction: plan } : {}),
              ...fields,
              implementation: {
                kind: selectedProgram.kind,
                source: program.source_id,
                version: String(program.version),
                digest: program.digest,
                entry: program.entry,
                requirement_ids: [program.program_access.requirement_id],
              },
            })
          }}
        />
      )}
      {selectedProgram &&
        program &&
        programReady &&
        procedure?.kind === 'direct' &&
        procedure.inputs && (
          <ProgramExecutor
            callerLimit={program.caller_limit}
            inputs={procedure.inputs}
            plan={procedure.program_extraction}
            onChange={(plan) =>
              setProcedure({
                ...(procedure as Direct),
                program_extraction: plan,
                ai_role: plan ? 'executor' : 'not_required',
                max_model_turns: plan ? 1 : 0,
              })
            }
          />
        )}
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
              format: t(
                typeof lookup.format === 'object'
                  ? 'browserManifest'
                  : lookup.format === 'date'
                    ? 'browserDate'
                    : 'browserDecimal',
              ),
            })}
          </p>
          {typeof lookup.format === 'object' && (
            <p className="[overflow-wrap:anywhere]">
              {t('path' in lookup.format ? 'manifestControls' : 'localManifest', {
                ...('path' in lookup.format ? { path: lookup.format.path } : {}),
                version: lookup.format.version_label,
                size: lookup.format.bytes_label,
                digest: lookup.format.sha256_label,
              })}
            </p>
          )}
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
    </>
  )
}
