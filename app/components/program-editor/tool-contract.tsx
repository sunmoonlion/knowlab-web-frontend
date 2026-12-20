'use client'

import { useTranslations } from 'next-intl'
import type { MethodDraftDetail } from '@/lib/knowbots/method-drafts'
import type { FormalDefinition } from '@/contracts/formal-methods'
import { programFields } from './shared/use-program-draft'

type Direct = Extract<FormalDefinition['procedure'], { kind: 'direct' }>
export function currentTool(detail: MethodDraftDetail): Direct | null {
  const draft = detail.draft_contract.procedure
  return draft?.kind === 'direct' &&
    !detail.projection.unconfirmed_paths.includes('element:procedure')
    ? draft
    : null
}

export function presetFields(detail: MethodDraftDetail) {
  const fields = programFields()
  const {
    draft_contract: raw,
    projection: { unconfirmed_paths: missing },
  } = detail
  for (const [field, key, limit] of [
    ['name', 'title', 200],
    ['purpose', 'purpose', 1000],
  ] as const) {
    const value = raw[key]
    if (
      typeof value === 'string' &&
      value.trim() &&
      value.length <= limit &&
      !missing.some((p) => p.endsWith(':' + key) || p.endsWith('.' + key))
    ) {
      fields[field] = value
      fields.manual.push(field)
    }
  }
  const previous = currentTool(detail)
  if (previous) {
    for (const [field, slots] of [
      ['input_schema', previous.inputs],
      ['output_schema', previous.outputs],
    ] as const) {
      const entries = Object.entries(slots)
      fields[field] = JSON.stringify(
        {
          type: 'object',
          properties: Object.fromEntries(entries.map(([name, slot]) => [name, slot.schema])),
          required: entries.filter(([, slot]) => slot.required).map(([name]) => name),
          additionalProperties: false,
        },
        null,
        2,
      )
      fields.manual.push(field)
    }
  }
  return fields
}

export function ToolContext({ detail }: { detail: MethodDraftDetail }) {
  const t = useTranslations('toolCandidate')
  const previous = currentTool(detail)
  const deliveries = detail.draft_contract.expected_deliverables ?? []
  return (
    <section className="min-w-0 space-y-2 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
      <h3 className="font-semibold">
        {detail.draft_contract.title} · {t('revision', { revision: detail.revision })}
      </h3>
      <p>{detail.draft_contract.purpose}</p>
      <p>
        {t('delivery')} ·{' '}
        {deliveries.map((v: { summary: string }) => v.summary).join(' / ') || t('empty')}
      </p>
      <p>
        {t('callers')} · {detail.allowed_callers.map((k) => t(k)).join(' / ') || t('empty')}
      </p>
      {!!detail.projection.unconfirmed_paths.length && (
        <p>
          {t('unconfirmed')} · {detail.projection.unconfirmed_paths.join(' / ')}
        </p>
      )}
      {previous && (
        <>
          <p>
            {t('previous')} · {previous.implementation.entry} · v{previous.implementation.version}
          </p>
          <details>
            <summary className="cursor-pointer">{t('scope')}</summary>
            <pre className="max-h-60 overflow-auto text-xs whitespace-pre-wrap">
              {JSON.stringify(
                {
                  inputs: previous.inputs,
                  outputs: previous.outputs,
                  requirements: previous.implementation.requirement_ids,
                  delivery: deliveries,
                },
                null,
                2,
              )}
            </pre>
          </details>
        </>
      )}
    </section>
  )
}
