'use client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useState } from 'react'
import { DirectoryFacets } from '@/components/common/directory-facets'
import { allMethods } from '@/lib/directory-facets'
import { Button } from '@/components/ui/button'
import { formalVersion } from '@/lib/cross-app/formal-version'
import { CrossAppLink } from '@/components/common/cross-app-link'
import {
  chooseToolInstallation,
  browseIncubationDirectory,
  listFormalMethods,
  sharedIncubationTools,
  submitSelfListing,
} from '@/lib/knowbots/formal-methods'
import { createMethodVariantDraft, listMethodVariants } from '@/lib/knowbots/method-drafts'

export type DirectoryPick = {
  reference: { method_id: string; version: number; digest: string }
  title: string
}
type DirectoryProps = {
  requestId?: string
  revision?: number
  csrfToken?: string
  onPick?: (row: DirectoryPick) => void
}

export function DraftMethodDirectory(props: DirectoryProps) {
  const [open, setOpen] = useState(false)
  const t = useTranslations('methodDirectory')
  return (
    <div>
      <Button type="button" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('title')}
      </Button>
      {open && <MethodDirectory {...props} />}
    </div>
  )
}

export function MethodDirectory({ requestId, revision, csrfToken, onPick }: DirectoryProps) {
  const t = useTranslations('methodDirectory')
  const locale = useLocale()
  const client = useQueryClient()
  const [tab, setTab] = useState<'owned' | 'shared'>('owned')
  const [facet, setFacet] = useState(allMethods)
  const [offset, setOffset] = useState(0)
  const [cursors, setCursors] = useState<(string | null)[]>([null])
  const [selfListed, setSelfListed] = useState<Record<string, string>>({})
  const [expandedVariantRef, setExpandedVariantRef] = useState<string | null>(null)
  const after = cursors[cursors.length - 1]
  const prefix = ['incubation-directory', requestId ?? null, revision ?? null]
  const standalone = !onPick && !requestId

  const owned = useQuery({
    queryKey: [...prefix, 'owned', offset],
    queryFn: () => listFormalMethods(offset, requestId),
    enabled: tab === 'owned' && !facet.kind,
    retry: false,
  })
  const shared = useQuery({
    queryKey: [...prefix, 'shared', after],
    queryFn: () => sharedIncubationTools(requestId, after),
    enabled: tab === 'shared' && !facet.kind,
    retry: false,
  })
  const filtered = useQuery({
    queryKey: [...prefix, 'browse', tab, facet, offset],
    enabled: !!facet.kind,
    queryFn: () => browseIncubationDirectory(tab, facet, offset, requestId),
  })

  const bindInstall = useMutation({
    mutationFn: (input: {
      reference: { method_id: string; version: number; digest: string }
      asset_id: string
      revision: number
    }) =>
      chooseToolInstallation(
        requestId!,
        input.reference,
        { asset_id: input.asset_id, revision: input.revision },
        csrfToken!,
      ),
    onSuccess: () => client.invalidateQueries({ queryKey: [...prefix, 'shared'] }),
  })

  const query = facet.kind ? filtered : tab === 'owned' ? owned : shared
  const methods = facet.kind
    ? (filtered.data?.items ?? []).map((m) => ({
        title: m.title,
        method_kind: m.method_kind,
        summary: m.usable ? m.summary : t('needsInstallation'),
        usable: m.usable,
        reference: { method_id: m.method_id, version: m.latest_version, digest: m.digest },
        installations: [] as {
          asset_id: string
          revision: number
          name: string
          account: string | null
        }[],
        selected: null as string | null,
      }))
    : tab === 'owned'
      ? (owned.data ?? []).map((m) => ({
          title: m.title,
          method_kind: m.method_kind,
          summary: m.summary,
          usable: true,
          reference: { method_id: m.method_id, version: m.latest_version, digest: m.digest },
          installations: [] as {
            asset_id: string
            revision: number
            name: string
            account: string | null
          }[],
          selected: null as string | null,
        }))
      : (shared.data?.items ?? []).map((m) => ({
          title: m.title,
          method_kind: 'tool' as const,
          summary: m.selected ? '' : t('needsInstallation'),
          usable: !!m.selected,
          reference: m.reference,
          installations: m.installations ?? [],
          selected: m.selected ?? null,
        }))
  const next = shared.data?.next
  return (
    <section className="space-y-4" aria-label={t('title')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(['owned', 'shared'] as const).map((k) => (
            <Button
              key={k}
              type="button"
              variant={k === tab ? 'default' : 'outline'}
              aria-pressed={k === tab}
              onClick={() => {
                setTab(k)
                setFacet(allMethods)
                setOffset(0)
                setCursors([null])
              }}
            >
              {t(k)}
            </Button>
          ))}
        </div>
        {standalone ? (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Link href={`/${locale}/studio`} className="font-medium underline">
              {t('openStudio')}
            </Link>
            <CrossAppLink to="knowbench.methods" className="underline">
              {t('manageSources')}
            </CrossAppLink>
            <CrossAppLink to="knowmart.knowbots" className="underline">
              {t('browseMarket')}
            </CrossAppLink>
            <CrossAppLink to="knowmart.shop" className="underline">
              {t('openShop')}
            </CrossAppLink>
          </div>
        ) : null}
      </div>
      <DirectoryFacets
        shared={tab === 'shared'}
        value={facet}
        change={(v) => {
          setFacet(v)
          setOffset(0)
          setCursors([null])
        }}
        categories={filtered.data?.categories}
        total={filtered.data?.total}
      />
      {query.isError ? (
        <p role="alert">
          {t('failed')}{' '}
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t('retry')}
          </Button>
        </p>
      ) : query.isPending ? (
        <p role="status">{t('loading')}</p>
      ) : (
        <>
          <ul className="space-y-2">
            {methods.map((m) => {
              const refKey = `${m.reference.method_id}:${m.reference.version}`
              return (
                <li key={JSON.stringify(m.reference)} className="space-y-2 rounded-lg border p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{m.title}</strong> · v{m.reference.version}
                      <span className="text-muted-foreground ml-2 text-xs">
                        {t(`methodKind.${m.method_kind}`)}
                      </span>
                    </div>
                    {standalone && tab === 'owned' ? (
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <Link
                          className="inline-flex min-h-11 items-center underline"
                          href={`/${locale}/studio/${m.reference.method_id}?frozen=${m.reference.version}`}
                        >
                          {t('reviewFrozen')}
                        </Link>
                        {csrfToken ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={selfListed[refKey] === 'listed'}
                            onClick={async () => {
                              const status = await submitSelfListing(m.reference, csrfToken)
                              setSelfListed({ ...selfListed, [refKey]: status })
                            }}
                          >
                            {selfListed[refKey]
                              ? t(`selfStatus.${selfListed[refKey]}`)
                              : t('syncSelf')}
                          </Button>
                        ) : null}
                        {m.method_kind === 'expert' ? (
                          <CrossAppLink
                            to="knowbench.summonFormal"
                            values={formalVersion(m.reference)}
                            className="underline"
                          >
                            {t('tryInWorkbench')}
                          </CrossAppLink>
                        ) : (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setExpandedVariantRef(expandedVariantRef === refKey ? null : refKey)
                            }
                          >
                            {t('manageVariants')}
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </div>
                  {m.summary && <p className="text-sm">{m.summary}</p>}
                  {standalone &&
                  tab === 'owned' &&
                  m.method_kind === 'tool' &&
                  expandedVariantRef === refKey ? (
                    <ToolVariantsSubPanel
                      methodId={m.reference.method_id}
                      version={m.reference.version}
                      locale={locale}
                      csrfToken={csrfToken}
                    />
                  ) : null}
                  {tab === 'shared' && requestId && csrfToken && m.installations.length > 0 ? (
                    <label className="block text-xs">
                      {t('bindInstallation')}{' '}
                      <select
                        className="bg-background rounded border p-1"
                        value={m.selected ?? ''}
                        onChange={(e) => {
                          const found = m.installations.find((x) => x.asset_id === e.target.value)
                          if (found)
                            bindInstall.mutate({
                              reference: m.reference,
                              asset_id: found.asset_id,
                              revision: found.revision,
                            })
                        }}
                      >
                        <option value="">{t('chooseInstallation')}</option>
                        {m.installations.map((inst) => (
                          <option key={inst.asset_id} value={inst.asset_id}>
                            {inst.name}
                            {inst.account ? ` · ${inst.account}` : ''}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  <details className="text-xs">
                    <summary className="cursor-pointer">{t('version')}</summary>
                    <code className="break-all">
                      {m.reference.method_id} · {m.reference.digest}
                    </code>
                  </details>
                  {onPick && m.usable && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onPick({ reference: m.reference, title: m.title })}
                    >
                      {t('pick')}
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
          {!methods.length && <p>{t('empty')}</p>}
        </>
      )}
      {(tab === 'owned' || (tab === 'shared' && facet.kind)) && (
        <div className="flex gap-2">
          {offset > 0 && (
            <Button variant="outline" onClick={() => setOffset(offset - 30)}>
              {t('previous')}
            </Button>
          )}
          {(facet.kind ? filtered.data?.next != null : owned.data?.length === 30) && (
            <Button variant="outline" onClick={() => setOffset(offset + 30)}>
              {t('next')}
            </Button>
          )}
        </div>
      )}
      {tab === 'shared' && !facet.kind && (
        <div className="flex gap-2">
          {cursors.length > 1 && (
            <Button variant="outline" onClick={() => setCursors(cursors.slice(0, -1))}>
              {t('previous')}
            </Button>
          )}
          {next && (
            <Button variant="outline" onClick={() => setCursors([...cursors, next])}>
              {t('next')}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}

function ToolVariantsSubPanel({
  methodId,
  version,
  locale,
  csrfToken,
}: {
  methodId: string
  version: number
  locale: string
  csrfToken?: string
}) {
  const t = useTranslations('methodDirectory')
  const client = useQueryClient()
  const variants = useQuery({
    queryKey: ['directory-tool-variants', methodId, version],
    queryFn: () => listMethodVariants(methodId, version),
    retry: false,
  })
  const quickDirect = useMutation({
    mutationFn: () =>
      createMethodVariantDraft(
        methodId,
        {
          parent_version: version,
          variant_kind: 'direct',
          label: t('defaultDirectVariantLabel'),
        },
        csrfToken!,
      ),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['directory-tool-variants', methodId, version] })
    },
  })

  if (variants.isPending)
    return <p className="text-muted-foreground text-xs">{t('variantsLoading')}</p>
  if (variants.isError || !variants.data)
    return <p className="text-destructive text-xs">{t('failed')}</p>

  const { frozen_variants, draft_variants } = variants.data
  return (
    <div className="bg-muted/30 space-y-2 rounded-lg border p-3 text-xs">
      {frozen_variants.length === 0 && draft_variants.length === 0 ? (
        <p className="text-muted-foreground">{t('noVariantsYet')}</p>
      ) : null}
      {frozen_variants.map((fv) => {
        const vb = (fv.provenance as { variant?: { label?: string } })?.variant
        return (
          <div
            key={`${fv.method_id}:${fv.version}`}
            className="flex items-center justify-between gap-2"
          >
            <span>
              <strong>{vb?.label ?? fv.definition.capability_declaration.title}</strong> ·{' '}
              {t('frozenVariantTag', { version: fv.version })}
            </span>
            <CrossAppLink
              to="knowbench.summonFormal"
              values={formalVersion(fv)}
              className="underline"
            >
              {t('tryInWorkbench')}
            </CrossAppLink>
          </div>
        )
      })}
      {draft_variants.map((dv) => (
        <div key={dv.method_id} className="flex items-center justify-between gap-2">
          <span>
            <strong>{dv.variant?.label ?? dv.title}</strong> ·{' '}
            {t('draftVariantTag', { revision: dv.revision })}
          </span>
          <Link href={`/${locale}/studio/${dv.method_id}`} className="underline">
            {t('openVariantDraft')}
          </Link>
        </div>
      ))}
      {csrfToken ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={quickDirect.isPending}
          onClick={() => quickDirect.mutate()}
        >
          {t('quickDirectVariant')}
        </Button>
      ) : null}
    </div>
  )
}
