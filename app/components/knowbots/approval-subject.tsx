'use client'

import { useTranslations } from 'next-intl'
import { z } from 'zod'
import { OriginalList } from '@/components/program-editor/shared/trial-originals'
import { EditorMessages } from '@/components/program-editor/host'
import { programFile } from '@/lib/program-editor/originals'
import { programAccessSchema } from '@/contracts/formal-methods'
import { TransferPreview } from './program-executor'

const program = z.object({
  connection: z.string().min(1),
  program_files: z.array(programFile).min(1).max(7).optional(),
  registered_source: z.object({
    kind: z.literal('registered_script'),
    version: z.string().min(1),
    entry: z.string().min(1),
  }),
  data_transfer: programAccessSchema.shape.data_transfer,
  arguments: z.record(z.string(), z.json()),
})

export function ApprovalSubject({ subject }: { subject: Record<string, unknown> }) {
  const t = useTranslations('formalExecution')
  const full = (
    <pre
      className="bg-muted max-h-96 overflow-auto rounded p-2 text-sm [overflow-wrap:anywhere] whitespace-pre-wrap"
      tabIndex={0}
    >
      {JSON.stringify(subject, null, 2)}
    </pre>
  )
  const result = program.safeParse(subject)
  if (!result.success) return full
  const { connection, registered_source: source, data_transfer, arguments: inputs } = result.data
  return (
    <div className="space-y-2 text-sm [overflow-wrap:anywhere]">
      <strong>
        {t('approveProgram', { name: connection, version: source.version, entry: source.entry })}
      </strong>
      <TransferPreview transfer={data_transfer} />
      {result.data.program_files && (
        <EditorMessages>
          <OriginalList items={result.data.program_files} />
        </EditorMessages>
      )}
      <dl className="divide-y">
        {Object.entries(inputs).map(([name, value]) => (
          <div key={name} className="flex flex-wrap items-baseline gap-x-3 py-2">
            <dt className="font-semibold">{name}</dt>
            <dd className="min-w-0 whitespace-pre-wrap">
              {typeof value === 'object' && value !== null ? t('structuredInput') : String(value)}
            </dd>
          </div>
        ))}
      </dl>
      <details>
        <summary className="min-h-11 cursor-pointer py-3">{t('allInputs')}</summary>
        {full}
      </details>
    </div>
  )
}
