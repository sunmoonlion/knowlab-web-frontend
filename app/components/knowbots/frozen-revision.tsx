'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { Link, useRouter } from '@/i18n/navigation'
import { reviewWorkingCopy, startWorkingCopy, type WorkingCopy } from '@/lib/knowbots/studio-copies'
import { useWhen } from './shared'

type LinkValues = { frozen: string; program?: string; bound?: string; candidate?: string }

function accepts(copy: WorkingCopy, link: LinkValues) {
  if (link.program === undefined && link.bound === undefined && link.candidate === undefined)
    return true
  return (
    !!copy.program &&
    copy.program.source_id === link.program &&
    String(copy.program.version) === link.bound &&
    (link.candidate === undefined ||
      (/^[1-9]\d{0,9}$/.test(link.candidate) &&
        Number(link.candidate) > copy.program.version &&
        Number(link.candidate) <= 2147483647))
  )
}

export function FrozenRevision({
  actorId,
  methodId,
  csrfToken,
  link,
}: {
  actorId: string
  methodId: string
  csrfToken: string
  link: LinkValues
}) {
  const t = useTranslations('studioCopy')
  const router = useRouter()
  const client = useQueryClient()
  const when = useWhen()
  const valid = z.uuid().safeParse(methodId).success && /^[1-9]\d{0,5}$/.test(link.frozen)
  const q = useQuery({
    queryKey: ['studio-copy', actorId, methodId, link.frozen],
    enabled: valid,
    queryFn: () => reviewWorkingCopy(methodId, Number(link.frozen)),
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  })
  function open(copy: WorkingCopy) {
    client.removeQueries({ queryKey: ['method-draft', methodId] })
    const params = new URLSearchParams({ version: String(copy.next_version) })
    if (copy.program && copy.same_program) {
      params.set('program', copy.program.source_id)
      params.set('bound', String(copy.program.version))
      params.set('draft_revision', String(copy.revision))
      if (link.candidate) params.set('candidate', link.candidate)
    }
    router.replace('/studio/' + methodId + '?' + params)
  }
  const start = useMutation({
    mutationFn: (copy: WorkingCopy) => startWorkingCopy(copy, csrfToken),
    retry: false,
    onSuccess: (copy) => {
      void client.invalidateQueries({ queryKey: ['method-drafts'] })
      open(copy)
    },
  })
  const copy = q.data
  const back = (
    <Link className="inline-flex min-h-11 items-center underline" href="/studio">
      {t('back')}
    </Link>
  )
  if (!valid || (copy && !accepts(copy, link)))
    return (
      <div>
        <p role="alert">{t('invalid')}</p>
        {back}
      </div>
    )
  if (q.isPending || q.isFetching) return <p role="status">{t('loading')}</p>
  if (q.isError || start.isError || !copy)
    return (
      <div className="space-y-3">
        <p role="alert">{t(start.isError ? 'unknown' : 'unavailable')}</p>
        <Button
          className="min-h-11"
          onClick={() => {
            start.reset()
            void q.refetch()
          }}
        >
          {t('refresh')}
        </Button>
        <div>{back}</div>
      </div>
    )
  return (
    <section
      aria-label={t('title')}
      className="max-w-2xl space-y-4 rounded-xl border p-4 [overflow-wrap:anywhere]"
    >
      <h2 className="text-lg font-semibold">
        {copy.title} · {t('frozen', { version: copy.reference.version })}
      </h2>
      <p className="text-muted-foreground text-sm">
        {when(copy.created_at)} · {methodId.slice(0, 8)}
      </p>
      <p>{copy.purpose}</p>
      {copy.program && (
        <p>
          {t('program', { version: copy.program.version })} · {copy.program.source_id.slice(0, 8)}
        </p>
      )}
      {link.candidate && (!copy.active || copy.same_program) && (
        <p>{t('preview', { version: link.candidate })}</p>
      )}
      <p>{copy.active ? t('current', { revision: copy.revision }) : t('new')}</p>
      {copy.active && !copy.same_program && link.program && <p role="alert">{t('different')}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <Button
          type="button"
          className="h-auto min-h-11 whitespace-normal"
          disabled={start.isPending || start.isSuccess}
          onClick={() => (copy.active ? open(copy) : start.mutate(copy))}
        >
          {copy.active ? t('continue') : t('create', { version: copy.reference.version })}
        </Button>
        {back}
      </div>
    </section>
  )
}
