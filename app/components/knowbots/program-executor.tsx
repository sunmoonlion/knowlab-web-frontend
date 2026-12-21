'use client'

import { useTranslations } from 'next-intl'
import type { ProgramExtraction, ToolProgram } from '@/contracts/formal-methods'
import { eligible, supportedCaller, validExtraction } from './program-wiring'

type Inputs = NonNullable<ToolProgram['suggested']>['inputs']

export function ProgramAccess({ access }: { access: ToolProgram['program_access'] }) {
  const t = useTranslations('programExecutor')
  if (!access) return <p role="alert">{t('unavailable')}</p>
  return (
    <section className="bg-muted min-w-0 space-y-1 rounded-md p-3 [overflow-wrap:anywhere]">
      <h5 className="font-semibold">{t('permission')}</h5>
      <TransferPreview transfer={access.data_transfer} />
      <p>{t('separate')}</p>
    </section>
  )
}

export function TransferPreview({
  transfer,
}: {
  transfer: NonNullable<ToolProgram['program_access']>['data_transfer']
}) {
  const t = useTranslations('programExecutor')
  return (
    <>
      <p>{t('use', { purpose: transfer.purpose })}</p>
      <p>{t('destination', { destination: transfer.destination })}</p>
      <p>
        {transfer.argument_fields.length
          ? t('fields', { fields: transfer.argument_fields.join(', ') })
          : t('noTransferFields')}
      </p>
    </>
  )
}

export function ProgramExecutor({
  inputs,
  callerLimit,
  plan,
  onChange,
}: {
  inputs: Inputs
  callerLimit?: ToolProgram['caller_limit']
  plan?: ProgramExtraction
  onChange?: (value: ProgramExtraction | undefined) => void
}) {
  const t = useTranslations('programExecutor')
  const names = Object.keys(inputs)
  const locked = names.filter(
    (key) => !eligible(inputs[key]) || !Object.hasOwn(plan?.anchors ?? {}, key),
  )
  const blocked = Object.keys(plan?.anchors ?? {}).filter(
    (key) => !Object.hasOwn(inputs, key) || !eligible(inputs[key]),
  )
  const canExtract = names.some((key) => eligible(inputs[key]))
  const supported = supportedCaller(callerLimit, plan)
  const change = (name: string, label: string | undefined) => {
    const anchors = { ...plan?.anchors }
    if (label === undefined) delete anchors[name]
    else anchors[name] = label
    onChange?.({ anchors })
  }
  return (
    <fieldset className="min-w-0 space-y-2 rounded-lg border p-3 text-sm [overflow-wrap:anywhere]">
      <legend className="px-1 font-medium">{t('title')}</legend>
      {callerLimit && <p>{t(callerLimit === 'codex' ? 'onlyCodex' : 'onlyRuntime')}</p>}
      {onChange ? (
        <label className="block">
          {t('choose')}
          <select
            className="bg-background mt-1 block min-h-11 w-full rounded border p-2"
            value={!supported ? '' : plan ? 'codex' : 'runtime'}
            onChange={(e) => onChange(e.target.value === 'runtime' ? undefined : { anchors: {} })}
          >
            {!supported && (
              <option value="" disabled>
                {t('chooseAgain')}
              </option>
            )}
            <option value="runtime" disabled={callerLimit === 'codex'}>
              {t('runtime')}
            </option>
            <option value="codex" disabled={!canExtract || callerLimit === 'runtime'}>
              {t('codex')}
            </option>
          </select>
        </label>
      ) : (
        <strong>{t(plan ? 'codex' : 'runtime')}</strong>
      )}
      {supported ? (
        <p>{t(plan ? 'instructions' : 'direct')}</p>
      ) : (
        <p role="alert">{t(plan ? 'priorCodex' : 'priorRuntime')}</p>
      )}
      {!canExtract && <p>{t('noFields')}</p>}
      {supported &&
        plan &&
        names.map((name) => {
          if (!eligible(inputs[name])) return null
          const selected = Object.hasOwn(plan.anchors, name)
          if (!onChange)
            return selected ? (
              <p key={name}>
                {name} · {plan.anchors[name]}
              </p>
            ) : null
          return (
            <div key={name} className="min-w-0 border-t">
              <label className="flex min-h-11 items-center gap-2">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={(e) => change(name, e.target.checked ? '' : undefined)}
                />
                {t('extract', { name })}
              </label>
              {selected && (
                <label className="block">
                  {t('label', { name })}
                  <input
                    className="bg-background mt-1 block min-h-11 w-full rounded border p-2"
                    maxLength={100}
                    value={plan.anchors[name]}
                    onChange={(e) => change(name, e.target.value)}
                  />
                </label>
              )}
            </div>
          )
        })}
      {plan && locked.length > 0 && <p>{t('locked', { names: locked.join(', ') })}</p>}
      {blocked.map((name) => (
        <div key={name} role="alert">
          {t('blocked', { name })}
          {onChange && (
            <button
              type="button"
              className="min-h-11 px-2 underline"
              onClick={() => change(name, undefined)}
            >
              {t('removeLabel', { name })}
            </button>
          )}
        </div>
      ))}
      {plan && !blocked.length && !validExtraction(inputs, plan) && (
        <p role="alert">{t('invalid')}</p>
      )}
    </fieldset>
  )
}
