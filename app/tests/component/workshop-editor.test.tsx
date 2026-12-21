import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import Workshop from '@/components/program-editor/workshop'
import { candidateClient, resume } from '@/components/program-editor/api'
import { presetFields } from '@/components/program-editor/tool-contract'
import * as methods from '@/lib/knowbots/method-drafts'
import zh from '@/messages/zh-CN.json'
import { CSRF, REQUEST, renderWith } from './knowbot-fixtures'

const t = zh.toolCandidate
const detail: methods.MethodDraftDetail = {
  method_id: REQUEST,
  workdraft_id: REQUEST,
  request_id: null,
  revision: 4,
  draft_contract: {
    method_kind: 'tool',
    title: '仓库分货',
    purpose: '按优先级分配库存',
    expected_deliverables: [{ summary: '逐单分货明细' }],
  },
  projection: {
    public_inputs: [],
    what_to_return: [],
    unconfirmed_paths: [],
    missing_promise_sources: [],
    ready_to_freeze: false,
  },
  public_contract: null,
  definition_digest: null,
  allowed_callers: ['host'],
  feedback: [],
  provenance_verified: true,
  provenance_issues: [],
}
const scope = { actorId: REQUEST, methodId: REQUEST, csrfToken: CSRF, revision: 4 }
const id = crypto.randomUUID()
const digest = 'sha256:' + '3'.repeat(64)
const slot = {
  description: '订单',
  schema: { type: 'object' },
  required: true,
  meaning: {},
  on_missing: 'fail',
}
const intent = {
  draft_id: id,
  operation_id: crypto.randomUUID(),
  revision: 3,
  candidate_revision: 7,
  trial_id: crypto.randomUUID(),
  stamp: 'e'.repeat(64),
  digest,
  binding: {
    inputs: { order: slot },
    outputs: { shipment: slot },
    entry: 'allocate.py',
    instructions: '核对订单',
    stop_conditions: ['缺少仓库'],
    contract_digest: digest,
    program_access: {
      requirement_id: 'program-execute',
      capability_ref: 'isolated-script',
      version: '1',
      operations: ['execute'],
      resources: [],
      required_when: 'always',
      on_unavailable: 'pause',
      data_transfer: {
        destination: 'https://sandbox.example.test',
        argument_fields: ['order'],
        purpose: '分货',
      },
    },
    ai_role: 'not_required',
  },
}
const saved = {
  source_id: crypto.randomUUID(),
  version: 1,
  kind: 'script',
  name: '分货',
  digest,
  program_contract: {
    purpose: '分货',
    input_schema: {},
    output_schema: {},
    entrypoint: { kind: 'script_file', path: 'allocate.py' },
    environment: { runtime: 'python', version: '3.13', dependencies: [] },
  },
}
const registered = {
  draft_id: id,
  state: 'registered',
  intent,
  registered: saved,
  bound_revision: null,
  result: null,
}
const empty = {
  draft_id: null,
  state: 'empty',
  intent: null,
  registered: null,
  bound_revision: null,
  result: null,
}
function setup() {
  vi.spyOn(methods, 'fetchMethodDraft').mockResolvedValue(detail)
  const close = vi.fn()
  renderWith(<Workshop actorId={REQUEST} csrfToken={CSRF} methodId={REQUEST} close={close} />)
  return close
}
afterEach(() => {
  vi.restoreAllMocks()
  sessionStorage.clear()
})

it('prefills confirmed inputs and outputs and keeps an unconfirmed purpose blank', () => {
  const previous = { kind: 'direct', inputs: { order: slot }, outputs: { shipment: slot } }
  const fields = presetFields({
    ...detail,
    draft_contract: { ...detail.draft_contract, procedure: previous },
    projection: { ...detail.projection, unconfirmed_paths: ['capability.purpose'] },
  })
  expect(fields.name).toBe('仓库分货')
  expect(fields.purpose).toBe('')
  expect(JSON.parse(fields.input_schema)).toMatchObject({
    required: ['order'],
    additionalProperties: false,
  })
  expect(JSON.parse(fields.output_schema).properties).toEqual({ shipment: slot.schema })
  expect(fields.manual).toEqual(['name', 'input_schema', 'output_schema'])
})

