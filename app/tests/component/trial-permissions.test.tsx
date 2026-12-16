import { fireEvent, screen, cleanup, waitFor } from '@testing-library/react'
import { afterEach, it, expect, vi } from 'vitest'
import { TrialPermissions } from '@/components/knowbots/trial-permissions'
import messages from '@/messages/zh-CN.json'
import { CSRF, REQUEST, renderWith } from './knowbot-fixtures'

const t = messages.trialPermission
const item = {
  question_id: REQUEST,
  run_id: 'run-fixture',
  case_id: 'c1',
  step_id: 's1',
  pending: true,
}
const card = {
  run_id: item.run_id,
  case_id: item.case_id,
  interaction_id: '0c7ade28-98dc-42b9-8a48-f11caf6b9471',
  subject_digest: '1'.repeat(64),
  target_state_version: 3,
  approval_kind: 'codex',
  subject: { approval_kind: 'codex', command: 'test '.repeat(1000) + 'tail.txt' },
  choices: ['decline', 'cancel'],
  decision: null,
  expires_at: '2099-01-01T00:00:00Z',
}
const path = '/api/web/v1/knowbot-requests/' + REQUEST + '/trial-permissions'
function setup(patch: Record<string, unknown> = {}) {
  const posts: Record<string, unknown>[] = []
  let reads = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (url === path) return Response.json({ contract_version: 1, items: [item] })
      if (url !== path + '/' + REQUEST) throw new Error('Unexpected route')
      if (init.method === 'POST') {
        posts.push(JSON.parse(String(init.body)))
        throw new Error('Response lost')
      }
      reads++
      return Response.json({
        contract_version: 1,
        ...card,
        ...patch,
        ...(posts.length ? { decision: 'decline', subject: {}, choices: [] } : {}),
      })
    }),
  )
  renderWith(<TrialPermissions requestId={REQUEST} csrfToken={CSRF} />)
  return { posts, reads: () => reads }
}
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
it('opens only on request, keeps the complete command and looks up a lost reply', async () => {
  const { posts, reads } = setup()
  const open = await screen.findByRole('button', { name: t.open })
  expect(reads()).toBe(0)
  fireEvent.click(open)
  await screen.findByText(/tail.txt/)
  expect(screen.queryByRole('button', { name: t.allow })).toBeNull()
  expect(screen.getByRole('button', { name: t.stop })).toBeEnabled()
  fireEvent.click(screen.getByRole('button', { name: t.close }))
  expect(posts).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: t.open }))
  fireEvent.click(await screen.findByRole('button', { name: t.decline }))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(card.interaction_id))
  expect(posts).toEqual([
    {
      run_id: card.run_id,
      interaction_id: card.interaction_id,
      case_id: card.case_id,
      subject_digest: card.subject_digest,
      target_state_version: 3,
      approval_kind: 'codex',
      decision: 'decline',
    },
  ])
  expect(reads()).toBe(3)
  expect(screen.queryByRole('button', { name: t.stop })).toBeNull()
})
it.each([
  { case_id: 'other' },
  { approval_kind: 'business' },
  { choices: ['acceptForSession'] },
  { subject: { approval_kind: 'business' } },
])('keeps changed or foreign requests closed %o', async (patch) => {
  const { posts } = setup(patch)
  fireEvent.click(await screen.findByRole('button', { name: t.open }))
  await screen.findByText(t.unavailable)
  expect(screen.queryByRole('button', { name: t.decline })).toBeNull()
  expect(posts).toHaveLength(0)
})
it('does not convert expiry into a rejection', async () => {
  const { posts } = setup({ expires_at: '2001-01-01T00:00:00Z' })
  fireEvent.click(await screen.findByRole('button', { name: t.open }))
  await screen.findByText(t.expired)
  expect(screen.queryByRole('button', { name: t.decline })).toBeNull()
  expect(posts).toHaveLength(0)
})

it('reads an earlier receipt without posting or reopening the permission', async () => {
  const fetcher = vi.fn(async (url: string) =>
    Response.json(
      url === path
        ? { items: [{ ...item, pending: false }] }
        : { ...card, decision: 'cancel', choices: [], subject: {} },
    ),
  )
  vi.stubGlobal('fetch', fetcher)
  renderWith(<TrialPermissions requestId={REQUEST} csrfToken={CSRF} />)
  fireEvent.click(await screen.findByText(t.history))
  fireEvent.click(screen.getByRole('button', { name: t.check }))
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(t.stop))
  expect(fetcher).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('button', { name: t.allow })).toBeNull()
})
