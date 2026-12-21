'use client'

import { useState } from 'react'
import { hashKey } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { ProgramExtraction, ToolProgram } from '@/contracts/formal-methods'
import { ProgramAccess } from './program-executor'

import { reviewExtraction, samePort, type Current, type Suggested } from './program-wiring'

export function useExtractionReview(
  current: Current | null,
  fields: Suggested | null,
  related: boolean,
) {
  const [confirmed, confirm] = useState('')
  const review = fields && reviewExtraction(current, fields.inputs, related)
  const stamp = review?.removed.length
    ? hashKey([current?.program_extraction, fields?.inputs, review])
    : ''
  const required = !!stamp && confirmed !== stamp
  const t = useTranslations('studio.programReview')
  const kept = Object.keys(review?.plan.anchors ?? {})
  return {
    plan: review?.plan,
    required,
    notice: review && (
      <div className="space-y-1 [overflow-wrap:anywhere]">
        {!!kept.length && <p>{t('keepLabels', { names: kept.join(', ') })}</p>}
        {!!stamp && (
          <label className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={!required}
              onChange={(e) => confirm(e.target.checked ? stamp : '')}
            />
            {t('reviewLabels', { names: review.removed.join(', ') })}
          </label>
        )}
      </div>
    ),
  }
}

export function ToolProgramReview({
  program,
  current,
  applied,
  onApply,
}: {
  program: ToolProgram
  current: Current | null
  applied: boolean
  onApply: (fields: Suggested, plan?: ProgramExtraction) => void
}) {
  const t = useTranslations('studio.programReview')
  const fields = program.suggested
  const executor = useTranslations('programExecutor')
  const extraction = useExtractionReview(
    current,
    fields,
    current?.implementation?.source === program.source_id,
  )
  return (
    <section
      className="min-w-0 space-y-3 rounded-lg border p-3 text-sm break-words"
      aria-label={t('heading')}
    >
      <h4 className="font-semibold">
        {program.name} · v{program.version}
      </h4>
      <ProgramAccess access={program.program_access} />
      {program.caller_limit && !applied && (
        <p>{executor(program.caller_limit === 'codex' ? 'onlyCodex' : 'onlyRuntime')}</p>
      )}
      {!program.program_access && <p>{program.purpose}</p>}
      <p className="break-all">
        {t(program.kind)} · {program.entry} · Python {program.python}
      </p>
      {program.dependencies.length > 0 && (
        <p className="break-all">
          {t('dependencies')} · {program.dependencies.join(', ')}
        </p>
      )}
      {fields && <PortReview fields={fields} current={current} applied={applied} />}
      <details>
        <summary className="cursor-pointer">{t('details')}</summary>
        <p className="break-all">
          {t('sourceDigest')} · {program.digest}
        </p>
        <p className="break-all">
          {t('interfaceDigest')} · {program.contract_digest}
        </p>
        <pre className="max-h-64 overflow-auto text-xs break-all whitespace-pre-wrap">
          {JSON.stringify(
            { inputs: program.input_schema, outputs: program.output_schema },
            null,
            2,
          )}
        </pre>
      </details>
      {!fields ? (
        <p role="alert">{t('incompatible')}</p>
      ) : !program.program_access ? null : applied ? (
        <p role="status">{t('ready')}</p>
      ) : (
        <>
          <p>{t('review')}</p>
          {extraction.notice}
          <Button
            type="button"
            className="min-h-11"
            variant="outline"
            disabled={extraction.required}
            onClick={() => onApply(fields, extraction.plan)}
          >
            {t('apply')}
          </Button>
        </>
      )}
    </section>
  )
}

export function PortReview({
  fields,
  current,
  applied = false,
}: {
  fields: Suggested
  current: Current | null
  applied?: boolean
}) {
  const t = useTranslations('studio.programReview')
  return (
    <div className="grid min-w-0 gap-3 md:grid-cols-2">
      {(['inputs', 'outputs'] as const).map((group) => (
        <div key={group} className="min-w-0">
          <h5 className="font-medium">{t(group)}</h5>
          {!applied &&
            current?.[group] &&
            Object.keys(current[group]).some((name) => !Object.hasOwn(fields[group], name)) && (
              <p className="text-muted-foreground break-all">
                {t('removed', {
                  names: Object.keys(current[group])
                    .filter((name) => !Object.hasOwn(fields[group], name))
                    .join(', '),
                })}
              </p>
            )}
          {Object.keys(fields[group]).length === 0 && <p>{t('empty')}</p>}
          <ul className="divide-y">
            {Object.entries(fields[group]).map(([name, slot]) => (
              <li key={name} className="py-2">
                <p className="break-all">
                  <strong>{name}</strong> · {t(slot.required ? 'required' : 'optional')}
                  {!applied && current?.[group] && (
                    <>
                      {' '}
                      ·{' '}
                      {t(
                        !Object.hasOwn(current[group], name)
                          ? 'added'
                          : samePort(current[group][name], slot)
                            ? 'same'
                            : 'changed',
                      )}
                    </>
                  )}
                </p>
                {slot.description !== name && <p>{slot.description}</p>}
                <p>
                  {[slot.schema.type, slot.schema.format, slot.schema.unit]
                    .filter((item) => typeof item === 'string')
                    .join(' · ')}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  )
}