it('opens the center editor on the tool draft with no standalone registration action', async () => {
  const send = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json(empty))
  setup()
  expect(await screen.findByDisplayValue('仓库分货')).toBeInTheDocument()
  expect(screen.getByText(/逐单分货明细/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /保存私有版本/ })).not.toBeInTheDocument()
  expect(send).toHaveBeenCalledTimes(1)
})

it('looks up an interrupted binding by the original operation without registering or binding again', async () => {
  const send = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(registered))
    .mockRejectedValueOnce(new Error('lost reply'))
    .mockResolvedValueOnce(Response.json({ ...registered, state: 'bound', bound_revision: 5 }))
  const close = setup()
  expect(await screen.findByText(t.registered)).toBeInTheDocument()
  expect(screen.getByText(/登记时为第 3 版，现在是第 4 版/)).toBeInTheDocument()
  const bind = screen.getByRole('button', { name: t.bind })
  fireEvent.click(bind)
  fireEvent.click(bind)
  const check = await screen.findByRole('button', { name: t.check })
  vi.mocked(methods.fetchMethodDraft).mockResolvedValue({ ...detail, revision: 5 })
  fireEvent.click(check)
  expect(await screen.findByText(/已绑定到第 5 版/)).toBeInTheDocument()
  expect(send.mock.calls.map(([url]) => String(url).split('/').pop())).toEqual([
    'program-editor',
    'bindings',
    'program-editor',
  ])
  expect(JSON.parse(String(send.mock.calls[1][1]?.body))).toEqual({
    revision: 4,
    operation_id: intent.operation_id,
    action: 'bind',
  })
  expect(JSON.parse(String(send.mock.calls[2][1]?.body))).toEqual({
    revision: 5,
    lookup_operation: intent.operation_id,
    command: { action: 'open' },
  })
  fireEvent.click(screen.getByRole('button', { name: t.leave }))
  expect(close).toHaveBeenCalledWith(expect.objectContaining({ revision: 5 }), undefined)
})

it('never reuses the ID of a discard recovered from the center', async () => {
  const send = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ ...empty, state: 'discarded', draft_id: id }))
  setup()
  expect(await screen.findByText(t.discarded)).toBeInTheDocument()
  expect(screen.queryByDisplayValue('仓库分货')).toBeNull()
  expect(send).toHaveBeenCalledTimes(1)
})

it('only allows checking the original receipt while registration is unknown', async () => {
  const send = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json({ ...registered, state: 'registering', registered: null }))
    .mockResolvedValueOnce(Response.json(registered))
  setup()
  expect(await screen.findByText(t.pending)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: t.bind })).toBeNull()
  expect(screen.queryByRole('button', { name: t.adopt })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: t.check }))
  await waitFor(() => expect(screen.getByText(t.registered)).toBeInTheDocument())
  expect(send.mock.calls.every(([url]) => String(url).endsWith('/program-editor'))).toBe(true)
})

it('refuses mismatched digests, operation IDs, identities and standalone registration', async () => {
  const send = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(
      Response.json({
        ...registered,
        registered: { ...saved, digest: 'sha256:' + '6'.repeat(64) },
      }),
    )
    .mockResolvedValueOnce(Response.json(registered))
  await expect(resume(scope)).rejects.toThrow()
  await expect(resume(scope, crypto.randomUUID())).rejects.toThrow('wrong_program')
  const client = candidateClient(scope, id)
  await expect(
    client.writeDraft(id, 0, null, presetFields(detail), 'expired', null),
  ).rejects.toThrow('session_changed')
  await expect(client.readDraft(REQUEST)).rejects.toThrow('wrong_program')
  await expect(client.writeDraft(id, 0, saved, presetFields(detail), CSRF, null)).rejects.toThrow(
    'wrong_program',
  )
  expect(send).toHaveBeenCalledTimes(2)
})
