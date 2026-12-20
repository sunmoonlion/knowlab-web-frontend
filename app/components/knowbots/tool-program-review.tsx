'use client'

import { hashKey } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { Button } from '@/components/ui/button'
import type { ToolProgram } from '@/contracts/formal-methods'
import { ProgramAccess } from './program-executor'

type Suggested = NonNullable<ToolProgram['suggested']>
type Current = Partial<Suggested> & {
  implementation?: {
    kind?: string
    source?: string
    version?: string
    entry?: string
    digest?: string
    requirement_ids?: string[]
  }
}

function samePorts(current: Suggested['inputs'] | undefined, next: Suggested['inputs']) {
  const shape = (ports: Suggested['inputs']) =>
    Object.fromEntries(
      Object.entries(ports).map(([name, spec]) => [name, [spec.required, spec.schema]]),
    )
  return current !== undefined && hashKey([shape(current)]) === hashKey([shape(next)])
}

export function matchesProgram(current: Current | null, program: ToolProgram) {
  const ref = current?.implementation
  return (
    !!program.suggested &&
    ref?.kind === 'registered_script' &&
    ref.requirement_ids?.length === 1 &&
    ref.requirement_ids[0] === program.program_access?.requirement_id &&
    ref.source === program.source_id &&
    ref.version === String(program.version) &&
    ref.digest === program.digest &&
    ref.entry === program.entry &&
    samePorts(current?.inputs, program.suggested.inputs) &&
    samePorts(current?.outputs, program.suggested.outputs)
  )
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
  onApply: (fields: Suggested) => void
}) {
  const t = useTranslations('studio.programReview')
  const fields = program.suggested
  return (
    <section
      className="min-w-0 space-y-3 rounded-lg border p-3 text-sm break-words"
      aria-label={t('heading')}
    >
      <h4 className="font-semibold">
        {program.name} · v{program.version}
      </h4>
      <ProgramAccess access={program.program_access} />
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
          <Button type="button" variant="outline" onClick={() => onApply(fields)}>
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
          {!applied && current?.[group] && (
            <p className="text-muted-foreground break-all">
              {t('current', { names: Object.keys(current[group]).join(', ') || t('empty') })}
            </p>
          )}
          {Object.keys(fields[group]).length === 0 && <p>{t('empty')}</p>}
          <ul className="divide-y">
            {Object.entries(fields[group]).map(([name, slot]) => (
              <li key={name} className="py-2">
                <p className="break-all">
                  <strong>{name}</strong> · {t(slot.required ? 'required' : 'optional')}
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
