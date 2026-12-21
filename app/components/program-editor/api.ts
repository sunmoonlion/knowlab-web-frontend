import { z } from 'zod'
import { programFileOffer } from '@/lib/program-editor/originals'
import { requestJson, ApiClientError } from '@/lib/common/api-client'
import {
  toolProgramSchema,
  programExtractionSchema,
  programAccessSchema,
} from '@/contracts/formal-methods'
import { WorkbenchError } from './error'
import {
  snapshot,
  type ProgramDraft,
  type ProgramFields,
  type DraftAction,
  sameFields,
} from '@/lib/program-editor/drafts'
import { registeredProgram, type ProgramTarget } from '@/lib/program-editor/sources'
import { inspection } from '@/lib/program-editor/inspection'
import * as assistance from '@/lib/program-editor/assistance'
import * as trial from '@/lib/program-editor/trials'

const digest = registeredProgram.shape.digest
const binding = z
  .strictObject({
    ...toolProgramSchema.shape.suggested.unwrap().shape,
    entry: z.string().min(1),
    contract_digest: digest,
    program_access: programAccessSchema,
    ai_role: z.enum(['not_required', 'executor']),
    program_extraction: programExtractionSchema.optional(),
    instructions: z.string().trim().min(1),
    stop_conditions: z.array(z.string().trim().min(1)).nonempty(),
  })
  .refine((v) => (v.ai_role === 'executor') === !!v.program_extraction)
const adoption = z.strictObject({
  draft_id: z.uuid(),
  revision: z.int().nonnegative(),
  candidate_revision: z.int().positive(),
  stamp: trial.draftTarget.shape.stamp,
  digest,
  operation_id: z.uuid(),
  trial_id: z.uuid(),
  binding,
})
const envelope = z
  .strictObject({
    draft_id: z.uuid().nullable(),
    state: z.enum([
      'empty',
      'editing',
      'discarded',
      'registering',
      'registered',
      'bound',
      'released',
    ]),
    intent: adoption.nullable(),
    registered: registeredProgram.nullable(),
    bound_revision: z.int().positive().nullable(),
    result: z.unknown(),
    suggested: toolProgramSchema.shape.suggested.optional(),
    contract_digest: digest.optional(),
    program_access: programAccessSchema.nullable().optional(),
  })
  .refine(
    (row) =>
      (row.draft_id === null) === (row.state === 'empty') &&
      (!row.intent || row.intent.draft_id === row.draft_id) &&
      !!row.intent === ['registered', 'registering', 'bound', 'released'].includes(row.state) &&
      !!row.registered === ['registered', 'bound', 'released'].includes(row.state) &&
      (!row.registered || row.registered.digest === row.intent?.digest) &&
      !!row.bound_revision === (row.state === 'bound'),
  )
export type CandidateState = z.infer<typeof envelope>
export type Adoption = z.infer<typeof adoption>
export type Scope = { methodId: string; revision: number; csrfToken: string; actorId: string }

const editorPath = (method: string) =>
  '/api/web/v1/method-drafts/' + encodeURIComponent(method) + '/program-editor'
const filePage = z.strictObject({
  items: z.array(programFileOffer).max(12),
  after: z.uuid().nullable(),
})
export async function listTrialOriginals(method: string, revision: number, after: string | null) {
  const query = new URLSearchParams({ revision: String(revision) })
  if (after) query.set('after', after)
  try {
    return filePage.parse(
      await requestJson(editorPath(method) + '/originals?' + query.toString(), { method: 'GET' }),
    )
  } catch (e) {
    if (e instanceof ApiClientError) throw new WorkbenchError(e.problem.code, e.status)
    throw e
  }
}

async function exchange(scope: Scope, suffix: string, body: unknown, signal?: AbortSignal) {
  try {
    const result = await requestJson(editorPath(scope.methodId) + suffix, {
      method: 'POST',
      body,
      csrfToken: scope.csrfToken,
      signal,
    })
    return envelope.parse(result)
  } catch (e) {
    if (e instanceof ApiClientError) throw new WorkbenchError(e.problem.code, e.status)
    throw e
  }
}

