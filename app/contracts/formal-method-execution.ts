import { z } from 'zod'
import { originalRef, programFileReceipt, programFile } from '@/lib/program-editor/originals'
import {
  reviewComparisonSchema,
  formalValidationSchema,
  receiptCoversCallers,
  type FormalDraft,
} from './formal-methods'

const digest = z.string().regex(/^sha256:[a-f0-9]{64}$/)
const caseId = z.string().regex(/^[A-Za-z0-9_-]{1,48}$/)
const pointer = z
  .string()
  .max(512)
  .regex(/^(?:\/(?:[^~/]|~[01])*)*$/)
const rejection = z.enum(['authorization_denied', 'approval_denied', 'input_invalid'])
const state = z.enum(['pending', 'running', 'waiting', 'passed', 'failed', 'cancelled'])

export class UnsafeTrialInteger extends Error {}

export function parseTrialJson(source: string) {
  return JSON.parse(source, (_key, value: unknown) => {
    if (
      typeof value === 'number' &&
      (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
    ) {
      throw new UnsafeTrialInteger()
    }
    return value
  })
}

export function boundedExecutionJson(value: unknown): boolean {
  try {
    const visit = (item: unknown, depth: number): boolean =>
      depth <= 32 &&
      (item === null ||
        typeof item !== 'object' ||
        Object.values(item).every((v) => visit(v, depth + 1)))
    return visit(value, 0) && new TextEncoder().encode(JSON.stringify(value)).length <= 64000
  } catch {
    return false
  }
}

export const formalAssertionSchema = z.discriminatedUnion('kind', [
  z
    .object({ kind: z.literal('equals'), pointer, value: z.json().refine(boundedExecutionJson) })
    .strict(),
  z
    .object({
      kind: z.literal('approx'),
      pointer,
      value: z.number(),
      absolute_tolerance: z.number().min(0),
    })
    .strict(),
  z.object({ kind: z.literal('contains'), pointer, value: z.string().min(1).max(20000) }).strict(),
])
export const formalExecutionCaseSchema = z
  .object({
    case_id: caseId,
    covers_promises: z
      .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/))
      .max(30)
      .optional(),
    caller: z.enum(['host', 'model']).optional(),
    input: z
      .object({
        values: z
          .record(z.string(), z.json())
          .refine((v) => Object.keys(v).length <= 100 && boundedExecutionJson(v)),
        program_excerpt: z
          .strictObject({
            reference: z
              .string()
              .min(1)
              .max(160)
              .regex(/^[^\p{Cc}]+$/u)
              .regex(/\S/),
            text: z
              .string()
              .min(1)
              .max(16000)
              .regex(/\S/)
              .refine((v) => !v.includes('\0')),
          })
          .optional(),
        model_prompt: z.string().min(1).max(4000).nullable().optional(),
      })
      .strict(),
    repetitions: z.number().int().min(1).max(10),
    minimum_passes: z.number().int().min(1).max(10),
    expected: z
      .object({
        outcome: z.enum(['succeeded', 'rejected']),
        rejection_code: rejection.nullable().default(null),
        assertions: z.array(formalAssertionSchema).max(64),
      })
      .strict()
      .refine((v) =>
        v.outcome === 'succeeded'
          ? v.rejection_code === null && v.assertions.length > 0
          : v.rejection_code !== null && v.assertions.length === 0,
      ),
  })
  .strict()
  .refine((v) => v.minimum_passes <= v.repetitions)
  .refine((v) => !v.input.program_excerpt || v.caller !== 'model')
  .refine((v) => (v.caller === 'model') === (v.input.model_prompt != null))
  .refine((v) => v.input.model_prompt == null || /\S/.test(v.input.model_prompt))
  .refine(
    (v) =>
      (v.caller !== 'model' && !v.input.program_excerpt) ||
      v.expected.outcome !== 'rejected' ||
      v.expected.rejection_code === 'approval_denied',
  )
export const formalSuiteInputSchema = z
  .object({
    suite_id: z.uuid(),
    version: z.number().int().min(1),
    cases: z.array(formalExecutionCaseSchema).min(1).max(50),
  })
  .strict()
  .refine(
    (v) =>
      new Set(v.cases.map((c) => c.case_id)).size === v.cases.length &&
      v.cases.reduce((n, c) => n + c.repetitions, 0) <= 50 &&
      v.cases.some((c) => c.expected.outcome === 'succeeded') &&
      new TextEncoder().encode(JSON.stringify(v)).length <= 1000000,
  )
