import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { FrozenRevision } from '@/components/knowbots/frozen-revision'
import * as http from '@/lib/common/api-client'
import { startWorkingCopy, type WorkingCopy } from '@/lib/knowbots/studio-copies'
import zh from '@/messages/zh-CN.json'
import { CSRF, REQUEST, renderWith, router } from './knowbot-fixtures'

vi.mock('@/i18n/navigation', async () => (await import('./knowbot-fixtures')).linkMock())
afterEach(() => vi.restoreAllMocks())
const t = zh.studioCopy
const method = REQUEST
const digest = 'sha256:' + '1'.repeat(64)
const program = { source_id: crypto.randomUUID(), version: 2, digest: 'sha256:' + '2'.repeat(64) }
const review: WorkingCopy = {
  reference: { method_id: method, version: 4, digest },
  title: '履约核对',
  purpose: '核对缺货与退货',
  method_kind: 'tool',
  created_at: '2026-12-21T08:00:00Z',
  program,
  next_version: 8,
  workdraft_id: crypto.randomUUID(),
  revision: 11,
  active: false,
  same_program: false,
}
const saved = {
  ...review,
  revision: 12,
  workdraft_id: crypto.randomUUID(),
  active: true,
  same_program: true,
}
const link = { frozen: '4', program: program.source_id, bound: '2', candidate: '3' }
const page = (entry = link) =>
  renderWith(<FrozenRevision methodId={method} actorId="author" csrfToken={CSRF} link={entry} />)
const path = '/api/web/v1/method-units/' + method + '/formal-versions/4/working-copy'

it('opens a frozen preview without creating a draft and only carries the comparison after explicit adoption', async () => {
  const go = vi.spyOn(router, 'replace')
  const api = vi
    .spyOn(http, 'requestJson')
    .mockResolvedValueOnce(review)
    .mockResolvedValueOnce(saved)
  page()
  expect(await screen.findByText(t.new)).toBeVisible()
  expect(api).toHaveBeenCalledTimes(1)
  expect(api).toHaveBeenCalledWith(path)
  expect(go).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: t.create.replace('{version}', '4') }))
  await waitFor(() =>
    expect(go).toHaveBeenCalledWith(
      '/studio/' +
        method +
        '?version=8&program=' +
        program.source_id +
        '&bound=2&draft_revision=12&candidate=3',
    ),
  )
  expect(api).toHaveBeenLastCalledWith(path, {
    method: 'PUT',
    csrfToken: CSRF,
    body: { digest, workdraft_id: review.workdraft_id, revision: 11 },
  })
})
it('recovers a missing response by reading only and never replaces a different draft', async () => {
  const go = vi.spyOn(router, 'replace')
  const api = vi
    .spyOn(http, 'requestJson')
    .mockResolvedValueOnce(review)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ ...saved, same_program: false })
  page()
  fireEvent.click(await screen.findByRole('button', { name: t.create.replace('{version}', '4') }))
  expect(await screen.findByRole('alert')).toHaveTextContent(t.unknown)
  fireEvent.click(screen.getByRole('button', { name: t.refresh }))
  expect(await screen.findByText(t.different)).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: t.continue }))
  expect(go).toHaveBeenCalledWith('/studio/' + method + '?version=8')
  expect(api).toHaveBeenCalledTimes(3)
  expect(api).toHaveBeenLastCalledWith(path)
})
it.each([
  { ...link, bound: '1' },
  { ...link, program: crypto.randomUUID() },
  { ...link, candidate: '2' },
])('rejects changed links without writes', async (entry) => {
  const api = vi.spyOn(http, 'requestJson').mockResolvedValue(review)
  page(entry)
  expect(await screen.findByRole('alert')).toHaveTextContent(t.invalid)
  expect(screen.queryByRole('button')).toBeNull()
  expect(api).toHaveBeenCalledTimes(1)
})
it('requires the next revision of this exact program', async () => {
  const api = vi.spyOn(http, 'requestJson')
  for (const change of [
    { revision: 13 },
    { program: { ...program, version: 3 } },
    { same_program: false },
    { active: false },
  ]) {
    api.mockResolvedValueOnce({ ...saved, ...change })
    await expect(startWorkingCopy(review, CSRF)).rejects.toThrow()
  }
})
