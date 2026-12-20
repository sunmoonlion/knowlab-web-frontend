'use client'

import { useTranslations } from 'next-intl'
import type { FormalDefinition } from '@/contracts/formal-methods'

type Outputs = Extract<FormalDefinition['procedure'], { kind: 'direct' }>['outputs']

export function DeliveryOutputs({
  outputs,
  selected,
  domain,
  disabled,
  onSelect,
}: {
  outputs: Outputs
  selected: string[]
  domain: string
  disabled: boolean
  onSelect: (names: string[], primary?: Outputs[string]) => void
}) {
  const t = useTranslations('studio')
  const [first, ...others] = selected
  const slot = Object.hasOwn(outputs, first) ? outputs[first] : undefined
  const names = Object.keys(outputs)
  const aligned = !!slot?.meaning.domain_id && slot.meaning.domain_id === domain
  const additional = others.filter((name) => names.includes(name))
  return (
    <fieldset
      className="bg-muted min-w-0 space-y-2 rounded-lg p-3 text-sm sm:col-span-3"
      disabled={disabled}
    >
      <label className="block">
        {t('deliveryPrimary')}
        <select
          className="bg-background mt-1 min-h-11 w-full rounded-md border p-2"
          value={aligned ? first : ''}
          onChange={(e) => {
            const name = e.target.value
            onSelect([name, ...additional.filter((n) => n !== name)], outputs[name])
          }}
        >
          <option value="" disabled>
            {t('deliveryChoose')}
          </option>
          {names
            .filter((name) => outputs[name].meaning.domain_id)
            .map((name) => (
              <option key={name} value={name}>
                {name} · {outputs[name].meaning.domain_id}
              </option>
            ))}
        </select>
      </label>
      <p>{t('deliveryAlign')}</p>
      {additional.length !== others.length && (
        <p role="alert">
          {t('deliveryMissing', { names: others.filter((n) => !names.includes(n)).join(', ') })}
        </p>
      )}
      {aligned && names.length > 1 && (
        <>
          <p>{t('deliveryAlso')}</p>
          <div className="grid min-w-0 gap-x-3 sm:grid-cols-2">
            {names
              .filter((name) => name !== first)
              .map((name) => (
                <label key={name} className="flex min-h-11 items-center gap-2 break-all">
                  <input
                    type="checkbox"
                    checked={additional.includes(name)}
                    onChange={(e) =>
                      onSelect([
                        first,
                        ...(e.target.checked
                          ? [...additional, name]
                          : additional.filter((n) => n !== name)),
                      ])
                    }
                  />
                  {name}
                </label>
              ))}
          </div>
        </>
      )}
    </fieldset>
  )
}