export const formalExecutionSpecSchema = z
  .object({
    suite: formalSuiteInputSchema,
    originals: z
      .array(
        z.strictObject({
          case_id: caseId,
          repetition: z.int().min(1).max(10),
          files: z.array(originalRef).min(1).max(7),
        }),
      )
      .max(50)
      .optional(),
    runner: z
      .object({
        kind: z.literal('user'),
        environment_id: z.uuid(),
        workspace_root: z.string().min(1).max(1024),
      })
      .strict(),
    budget: z
      .object({
        limit: z.string().regex(/^[0-9]{1,6}(\.[0-9]{1,2})?$/),
        currency: z.literal('CNY'),
      })
      .strict(),
    timeout_seconds: z.number().int().min(60).max(86400),
    max_wait_seconds: z.number().int().min(60).max(604800),
    model_probe: z
      .object({ max_turns: z.literal(1), max_method_calls: z.literal(1) })
      .strict()
      .nullable()
      .optional(),
  })
  .strict()
  .refine(
    (v) =>
      v.suite.cases.some((c) => c.caller === 'model' || c.input.program_excerpt) ===
      (v.model_probe != null),
  )
  .refine((v) => {
    const files = new Set<string>()
    const runs = new Set<string>()
    return (v.originals ?? []).every((row) => {
      const key = row.case_id + ':' + row.repetition
      if (
        runs.has(key) ||
        !v.suite.cases.some(
          (c) =>
            c.case_id === row.case_id && c.caller !== 'model' && row.repetition <= c.repetitions,
        )
      )
        return false
      runs.add(key)
      for (const f of row.files) {
        if (files.has(f.call_id)) return false
        files.add(f.call_id)
      }
      return true
    })
  })
const duty = z.enum(['executor', 'reviewer'])
const name = z.string().min(1).max(512)
const cost = z
  .string()
  .regex(/^[0-9]+(?:\.[0-9]+)?$/)
  .nullable()
const origin = z.enum(['default', 'personal', 'task'])
const choices = z.partialRecord(duty, z.strictObject({ credential_id: z.uuid(), model: name }))
const option = z
  .strictObject({
    credential_id: z.uuid().nullable(),
    provider: name,
    model: name,
    revision: z.number().int().positive().nullable(),
    connection_name: name.nullable(),
    maximum: cost,
    currency: z.literal('CNY'),
    destination: z.string().max(4096).nullable(),
    price_as_of: name.nullable(),
    family: name.nullable(),
  })
  .refine(
    (v) =>
      (v.credential_id === null) === (v.revision === null) &&
      (v.connection_name === null) === (v.revision === null),
  )
const role = option.safeExtend({ role_version: name, source: origin, policy: digest })
const models = z.strictObject({
  basis: digest,
  sandbox_id: z.uuid(),
  roles: z.partialRecord(duty, role).refine((r) => !!r.executor),
})
const row = z.strictObject({
  role: duty,
  role_version: name,
  options: z.array(option),
  selected: option.nullable(),
  inherited: option.nullable(),
  inherited_source: z.enum(['default', 'personal']),
  source: origin.nullable(),
  issue: name.nullable(),
})
export const trialModelPreviewSchema = z
  .strictObject({
    request_digest: digest,
    rows: z.array(row).max(2),
    approval: models.nullable(),
    issues: z.array(name),
    maximum: cost,
  })
  .refine((v) => {
    if (
      new Set(v.rows.map((r) => r.role)).size !== v.rows.length ||
      !!v.approval !== (!!v.rows.length && !v.issues.length)
    )
      return false
    const approved = v.approval
    if (!approved) return true
    return (
      Object.keys(approved.roles).length === v.rows.length &&
      v.rows.every((r) => {
        const item = approved.roles[r.role]
        return (
          !!item &&
          !r.issue &&
          !!r.selected &&
          item.source === r.source &&
          item.role_version === r.role_version &&
          (Object.keys(r.selected) as (keyof typeof r.selected)[]).every(
            (k) => item[k] === r.selected?.[k],
          )
        )
      })
    )
  })