export async function resume(scope: Scope, lookup_operation?: string) {
  const row = await exchange(scope, '', {
    revision: scope.revision,
    lookup_operation,
    command: { action: 'open' },
  })
  if (lookup_operation && row.state !== 'empty' && row.intent?.operation_id !== lookup_operation)
    throw new WorkbenchError('wrong_program')
  const draft = row.result && row.state === 'editing' ? snapshot.parse(row.result) : undefined
  if (draft && (draft.draft_id !== row.draft_id || draft.origin || draft.operation_id))
    throw new WorkbenchError('wrong_program')
  return { row, draft }
}
export async function adopt(scope: Scope, request: Adoption) {
  const result = await exchange(scope, '/adoptions', adoption.parse(request))
  if (result.intent?.operation_id !== request.operation_id || result.draft_id !== request.draft_id)
    throw new WorkbenchError('wrong_program')
  return result
}
export async function finish(scope: Scope, intent: Adoption, action: 'bind' | 'release') {
  const row = await exchange(scope, '/bindings', {
    revision: scope.revision,
    operation_id: intent.operation_id,
    action,
  })
  if (
    row.draft_id !== intent.draft_id ||
    row.intent?.operation_id !== intent.operation_id ||
    row.state !== (action === 'bind' ? 'bound' : 'released')
  )
    throw new WorkbenchError('wrong_program')
  return row
}

