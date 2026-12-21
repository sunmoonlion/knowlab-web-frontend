import { expect, it } from 'vitest'
import {
  reviewExtraction,
  validExtraction,
  type Suggested,
} from '@/components/knowbots/program-wiring'

const field: Suggested['inputs'][string] = {
  description: '截止日',
  schema: { type: 'string', format: 'date' },
  required: true,
  meaning: { domain_id: 'calendar' },
  on_missing: 'fail',
}
const inputs = { as_of: field }
const source = { inputs, program_extraction: { anchors: { as_of: '结算日' } } }

it('keeps exact reviewed labels even if schema keys are reordered', () => {
  const current = reviewExtraction(
    source,
    { as_of: { ...field, schema: { format: 'date', type: 'string' } } },
    true,
  )
  expect(current).toEqual({ plan: source.program_extraction, removed: [] })
  expect(validExtraction(inputs, current!.plan)).toBe(true)
  expect(reviewExtraction({ inputs }, inputs, true)).toBeUndefined()
})

it.each<[string, Suggested['inputs'], boolean]>([
  ['another program', inputs, false],
  ['missing input', {}, true],
  ['required flag', { as_of: { ...field, required: false } }, true],
  ['different schema', { as_of: { ...field, schema: { type: 'string', maxLength: 12 } } }, true],
  ['different meaning', { as_of: { ...field, meaning: { domain_id: 'billing' } } }, true],
  ['fixed provenance', { as_of: { ...field, source_policy: { mode: 'verified_step' } } }, true],
  [
    'material evidence',
    { as_of: { ...field, source_policy: { mode: 'pinned_material_lineage' } } },
    true,
  ],
])('does not copy labels or silently change the executor on %s', (_, next, related) => {
  const result = reviewExtraction(source, next, related)!
  expect(result).toEqual({ plan: { anchors: {} }, removed: ['as_of'] })
  expect(validExtraction(next, result.plan)).toBe(false)
  expect(source.program_extraction.anchors.as_of).toBe('结算日')
})
