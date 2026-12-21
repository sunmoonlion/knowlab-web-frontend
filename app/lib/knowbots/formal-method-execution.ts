import {
  formalExecutionResultSchema,
  trialReviewSchema,
  trialModelPreviewSchema,
  type TrialChoices,
  branchDeliverySchema,
  type BranchDelivery,
  type ReviewCriteria,
  formalExecutionCommandSchema,
  formalFrozenSuiteSchema,
  type FormalExecutionSpec,
  type FormalExecutionResult,
  type FormalExecutionAction,
} from '@/contracts/formal-method-execution'
import { requestJson } from '@/lib/common/api-client'
import { KnowbotContractError } from './client'
import { same } from './workdraft'
import { parseFormalReply, type ValidationCommand } from './formal-methods'

const path = (method: string) => `/api/web/v1/method-units/${encodeURIComponent(method)}/executions`
const runPath = (method: string, run: string) => `${path(method)}/${encodeURIComponent(run)}`
export type FormalExecutionCommand = ValidationCommand & {
  execution: FormalExecutionSpec
  selection?: { basis: string; choices: TrialChoices }
}

export async function reviewTrialModels(
  method: string,
  command: FormalExecutionCommand,
  choices: TrialChoices,
  csrfToken: string,
) {
  const body = trialReviewSchema.parse({ ...command, choices })
  const review = parseFormalReply(
    trialModelPreviewSchema,
    await requestJson(path(method) + '/model-review', { method: 'POST', csrfToken, body }),
  )
  if (review.approval) {
    const pins = review.approval.roles
    for (const role of ['executor', 'reviewer'] as const) {
      const requested = choices[role],
        pin = pins[role]
      if (
        !!requested !== (pin?.source === 'task') ||
        (requested &&
          (requested.model !== pin?.model || requested.credential_id !== pin.credential_id))
      )
        throw new KnowbotContractError()
    }
  }
  return review
}

export async function getFormalSuite(request: string, reference: FormalExecutionResult['suite']) {
  const suite = parseFormalReply(
    formalFrozenSuiteSchema,
    await requestJson(
      `/api/web/v1/knowbot-requests/${encodeURIComponent(request)}/formal-test-suites/${encodeURIComponent(reference.suite_id)}/versions/${reference.version}`,
    ),
  )
  if (
    suite.suite_id !== reference.suite_id ||
    suite.version !== reference.version ||
    suite.digest !== reference.digest
  )
    throw new KnowbotContractError()
  return suite
}

function checked(
  value: unknown,
  method: string,
  command: ValidationCommand,
  prior?: FormalExecutionResult,
) {
  const r = parseFormalReply(formalExecutionResultSchema, value)
  if (
    r.method_id !== method ||
    r.run_id !== command.run_id ||
    r.request_id !== command.request_id ||
    (r.admission.receipt && r.admission.receipt.revision !== command.revision) ||
    (prior &&
      (r.request_digest !== prior.request_digest ||
        !same(r.models ?? null, prior.models ?? null) ||
        JSON.stringify(r.suite) !== JSON.stringify(prior.suite) ||
        r.cases.some((c) =>
          prior.cases.some(
            (p) =>
              p.case_id === c.case_id &&
              p.repetition === c.repetition &&
              ((p.caller ?? 'host') !== (c.caller ?? 'host') ||
                (p.program_files &&
                  (p.program_files.length !== c.program_files?.length ||
                    p.program_files.some((file, i) => {
                      const now = c.program_files?.[i]
                      return (
                        !now ||
                        Object.entries(file).some(
                          ([key, value]) =>
                            value !== null && value !== now[key as keyof typeof now],
                        )
                      )
                    }))) ||
                (p.program_trace && !same(p.program_trace, c.program_trace))),
          ),
        )))
  )
    throw new KnowbotContractError()
  return r
}

