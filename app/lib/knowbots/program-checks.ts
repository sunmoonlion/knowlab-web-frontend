import { z } from 'zod'
import { formalExecutionResultSchema } from '@/contracts/formal-method-execution'
import { formalValidationSchema } from '@/contracts/formal-methods'
import { requestJson } from '@/lib/common/api-client'
import { KnowbotContractError } from './client'
import { parseFormalReply } from './formal-methods'
import { getFormalExecution } from './formal-method-execution'
import type { MethodDraftDetail } from './method-drafts'

const execution = formalExecutionResultSchema.shape
const trialCase = z
  .strictObject({
    case_id: execution.cases.element.shape.case_id,
    caller: z.enum(['host', 'model']),
    repetitions: z.int().min(1).max(10),
    minimum_passes: z.int().min(1).max(10),
  })
  .refine((c) => c.minimum_passes <= c.repetitions)

const record = z
  .strictObject({
    run_id: z.uuid(),
    revision: z.int().positive(),
    source_id: z.uuid(),
    version: z.int().positive(),
    submitted_at: z.iso.datetime({ offset: true }),
    matches: z.boolean(),
    status: formalValidationSchema.shape.status,
    checks: formalValidationSchema.shape.missing_checks,
    missing: formalValidationSchema.shape.missing_checks,
    uncovered: z.int().min(0).max(30),
    suite: execution.suite.nullable(),
    request_digest: execution.request_digest.nullable(),
    cases: z.array(trialCase).max(50),
  })
  .refine(
    (r) =>
      !!r.suite === !!r.request_digest &&
      !!r.suite === !!r.cases.length &&
      (r.status === 'passed'
        ? !!r.suite && r.checks.length > 0 && !r.missing.length
        : !r.checks.length) &&
      r.cases.reduce((n, c) => n + c.repetitions, 0) <= 50 &&
      new Set(r.cases.map((c) => c.case_id)).size === r.cases.length,
  )
export type ProgramCheck = z.infer<typeof record>

const page = z.strictObject({
  method_id: z.uuid(),
  workdraft_id: z.uuid(),
  request_id: z.uuid(),
  revision: z.int().positive(),
  rows: z.array(record).max(8),
  after: z.uuid().nullable(),
})

export async function programChecks(detail: MethodDraftDetail, after: string | null) {
  const params = new URLSearchParams({ revision: String(detail.revision) })
  if (after) params.set('after', after)
  const result = parseFormalReply(
    page,
    await requestJson(
      '/api/web/v1/method-drafts/' +
        encodeURIComponent(detail.method_id) +
        '/program-checks?' +
        params,
    ),
  )
  if (
    result.method_id !== detail.method_id ||
    result.workdraft_id !== detail.workdraft_id ||
    result.request_id !== detail.request_id ||
    result.revision !== detail.revision ||
    (result.after && (result.rows.length !== 8 || result.after !== result.rows.at(-1)?.run_id)) ||
    new Set(result.rows.map((r) => r.run_id)).size !== result.rows.length ||
    result.rows.some(
      (r) =>
        r.revision > result.revision ||
        r.run_id === after ||
        (r.matches &&
          (r.revision !== result.revision ||
            r.source_id !== detail.source?.source ||
            String(r.version) !== detail.source.version)),
    )
  )
    throw new KnowbotContractError()
  return result
}

export async function readProgramTrial(detail: MethodDraftDetail, row: ProgramCheck) {
  if (!row.suite || !detail.request_id) throw new KnowbotContractError()
  const result = await getFormalExecution(detail.method_id, {
    request_id: detail.request_id,
    run_id: row.run_id,
    revision: row.revision,
  })
  if (
    result.request_digest !== row.request_digest ||
    result.suite.suite_id !== row.suite.suite_id ||
    result.suite.version !== row.suite.version ||
    result.suite.digest !== row.suite.digest ||
    result.cases.some(
      (item) =>
        !row.cases.some(
          (c) =>
            c.case_id === item.case_id &&
            item.repetition <= c.repetitions &&
            (item.caller ?? 'host') === c.caller,
        ),
    ) ||
    (result.admission.receipt && result.admission.receipt.workdraft_id !== detail.workdraft_id)
  )
    throw new KnowbotContractError()
  // Keep the historical view separate from the live command and approval UI.
  return {
    status: result.status,
    cases: result.cases.map(({ case_id, repetition, status }) => ({ case_id, repetition, status })),
  }
}
