import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { NextIntlClientProvider } from 'next-intl'
import { afterEach, expect, it, vi } from 'vitest'
import { GrantReview } from '@/components/knowbots/grant-review'
import messages from '@/messages/zh-CN.json'

const grant_id = '61093298-75be-4c29-8c68-11fcefefb21a'
const request_id = '889c7687-d0cb-4aa5-9209-6f1bb5c47469'
const at = '2026-12-17T00:00:00Z'
const grant = {
  grant_id,
  request_id,
  title: '核对委托',
  kind: 'incubate',
  draft_id: null,
  status: 'active',
  granted_at: at,
  expires_at: null,
  ended_at: null,
  runs: [{ number: 1, status: 'queued', spent: null, pending: true }],
  proposals: 2,
  can_withdraw: true,
  revision: 'a'.repeat(64),
}
const t = messages.grant
function mount() {
  const request = vi.fn().mockResolvedValueOnce(Response.json(grant))
  vi.stubGlobal('fetch', request)
  render(
    <NextIntlClientProvider locale="zh-CN" messages={messages}>
      <GrantReview id={grant_id} csrf="csrf" />
    </NextIntlClientProvider>,
  )
  return request
}
afterEach(() => vi.unstubAllGlobals())
it('confirms a specific preview and only reads the original after a lost response', async () => {
  const request = mount()
  request
    .mockRejectedValueOnce(Error('lost'))
    .mockResolvedValueOnce(
      Response.json({ ...grant, status: 'revoked', can_withdraw: false, ended_at: at }),
    )
  fireEvent.click(await screen.findByText(t.withdraw))
  expect(screen.getByText(t.pendingResult)).toBeVisible()
  expect(request).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByText(t.confirm))
  await screen.findByText(t.unknown)
  expect(screen.queryByText(t.withdraw)).toBeNull()
  expect(request.mock.calls[1][0]).toBe('/api/web/v1/authorizations/' + grant_id + '/withdraw')
  expect(JSON.parse(request.mock.calls[1][1].body)).toEqual({
    revision: grant.revision,
    confirm: true,
  })
  fireEvent.click(screen.getByText(t.check))
  await screen.findByText(t.states.revoked)
  expect(screen.queryByText(t.confirm)).toBeNull()
  expect(request.mock.calls.map((call) => call[1].method)).toEqual(['GET', 'POST', 'GET'])
})
it('invalidates the confirmation after leaving and coming back', async () => {
  const request = mount()
  request.mockResolvedValueOnce(
    Response.json({ ...grant, status: 'ended', can_withdraw: false, ended_at: at }),
  )
  fireEvent.click(await screen.findByText(t.withdraw))
  fireEvent(window, new Event('pageshow'))
  await waitFor(() => expect(screen.queryByText(t.confirm)).toBeNull())
  await screen.findByText(t.states.ended)
  expect(request.mock.calls.map((call) => call[1].method)).toEqual(['GET', 'GET'])
})