export async function startFormalExecution(
  method: string,
  command: FormalExecutionCommand,
  csrfToken: string,
) {
  const payload = formalExecutionCommandSchema.parse(command)
  const execution = payload.execution
  const r = checked(
    await requestJson(path(method), { method: 'POST', csrfToken, body: payload }),
    method,
    command,
  )
  if (
    r.models?.basis !== payload.selection?.basis ||
    r.suite.suite_id !== execution.suite.suite_id ||
    r.suite.version !== execution.suite.version ||
    r.cases.some(
      (c) =>
        (c.task_id &&
          !same(
            (c.program_files ?? []).map((f) => f.call_id).sort(),
            (
              execution.originals?.find(
                (row) => row.case_id === c.case_id && row.repetition === c.repetition,
              )?.files ?? []
            )
              .map((f) => f.call_id)
              .sort(),
          )) ||
        !execution.suite.cases.some(
          (expected) =>
            expected.case_id === c.case_id &&
            c.repetition <= expected.repetitions &&
            (expected.caller ?? 'host') === (c.caller ?? 'host') &&
            (!c.program_trace ||
              (c.program_trace.executor === 'codex') === !!expected.input.program_excerpt) &&
            (!expected.input.program_excerpt ||
              c.status !== 'passed' ||
              c.program_trace?.executor === 'codex'),
        ),
    )
  )
    throw new KnowbotContractError()
  return r
}
export async function getFormalExecution(
  method: string,
  command: ValidationCommand,
  prior?: FormalExecutionResult,
) {
  return checked(
    await requestJson(
      `${runPath(method, command.run_id)}?request_id=${encodeURIComponent(command.request_id)}`,
    ),
    method,
    command,
    prior,
  )
}
export async function cancelFormalExecution(
  method: string,
  command: ValidationCommand,
  csrfToken: string,
  prior?: FormalExecutionResult,
) {
  return checked(
    await requestJson(`${runPath(method, command.run_id)}/cancel`, {
      method: 'POST',
      csrfToken,
      body: { request_id: command.request_id },
    }),
    method,
    command,
    prior,
  )
}
export async function decideFormalExecution(
  method: string,
  command: ValidationCommand,
  action: FormalExecutionAction,
  decision: 'accept' | 'decline',
  csrfToken: string,
  prior: FormalExecutionResult,
) {
  if (
    !action.decisions.includes(decision) ||
    !prior.actions.some((a) => JSON.stringify(a) === JSON.stringify(action)) ||
    Date.parse(action.expires_at) <= Date.now()
  )
    throw new KnowbotContractError()
  return checked(
    await requestJson(
      `${runPath(method, command.run_id)}/actions/${encodeURIComponent(action.call_id)}`,
      {
        method: 'POST',
        csrfToken,
        body: {
          request_id: command.request_id,
          case_id: action.case_id,
          repetition: action.repetition,
          approval_kind: action.approval_kind,
          interaction_id: action.interaction_id,
          target_state_version: action.target_state_version,
          token: action.token,
          subject_digest: action.subject_digest,
          decision,
        },
      },
    ),
    method,
    command,
    prior,
  )
}

export async function receiveTrialBranch(
  result: FormalExecutionResult,
  c: FormalExecutionResult['cases'][number],
  stepId: string,
  csrfToken: string,
) {
  const report = c.partial ?? c.verified_steps
  const step = report?.steps.find((s) => s.step === stepId)
  if (!report || step?.state !== 'accepted' || !step.artifact) throw new KnowbotContractError()
  const body = {
    request_id: result.request_id,
    case_id: c.case_id,
    repetition: c.repetition,
    step: stepId,
    scope_digest: report.scope_digest,
  }
  const receipt = parseFormalReply(
    branchDeliverySchema,
    await requestJson(runPath(result.method_id, result.run_id) + '/step-deliveries', {
      method: 'POST',
      csrfToken,
      body,
    }),
  )
  if (
    receipt.method_id !== result.method_id ||
    receipt.run_id !== result.run_id ||
    receipt.request_id !== body.request_id ||
    receipt.case_id !== body.case_id ||
    receipt.repetition !== body.repetition ||
    receipt.scope_digest !== body.scope_digest ||
    receipt.step !== stepId ||
    receipt.artifact.id !== step.artifact.id ||
    receipt.artifact.version !== step.artifact.version ||
    receipt.artifact.digest !== step.artifact.digest ||
    receipt.artifact.content_digest !== step.artifact.content_digest ||
    JSON.stringify(receipt.artifact.output_names) !== JSON.stringify(step.artifact.output_names) ||
    JSON.stringify(Object.keys(receipt.outputs).sort()) !==
      JSON.stringify(step.artifact.output_names)
  )
    throw new KnowbotContractError()
  return receipt
}

export async function prepareTrialReview(
  receipt: BranchDelivery,
  criteria: ReviewCriteria,
  csrfToken: string,
) {
  const { method_id, run_id, request_id, case_id, repetition, step, scope_digest, artifact } =
    receipt
  const result = parseFormalReply(
    branchDeliverySchema,
    await requestJson(runPath(method_id, run_id) + '/branch-review', {
      method: 'POST',
      csrfToken,
      body: {
        request_id,
        case_id,
        repetition,
        step,
        scope_digest,
        artifact,
        criteria,
        previous: receipt.review?.digest ?? null,
      },
    }),
  )
  if (
    result.method_id !== method_id ||
    result.run_id !== run_id ||
    result.request_id !== request_id ||
    result.case_id !== case_id ||
    result.repetition !== repetition ||
    result.step !== step ||
    result.scope_digest !== scope_digest ||
    result.received_at !== receipt.received_at ||
    !same(result.artifact, artifact) ||
    !same(result.outputs, receipt.outputs) ||
    !result.review ||
    !same(result.review.criteria, criteria)
  )
    throw new KnowbotContractError()
  return result
}
