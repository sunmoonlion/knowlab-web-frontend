import { fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ProgramChecks } from '@/components/knowbots/program-checks'
import type { FormalExecutionResult } from '@/contracts/formal-method-execution'
import * as http from '@/lib/common/api-client'
import * as execution from '@/lib/knowbots/formal-method-execution'
import type { MethodDraftDetail } from '@/lib/knowbots/method-drafts'
import { programChecks, readProgramTrial, type ProgramCheck } from '@/lib/knowbots/program-checks'
import zh from '@/messages/zh-CN.json'
import { REQUEST, renderWith } from './knowbot-fixtures'

const t = zh.programChecks
const scope = {
  request_id: REQUEST,
  method_id: crypto.randomUUID(),
  workdraft_id: crypto.randomUUID(),
  revision: 4,
}
const source = crypto.randomUUID()
const detail: MethodDraftDetail = {
  ...scope,
  source: {
    kind: 'registered_script',
    source,
    version: '3',
    digest: 'sha256:' + 'd'.repeat(64),
    entry: 'stock.py',
    asset_id: null,
    asset_revision: null,
    license_basis: 'private',
  },
  public_contract: null,
  definition_digest: null,
  provenance_verified: true,
  provenance_issues: [],
  feedback: [],
  projection: {
    public_inputs: [],
    what_to_return: [],
    ready_to_freeze: false,
    missing_promise_sources: [],
    unconfirmed_paths: [],
  },
  allowed_callers: ['host'],
  draft_contract: { procedure: { outputs: { stock: {} } } },
}
const original: ProgramCheck = {
  run_id: crypto.randomUUID(),
  revision: 3,
  source_id: source,
  version: 2,
  submitted_at: '2026-12-21T00:01:00Z',
  matches: false,
  status: 'passed',
  checks: [
    'definition',
    'source',
    'dependencies',
    'authorization',
    'approval',
    'isolation',
    'outcome',
  ],
  missing: [],
  uncovered: 1,
  request_digest: 'sha256:' + 'a'.repeat(64),
  suite: { suite_id: crypto.randomUUID(), version: 1, digest: 'sha256:' + 'b'.repeat(64) },
  cases: [{ case_id: 'stock', caller: 'host', repetitions: 2, minimum_passes: 1 }],
}
const receipt = {
  status: 'passed',
  request_digest: original.request_digest,
  suite: original.suite,
  cases: [
    { case_id: 'stock', repetition: 1, status: 'failed' },
    { case_id: 'stock', repetition: 2, status: 'passed' },
  ],
  admission: { receipt: { workdraft_id: scope.workdraft_id } },
} as FormalExecutionResult
const page = { ...scope, rows: [original], after: null }
afterEach(() => vi.restoreAllMocks())

it('reads the original cases only on demand and never offers actions on a previous trial', async () => {
  const list = vi.spyOn(http, 'requestJson').mockResolvedValue(page)
  const load = vi.spyOn(execution, 'getFormalExecution').mockResolvedValue(receipt)
  renderWith(<ProgramChecks actorId="author" detail={detail} currentRun="" />)
  expect(await screen.findByText(t.retest)).toBeVisible()
  expect(screen.getByText(t.old)).toBeVisible()
  expect(list).toHaveBeenCalledWith(
    '/api/web/v1/method-drafts/' + detail.method_id + '/program-checks?revision=4',
  )
  expect(load).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t.view }))
  expect(await screen.findByText('stock · 1 · ' + zh.formalExecution.status.failed)).toBeVisible()
  expect(screen.getByText('stock · 2 · ' + zh.formalExecution.status.passed)).toBeVisible()
  expect(load).toHaveBeenCalledWith(scope.method_id, {
    request_id: REQUEST,
    revision: 3,
    run_id: original.run_id,
  })
  expect(screen.getAllByRole('button').map((el) => el.textContent)).toEqual([t.refresh, t.hide])
  expect(list).toHaveBeenCalledTimes(1)
})

it('keeps old evidence separate once the saved revision passes', async () => {
  const current = {
    ...original,
    run_id: crypto.randomUUID(),
    revision: 4,
    version: 3,
    matches: true,
  }
  vi.spyOn(http, 'requestJson').mockResolvedValue({ ...page, rows: [current, original] })
  renderWith(<ProgramChecks actorId="author" detail={detail} currentRun={current.run_id} />)
  expect(await screen.findByText(t.found)).toBeVisible()
  expect(screen.getByText(t.old)).toBeVisible()
  expect(screen.queryByText(t.retest)).toBeNull()
})

it('rejects another workdraft, a stale revision and a false match', async () => {
  const list = vi.spyOn(http, 'requestJson')
  for (const change of [
    { workdraft_id: crypto.randomUUID() },
    { revision: 3 },
    { rows: [{ ...original, matches: true }] },
  ]) {
    list.mockResolvedValueOnce({ ...page, ...change })
    await expect(programChecks(detail, null)).rejects.toThrow()
  }
})

it('rejects stale receipt bindings and cases outside the original suite', async () => {
  const load = vi.spyOn(execution, 'getFormalExecution')
  for (const change of [
    { request_digest: 'sha256:' + 'c'.repeat(64) },
    { suite: { ...original.suite, version: 2 } },
    { admission: { receipt: { workdraft_id: crypto.randomUUID() } } },
    { cases: [{ ...receipt.cases[0], caller: 'model' }] },
    { cases: [{ ...receipt.cases[0], repetition: 3 }] },
  ]) {
    load.mockResolvedValueOnce({ ...receipt, ...change } as FormalExecutionResult)
    await expect(readProgramTrial(detail, original)).rejects.toThrow()
  }
})
