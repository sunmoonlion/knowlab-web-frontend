import { hashKey } from '@tanstack/react-query'
import {
  programExtractionSchema,
  type ProgramExtraction,
  type ToolProgram,
} from '@/contracts/formal-methods'

export type Suggested = NonNullable<ToolProgram['suggested']>
export type Current = Partial<Suggested> & {
  program_extraction?: ProgramExtraction
  implementation?: {
    kind?: string
    source?: string
    version?: string
    entry?: string
    digest?: string
    requirement_ids?: string[]
  }
}

type Inputs = Suggested['inputs']

export function samePort(previous: Inputs[string] | undefined, next: Inputs[string]) {
  return (
    !!previous &&
    previous.required === next.required &&
    hashKey([previous.schema]) === hashKey([next.schema])
  )
}

function samePorts(current: Inputs | undefined, next: Inputs) {
  return (
    !!current &&
    Object.keys(current).length === Object.keys(next).length &&
    Object.entries(next).every(
      ([name, slot]) => Object.hasOwn(current, name) && samePort(current[name], slot),
    )
  )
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

export function eligible(slot: Inputs[string] | undefined) {
  return (
    !!slot &&
    (!slot.source_policy ||
      (slot.source_policy.mode === 'any' && !slot.source_policy.allowed_method_ids?.length)) &&
    ['string', 'integer', 'number', 'boolean'].includes(String(slot.schema.type))
  )
}

export function supportedCaller(
  limit: ToolProgram['caller_limit'] | undefined,
  plan?: ProgramExtraction,
) {
  return !limit || limit === (plan ? 'codex' : 'runtime')
}

export function validExtraction(
  inputs: Inputs,
  plan?: ProgramExtraction,
  limit?: ToolProgram['caller_limit'],
) {
  if (!supportedCaller(limit, plan)) return false
  return (
    !plan ||
    (programExtractionSchema.safeParse(plan).success &&
      Object.keys(plan.anchors).every((key) => Object.hasOwn(inputs, key) && eligible(inputs[key])))
  )
}

// Labels are authored for specific input slots. A name alone does not
// establish the same meaning, schema, provenance or permission to infer.
export function reviewExtraction(current: Current | null, inputs: Inputs, related: boolean) {
  const original = current?.program_extraction
  if (!original) return undefined
  const anchors: Record<string, string> = Object.create(null)
  const removed: string[] = []
  for (const [name, label] of Object.entries(original.anchors)) {
    const before =
      current?.inputs && Object.hasOwn(current.inputs, name) ? current.inputs[name] : undefined
    const after = Object.hasOwn(inputs, name) ? inputs[name] : undefined
    if (
      related &&
      eligible(before) &&
      after &&
      eligible(after) &&
      samePort(before, after) &&
      hashKey([before?.meaning]) === hashKey([after.meaning])
    ) {
      anchors[name] = label
    } else removed.push(name)
  }
  // Keep an empty selection in Codex mode. The author must choose new
  // labels or explicitly choose direct execution before saving.
  return { plan: { anchors }, removed }
}