export function candidateClient(scope: Scope, id: string) {
  function checkSession(csrf: string) {
    if (!csrf || csrf !== scope.csrfToken) throw new WorkbenchError('session_changed', 401)
  }
  function checkId(key: string) {
    if (id !== key) throw new WorkbenchError('wrong_program')
  }
  async function send(command: Record<string, unknown>, signal?: AbortSignal) {
    const row = await exchange(
      scope,
      '',
      { revision: scope.revision, draft_id: id, command },
      signal,
    )
    if (row.draft_id !== id || !['editing', 'discarded'].includes(row.state))
      throw new WorkbenchError('tool_candidate_changed', 409)
    return row
  }
  async function run<T>(
    schema: z.ZodType<T>,
    command: Record<string, unknown>,
    signal?: AbortSignal,
  ) {
    return schema.parse((await send(command, signal)).result)
  }
  const current = snapshot.refine((r) => r.draft_id === id && !r.origin && !r.latest && !r.saved)
  const proposal = (operation?: string) =>
    assistance.receipt.refine(
      (r) => r.draft_id === id && (!operation || r.operation_id === operation),
    )
  const receipt = (pin: trial.TrialTarget, operation?: string) =>
    trial.receipt.refine(
      (r) =>
        'draft_id' in pin &&
        'draft_id' in r.source &&
        r.source.draft_id === id &&
        pin.draft_id === id &&
        pin.stamp === r.source.stamp &&
        pin.revision === r.source.revision &&
        pin.digest === r.source.digest &&
        (!operation || r.trial_id === operation),
    )
  return {
    async inspectProgram(
      content: string,
      filename: string | null,
      revision: number,
      csrf: string,
      signal: AbortSignal,
    ) {
      checkSession(csrf)
      const candidate_id = crypto.randomUUID()
      const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
      const proof =
        'sha256:' +
        Array.from(new Uint8Array(bytes), (v) => v.toString(16).padStart(2, '0')).join('')
      return run(
        inspection.refine(
          (r) => r.digest === proof && r.candidate_id === candidate_id && r.revision === revision,
        ),
        { action: 'inspect', body: { candidate_id, revision, content, filename } },
        signal,
      )
    },
    async readDraft(key: string) {
      checkId(key)
      return run(current, { action: 'open' })
    },
    async writeDraft(
      key: string,
      revision: number,
      origin: ProgramTarget | null,
      fields: ProgramFields,
      csrf: string,
      compared: ProgramDraft['compared'],
    ) {
      checkSession(csrf)
      checkId(key)
      if (origin || compared) throw new WorkbenchError('wrong_program')
      return run(
        current.refine((r) => r.revision === revision + 1 && sameFields(r.fields, fields)),
        { action: 'save', body: { revision, origin, fields } },
      )
    },
    async decideDraft(
      draft: ProgramDraft,
      action: DraftAction,
      operation_id: string,
      csrf: string,
    ) {
      checkSession(csrf)
      checkId(draft.draft_id)
      if (action !== 'discard') throw new WorkbenchError('wrong_program')
      return run(
        current.refine(
          (r) =>
            r.stamp === draft.stamp &&
            r.revision === draft.revision &&
            r.operation_id === operation_id,
        ),
        { action, operation_id, revision: draft.revision, stamp: draft.stamp },
      )
    },
    async readCandidate(draft: Pick<ProgramDraft, 'draft_id' | 'revision' | 'stamp'>) {
      checkId(draft.draft_id)
      const row = await send({ action: 'candidate', revision: draft.revision, stamp: draft.stamp })
      const result = trial.checked.parse(row.result)
      const pin = result.source
      if (
        pin.draft_id !== id ||
        pin.revision !== draft.revision ||
        pin.stamp !== draft.stamp ||
        pin.origin ||
        row.program_access === undefined ||
        !row.contract_digest
      )
        throw new WorkbenchError('wrong_program')
      return {
        ...result,
        program_access: row.program_access,
        suggested: row.suggested,
        contract_digest: row.contract_digest,
      }
    },
    async reviewTrial(sample: trial.TrialSample, csrf: string) {
      checkSession(csrf)
      const offer = await run(
        trial.offer.refine(
          (r) => r.trial_id === sample.trial_id && r.entry_key === sample.entry_key,
        ),
        { action: 'review_trial', body: sample },
      )
      return { sample, offer }
    },
    approveTrial({ sample, offer }: trial.TrialReview, csrf: string) {
      checkSession(csrf)
      return run(
        receipt(sample, sample.trial_id).refine((r) => r.entry_key === sample.entry_key),
        {
          action: 'approve_trial',
          body: { ...sample, basis: offer.basis },
        },
      )
    },
    readTrial(target: trial.TrialTarget, cursor?: trial.TrialCursor) {
      const schema = receipt(target, cursor?.trial_id)
      return run(cursor?.trial_id ? schema : schema.nullable(), {
        action: 'trials',
        body: trial.trialTarget(target),
        operation: cursor?.trial_id,
        before: cursor?.before,
      })
    },
    stopTrial(row: trial.TrialReceipt, csrf: string) {
      checkSession(csrf)
      return run(
        receipt(row.source, row.trial_id).refine((r) => r.entry_key === row.entry_key),
        {
          action: 'stop',
          body: row.source,
          trial_id: row.trial_id,
          stop: { attempt_id: row.attempt_id },
        },
      )
    },
    explanationPermission(key: string, body: assistance.PermissionCommand, csrf: string) {
      checkSession(csrf)
      checkId(key)
      return run(assistance.permissionReply(id, body), { action: 'explanation', body })
    },
    reviewAssistance(key: string, body: assistance.AssistanceRequest, csrf: string) {
      checkSession(csrf)
      checkId(key)
      return run(
        z.union([
          assistance.offer.refine((o) => o.material.action === body.action),
          proposal().refine((r) => r.action === body.action && r.revision === body.revision),
        ]),
        { action: 'review_suggestion', body },
      )
    },
    authorizeAssistance(
      key: string,
      body: assistance.AssistanceRequest,
      basis: string,
      operation_id: string,
      csrf: string,
    ) {
      checkSession(csrf)
      checkId(key)
      return run(proposal(operation_id), {
        action: 'request_suggestion',
        body: { ...body, basis, operation_id },
      })
    },
    readAssistance(key: string, position: { operation: string } | { before: string } | null) {
      checkId(key)
      const op = position && 'operation' in position ? position.operation : undefined
      return run(op ? proposal(op) : proposal().nullable(), { action: 'suggestions', ...position })
    },
    decideAssistance(
      draft: ProgramDraft,
      row: assistance.AssistanceReceipt,
      action: 'adopt' | 'dismiss',
      decision_id: string,
      csrf: string,
    ) {
      checkSession(csrf)
      checkId(draft.draft_id)
      return run(
        proposal(row.operation_id).refine(
          (r) =>
            r.decision_id === decision_id &&
            r.state === (action === 'adopt' ? 'adopted' : 'dismissed'),
        ),
        {
          action: 'choose',
          operation: row.operation_id,
          body: {
            action,
            decision_id,
            stamp: draft.stamp,
            revision: draft.revision,
            proposal_digest: row.proposal_digest,
          },
        },
      )
    },
  }
}
