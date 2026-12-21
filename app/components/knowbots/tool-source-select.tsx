import { hashKey } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import type { FormalSource } from '@/contracts/formal-methods'
import type { toolResources } from '@/lib/knowbots/formal-methods'

const filters = ['all', 'mcp', 'skill', 'program'] as const
type Filter = (typeof filters)[number]
type Resources = Awaited<ReturnType<typeof toolResources>>

function category(kind: FormalSource['kind']) {
  switch (kind) {
    case 'skill_script':
    case 'skill_instruction':
      return 'skill'
    case 'mcp':
      return 'mcp'
    case 'registered_script':
      return 'program'
    default:
      return null
  }
}

export function ToolSourceSelect({
  resources,
  selected,
  onPick,
}: {
  resources: Resources | undefined
  selected: FormalSource | null
  onPick: (choice: FormalSource | null) => void
}) {
  const t = useTranslations('studio')
  const [filter, setFilter] = useState<Filter>('all')
  // Labels are positional. Pair them before filtering or retaining a selection.
  const options = (resources?.items ?? []).map((source, i) => ({
    source,
    label: resources?.labels[i],
    matches: filter === 'all' || category(source.kind) === filter,
  }))
  const current =
    selected && options.find(({ source }) => hashKey([source]) === hashKey([selected]))
  const visible = options.filter((option) => option.matches || option === current)
  return (
    <>
      <details className="rounded-lg border px-3 text-sm [overflow-wrap:anywhere]">
        <summary className="min-h-11 cursor-pointer py-3">
          <span className="font-medium">{t('sourceHelp.question')}</span> {t('sourceHelp.brief')}
        </summary>
        <ul className="list-disc space-y-2 pb-3 pl-4">
          {(['mail', 'checks', 'dates', 'entry'] as const).map((key) => (
            <li key={key}>{t(`sourceHelp.examples.${key}`)}</li>
          ))}
        </ul>
      </details>
      <div role="group" aria-label={t('sourceHelp.group')} className="flex flex-wrap gap-2">
        {filters.map((key) => (
          <Button
            type="button"
            key={key}
            aria-pressed={filter === key}
            variant={filter === key ? 'default' : 'outline'}
            className="min-h-11"
            onClick={() => setFilter(key)}
          >
            {t(`sourceHelp.filters.${key}`)}
          </Button>
        ))}
      </div>
      <label className="block min-w-0 text-sm">
        {t('selectBoundSource')}
        <select
          className="bg-background mt-1 block min-h-11 w-full max-w-full min-w-0 rounded-md border px-3 py-2 text-sm"
          disabled={!resources}
          value={current ? JSON.stringify(current.source) : ''}
          onChange={(e) => {
            if (!e.target.value) return onPick(null)
            const picked = visible.find(
              ({ source, matches }) =>
                matches &&
                source.license_basis !== 'pending' &&
                JSON.stringify(source) === e.target.value,
            )
            if (picked) onPick(picked.source)
          }}
        >
          <option value="">{t('chooseSourceOption')}</option>
          {visible.map(({ source: s, label, matches }) => {
            const value = JSON.stringify(s)
            return (
              <option
                key={value}
                value={value}
                disabled={!matches || s.license_basis === 'pending'}
              >
                {[
                  !matches && t('sourceHelp.current'),
                  s.license_basis === 'pending' && t('licensePending'),
                  s.kind === 'registered_script' &&
                    s.license_basis !== 'pending' &&
                    t(s.license_basis === 'owner' ? 'ownProgram' : 'platformProgram'),
                  s.kind === 'mcp' && 'MCP',
                  s.kind === 'skill_instruction' && 'Skill',
                  s.kind === 'skill_script' && t('sourceHelp.attached'),
                  label && 'recommended' in label && label.recommended && t('recommendedVersion'),
                  label?.title,
                  s.entry,
                  'v' + s.version,
                  s.source,
                  label?.purpose,
                  label?.category,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </option>
            )
          })}
        </select>
      </label>
      {resources && !options.some((o) => o.matches) && (
        <p role="status" className="text-sm">
          {t('sourceHelp.empty')}
        </p>
      )}
      {visible.some((o) => o.source.license_basis === 'pending') && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('licensePendingHint')}
        </p>
      )}
    </>
  )
}
