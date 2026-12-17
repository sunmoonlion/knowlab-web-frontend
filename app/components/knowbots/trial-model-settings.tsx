'use client'

import { useTranslations } from 'next-intl'
import type {
  TrialChoices,
  TrialModelPreview,
  FormalExecutionResult,
} from '@/contracts/formal-method-execution'

type Option = NonNullable<TrialModelPreview['rows'][number]['selected']>
const key = (o: Option) => JSON.stringify([o.credential_id, o.model])
function Description({ item }: { item: Option }) {
  const t = useTranslations('formalExecution')
  return (
    <div className="space-y-1 text-sm [overflow-wrap:anywhere]">
      <p>
        {item.connection_name ?? t('platformModel')} · {item.provider} · {item.model}
      </p>
      {item.credential_id ? (
        <p>{t('accountRevision', { id: item.credential_id, version: item.revision! })}</p>
      ) : null}
      <p>{t('destination', { value: item.destination || t('platformModel') })}</p>
      {item.family ? <p>{t('family', { value: item.family })}</p> : null}
      <p>{item.maximum === null ? t('unknownCost') : t('maxPerCall', { value: item.maximum })}</p>
      {item.price_as_of ? <p>{t('priceSource', { value: item.price_as_of })}</p> : null}
    </div>
  )
}
export function TrialModelSettings({
  review,
  choices,
  change,
}: {
  review: TrialModelPreview
  choices: TrialChoices
  change: (next: TrialChoices) => void
}) {
  const t = useTranslations('formalExecution')
  if (!review.rows.length && !review.issues.length) return null
  return (
    <div className="min-w-0 space-y-3 rounded-lg border p-3 [overflow-wrap:anywhere]">
      <h3 className="font-semibold">{t('trialModels')}</h3>
      <p className="text-sm">{t('onlyThisRun')}</p>
      {review.maximum !== null ? <p>{t('totalCap', { value: review.maximum })}</p> : null}
      {review.rows.map((r) => {
        const selected = choices[r.role]
        const adjustable = selected || r.options.length > 1 || (!r.selected && r.options.length > 0)
        const changed = r.inherited && r.selected && key(r.inherited) !== key(r.selected)
        return (
          <div key={r.role} className="space-y-2">
            <h4>
              {t(r.role)} · {t(r.source ?? r.inherited_source)}
            </h4>
            {r.selected ? <Description item={r.selected} /> : null}
            {changed && r.inherited ? (
              <p className="text-muted-foreground text-sm">
                {t('inheritedTerms', {
                  account: r.inherited.connection_name ?? t('platformModel'),
                  model: r.inherited.model,
                  endpoint: r.inherited.destination || t('platformModel'),
                  cost:
                    r.inherited.maximum === null
                      ? t('unknownCost')
                      : t('maxPerCall', { value: r.inherited.maximum }),
                })}
              </p>
            ) : null}
            {r.issue ? (
              <p role="alert">
                {t(
                  r.issue === 'account_required'
                    ? 'selectAccount'
                    : r.issue === 'executor_required'
                      ? 'checkExecutor'
                      : r.issue === 'family_unverified' ||
                          r.issue === 'different_family_unavailable'
                        ? 'checkFamily'
                        : 'unavailable',
                )}
              </p>
            ) : null}
            {adjustable ? (
              <details>
                <summary className="min-h-11 cursor-pointer py-2">
                  {t('adjustRole', { role: t(r.role) })}
                </summary>
                <label className="block">
                  {t('chooseRoute')}
                  <select
                    value={selected ? JSON.stringify([selected.credential_id, selected.model]) : ''}
                    className="bg-background mt-1 block min-h-11 w-full max-w-full min-w-0 rounded border p-2"
                    onChange={(e) => {
                      const option = r.options.find((o) => key(o) === e.target.value)
                      const next = { ...choices }
                      if (option?.credential_id)
                        next[r.role] = { credential_id: option.credential_id, model: option.model }
                      else delete next[r.role]
                      change(next)
                    }}
                  >
                    <option value="">
                      {t(r.inherited_source)} · {r.inherited?.model ?? t('unavailable')}
                    </option>
                    {selected &&
                    !r.options.some(
                      (o) =>
                        o.credential_id === selected.credential_id && o.model === selected.model,
                    ) ? (
                      <option
                        disabled
                        value={JSON.stringify([selected.credential_id, selected.model])}
                      >
                        {t('unavailable')}
                      </option>
                    ) : null}
                    {r.options.map((o) => (
                      <option key={key(o)} value={key(o)}>
                        {o.connection_name} · {o.provider} · {o.model} ·{' '}
                        {o.credential_id?.slice(-8)}
                      </option>
                    ))}
                  </select>
                </label>
              </details>
            ) : null}
          </div>
        )
      })}
      {review.issues.length ? (
        <p role="alert">
          {t(review.issues.includes('budget_exceeded') ? 'lowCaseBudget' : 'checkRoles')}
        </p>
      ) : null}
    </div>
  )
}
export function TrialModelReceipt({
  models,
}: {
  models: NonNullable<FormalExecutionResult['models']>
}) {
  const t = useTranslations('formalExecution')
  return (
    <details className="space-y-2 rounded border p-3">
      <summary className="min-h-11 cursor-pointer">{t('confirmedModels')}</summary>
      {(['executor', 'reviewer'] as const).map((role) => {
        const pin = models.roles[role]
        return pin ? (
          <div key={role}>
            <h4>
              {t(role)} · {t(pin.source)}
            </h4>
            <Description item={pin} />
          </div>
        ) : null
      })}
    </details>
  )
}
