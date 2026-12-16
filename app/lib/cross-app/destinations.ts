import { defineDestinations } from '@/lib/cross-app/links'

// 这个应用会把用户带去的页面，都登记在这里。
export const destinations = defineDestinations({
  'knowservice.center': { target: 'knowservice', segments: ['dashboard'], params: ['section'] },
  'knowbench.summonFormal': {
    target: 'knowbench',
    segments: ['workbench'],
    params: ['mode', 'formal_method'],
  },
  'knowbench.methods': { target: 'knowbench', segments: ['workbench', 'methods'] },
  'knowbench.settings': { target: 'knowbench', segments: ['workbench', 'settings'] },
  'knowbench.machines': { target: 'knowbench', segments: ['workbench', 'machines'] },
  'knowbase.library': { target: 'knowbase', segments: ['library'] },
  'knowmart.shop': { target: 'knowmart', segments: ['shop'] },
  'knowmart.knowbots': { target: 'knowmart', segments: ['knowbots'] },
  'knowmart.formalDetail': {
    target: 'knowmart',
    segments: ['knowbots', 'formal', ':listing_id'],
  },
  'knowmart.demands': { target: 'knowmart', segments: ['publish', 'expert'] },
})

export type DestinationKey = keyof typeof destinations