export type TrialModelPreview = z.infer<typeof trialModelPreviewSchema>
export type TrialChoices = z.infer<typeof choices>
export const formalExecutionCommandSchema = z
  .object({
    request_id: z.uuid(),
    revision: z.number().int().min(1),
    run_id: z.uuid(),
    execution: formalExecutionSpecSchema,
    selection: z.strictObject({ basis: digest, choices }).optional(),
  })
  .strict()
export const trialReviewSchema = formalExecutionCommandSchema
  .omit({ selection: true })
  .extend({ choices })
export const formalFrozenSuiteSchema = formalSuiteInputSchema.safeExtend({ digest })
const suiteRef = z.object({ suite_id: z.uuid(), version: z.number().int().min(1), digest }).strict()
export const formalExecutionActionSchema = z
  .object({
    call_id: z.uuid(),
    case_id: caseId,
    repetition: z.number().int().min(1).max(10),
    interaction_id: z.uuid(),
    approval_kind: z.literal('business'),
    target_state_version: z.number().int().nonnegative(),
    decisions: z
      .array(z.enum(['accept', 'decline']))
      .min(1)
      .max(2),
    token: z.string().min(1).max(256),
    subject_digest: z.string().min(1).max(128),
    expires_at: z.iso.datetime({ offset: true }),
    title: z.string().max(200),
    question: z.string().max(2000),
    subject: z.record(z.string(), z.json()),
  })
  .strict()
  .refine(
    (action) =>
      action.subject.approval_kind === action.approval_kind &&
      action.subject.capability_call_id === action.call_id &&
      action.subject.native_binding == null &&
      action.subject.request_id == null &&
      new Set(action.decisions).size === action.decisions.length,
  )
const slotName = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
const branchArtifact = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive(),
    digest: z.string().regex(/^[a-f0-9]{64}$/),
    content_digest: digest,
    output_names: z.array(slotName).max(100),
  })
  .strict()
