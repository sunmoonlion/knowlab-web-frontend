import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { z } from 'zod'
import { GrantReview } from '@/components/knowbots/grant-review'
import { requireBrowserSession } from '@/lib/server/auth-session'

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('grant')
  return { title: t('title'), robots: { index: false, follow: false }, referrer: 'no-referrer' }
}

export default async function GrantPage({
  params,
}: {
  params: Promise<{ locale: string; grantId: string }>
}) {
  const { locale, grantId } = await params
  if (!z.uuid().safeParse(grantId).success) notFound()
  const session = await requireBrowserSession(locale, '/' + locale + '/authorizations/' + grantId)
  return (
    <GrantReview key={session.user.actor_id + grantId} id={grantId} csrf={session.csrf_token} />
  )
}