const partialReport = z
  .object({
    scope_digest: digest,
    received: z.array(slotName),
    steps: z
      .array(
        z
          .object({
            step: slotName,
            depends_on: z.array(slotName),
            detail: z.string().max(2000),
            state: z.enum(['accepted', 'failed', 'cancelled', 'unknown', 'not_run', 'unverified']),
            artifact: branchArtifact.nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
    missing_promises: z.record(
      slotName,
      z.object({ description: z.string(), missing_outputs: z.array(slotName) }).strict(),
    ),
  })
  .strict()
export const reviewCriteriaSchema = z
  .object({
    comparison: reviewComparisonSchema.optional(),
    outputs: z.array(slotName).min(1).max(100),
    assertions: z.array(formalAssertionSchema).min(1).max(64),
    reviewer: z.enum(['isolated_reviewer', 'different_model_family']),
  })
  .strict()
  .refine((c) => !c.comparison || !c.outputs.includes(c.comparison.assessment_output))
const branchReviewSchema = z
  .object({
    criteria: reviewCriteriaSchema,
    deferred: z
      .object({
        assessment_output: slotName,
        assessment_digest: digest,
        opens_after: z.literal('independent_findings_sealed'),
        unresolved_to: z.literal('task_owner'),
      })
      .strict()
      .optional(),
    checks: z
      .array(
        z
          .object({
            index: z.number().int().nonnegative(),
            passed: z.boolean(),
            detail: z.string(),
          })
          .strict(),
      )
      .min(1)
      .max(64),
    status: z.enum(['v0_failed', 'awaiting_isolation']),
    handoff: z.record(slotName, digest),
    digest,
  })
  .strict()
  .refine(
    (r) =>
      (r.criteria.comparison && r.status === 'awaiting_isolation'
        ? r.deferred?.assessment_output === r.criteria.comparison.assessment_output
        : !r.deferred) &&
      r.checks.length === r.criteria.assertions.length &&
      r.checks.every((c, i) => c.index === i) &&
      (r.status === 'awaiting_isolation'
        ? r.checks.every((c) => c.passed) &&
          Object.keys(r.handoff).length === r.criteria.outputs.length &&
          r.criteria.outputs.every((k) => Object.hasOwn(r.handoff, k))
        : r.checks.some((c) => !c.passed) && !Object.keys(r.handoff).length),
  )
export type ReviewCriteria = z.infer<typeof reviewCriteriaSchema>
export const branchDeliverySchema = z
  .object({
    method_id: z.uuid(),
    request_id: z.uuid(),
    run_id: z.uuid(),
    case_id: caseId,
    repetition: z.number().int().min(1).max(10),
    step: slotName,
    scope_digest: digest,
    review: branchReviewSchema.optional(),
    received_at: z.iso.datetime({ offset: true }),
    artifact: branchArtifact,
    outputs: z.record(slotName, z.json()).refine(boundedExecutionJson),
  })
  .strict()

const charge = cost.unwrap().max(64)

// Do not round money via JavaScript Number when checking an original receipt.
function matchesTotal(program: string, model: string, spent: string) {
  const amounts = [program, model, spent]
  if (amounts.some((value) => !charge.safeParse(value).success)) return false
  const parts = amounts.map((value) => value.split('.'))
  const width = Math.max(...parts.map(([, fraction]) => fraction?.length ?? 0))
  const [a, b, total] = parts.map(([whole, fraction = '']) =>
    BigInt(whole + fraction.padEnd(width, '0')),
  )
  return a + b === total
}

export const formalExecutionResultSchema = z
  .object({
    contract: z.literal('knowlab/formal-method-execution/v1'),
    run_id: z.uuid(),
    request_id: z.uuid(),
    method_id: z.uuid(),
    request_digest: digest,
    models: models.optional(),
    suite: suiteRef,
    status: state,
    admission: formalValidationSchema,
    cases: z
      .array(
        z
          .object({
            partial: partialReport.optional(),
            verified_steps: partialReport.optional(),
            case_id: caseId,
            caller: z.enum(['host', 'model']).optional(),
            program_files: z.array(programFileReceipt).min(1).max(7).optional(),
            program_trace: z
              .strictObject({
                executor: z.enum(['runtime', 'codex']),
                arguments_digest: digest,
                locked: z.array(z.string()).max(100),
                excerpt_digest: digest.optional(),
                lines: z.record(z.string(), z.int().min(1).max(16000)),
              })
              .refine((v) => {
                const keys = Object.keys(v.lines)
                return (
                  (v.executor === 'codex') === !!keys.length &&
                  !!keys.length === !!v.excerpt_digest &&
                  new Set([...v.locked, ...keys]).size === v.locked.length + keys.length
                )
              })
              .optional(),
            model_trace: z
              .object({
                thread_id: z.string().min(1).max(200),
                turn_id: z.string().min(1).max(200),
                tool_call_id: z.string().min(1).max(200),
                method_call_id: z.uuid(),
              })
              .strict()
              .nullable()
              .optional(),
            repetition: z.number().int().min(1).max(10),
            status: state,
            outcome: z.enum(['pending', 'succeeded', 'rejected', 'failed', 'unknown', 'cancelled']),
            rejection_code: rejection.nullable(),
            task_id: z.uuid().nullable(),
            attempt_id: z.uuid().nullable(),
            call_id: z.uuid().nullable(),
            assertions: z
              .array(
                z
                  .object({
                    index: z.number().int().min(0).max(63),
                    passed: z.boolean(),
                    detail: z.string().max(2000),
                  })
                  .strict(),
              )
              .max(64),
            detail: z.string().max(2000),
          })
          .strict()
          .refine((v) => !v.program_trace || v.caller !== 'model')
          .refine(
            (v) =>
              !v.program_files ||
              (v.task_id &&
                v.caller !== 'model' &&
                (v.outcome !== 'succeeded' ||
                  (v.program_trace &&
                    v.program_files.every((row) => row.program_received_at && row.cleared_at)))),
          )
          .refine(
            (v) =>
              v.caller === 'model' ||
              v.program_trace?.executor === 'codex' ||
              v.model_trace == null,
          )
          .refine(
            (v) =>
              (v.caller !== 'model' && v.program_trace?.executor !== 'codex') ||
              v.status !== 'passed' ||
              !!(v.model_trace && v.task_id && v.attempt_id && v.call_id),
          ),
      )
      .max(50),
    program_charges: z
      .strictObject({
        program: charge.nullable(),
        model: charge.nullable(),
        pending: z.boolean(),
      })
      .optional(),
    spent: charge,
    currency: z.literal('CNY'),
    actions: z.array(formalExecutionActionSchema).max(50),
  })
  .strict()
  .refine((v) => {
    if (
      v.admission.run_id !== v.run_id ||
      new Set(v.cases.map((c) => `${c.case_id}:${c.repetition}`)).size !== v.cases.length
    )
      return false
    if (
      (v.actions.length > 0 && !['running', 'waiting'].includes(v.status)) ||
      new Set(v.actions.map((a) => a.interaction_id)).size !== v.actions.length ||
      new Set(v.actions.map((a) => a.call_id)).size !== v.actions.length ||
      v.actions.some(
        (a) =>
          !v.cases.some(
            (c) =>
              c.status === 'waiting' &&
              c.case_id === a.case_id &&
              c.repetition === a.repetition &&
              c.call_id === a.call_id,
          ),
      )
    )
      return false
    const calls = v.cases.flatMap((c) => c.program_files?.map((f) => f.call_id) ?? [])
    if (new Set(calls).size !== calls.length) return false
    for (const a of v.actions) {
      const step = v.cases.find((c) => c.case_id === a.case_id && c.repetition === a.repetition)
      const files = step?.program_files ?? []
      if (files.length && !step?.program_trace) return false
      const preview = z
        .array(programFile)
        .max(7)
        .safeParse(a.subject.program_files ?? [])
      if (
        !preview.success ||
        preview.data.length !== files.length ||
        files.some(
          (f, i) =>
            f.cleared_at ||
            Object.entries(preview.data[i]).some(([k, val]) => f[k as keyof typeof f] !== val),
        )
      )
        return false
    }
    const charges = v.program_charges
    const traces = v.cases.flatMap((c) => c.program_trace ?? [])
    if (charges) {
      const extractionOnly =
        !traces.length &&
        v.status !== 'passed' &&
        v.models?.roles.executor &&
        !v.models.roles.reviewer &&
        v.cases.some((c) => c.task_id && c.attempt_id)
      if (
        !['passed', 'failed', 'cancelled'].includes(v.status) ||
        v.admission.status !== v.status ||
        v.cases.some((c) => c.caller === 'model') ||
        (!traces.length && !extractionOnly)
      )
        return false
      if (charges.program === null || charges.model === null) {
        if (
          v.status === 'passed' ||
          !charges.pending ||
          charges.program !== null ||
          charges.model !== null
        )
          return false
      } else if (
        !matchesTotal(charges.program, charges.model, v.spent) ||
        (!traces.length && /[1-9]/.test(charges.program)) ||
        (!extractionOnly &&
          !traces.some((t) => t.executor === 'codex') &&
          /[1-9]/.test(charges.model))
      )
        return false
    } else if (traces.length && ['passed', 'failed', 'cancelled'].includes(v.status)) return false
    const r = v.admission.receipt,
      e = r?.execution
    if (
      r &&
      (v.status !== 'passed' ||
        r.run_id !== v.run_id ||
        !e ||
        e.request_digest !== v.request_digest ||
        e.suite_id !== v.suite.suite_id ||
        e.suite_version !== v.suite.version ||
        e.suite_digest !== v.suite.digest ||
        r.request_id !== v.request_id ||
        r.method_id !== v.method_id)
    )
      return false
    const callers = [...new Set(v.cases.map((c) => c.caller ?? 'host'))]
    const positive = new Set(
      v.cases
        .filter((c) => c.status === 'passed' && c.outcome === 'succeeded')
        .map((c) => c.caller ?? 'host'),
    )
    return (
      v.status !== 'passed' ||
      (!!r &&
        receiptCoversCallers(r, callers) &&
        callers.every((caller) => positive.has(caller)) &&
        v.cases.length > 0 &&
        v.cases.every(
          (c) =>
            !['pending', 'unknown', 'cancelled'].includes(c.outcome) &&
            !['pending', 'running', 'waiting', 'cancelled'].includes(c.status),
        ))
    )
  })
export type FormalExecutionSpec = z.infer<typeof formalExecutionSpecSchema>
export type FormalExecutionResult = z.infer<typeof formalExecutionResultSchema>
export type FormalExecutionAction = z.infer<typeof formalExecutionActionSchema>

export function suiteCoversCallers(
  suite: z.infer<typeof formalSuiteInputSchema>,
  callers: FormalDraft['allowed_callers'],
) {
  return (
    suite.cases.every((c) => callers.includes(c.caller ?? 'host')) &&
    callers.every((caller) =>
      suite.cases.some(
        (c) => (c.caller ?? 'host') === caller && c.expected.outcome === 'succeeded',
      ),
    )
  )
}

export type BranchDelivery = z.infer<typeof branchDeliverySchema>
