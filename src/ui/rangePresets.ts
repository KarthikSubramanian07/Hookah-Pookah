import type { VariantId } from '../engine/variants.ts'

export interface RangePreset {
  label: string
  text: string
}

/** One-tap ranges for the editor. Short deck has no cards below a six, so its pairs and connectors start higher. */
export function rangePresets(variant: VariantId): RangePreset[] {
  const short = variant === 'shortdeck'
  return [
    { label: 'Top 5%', text: '5%' },
    { label: '10%', text: '10%' },
    { label: '20%', text: '20%' },
    { label: '35%', text: '35%' },
    { label: 'Pairs', text: short ? '66+' : '22+' },
    { label: 'Broadway', text: 'TT+, ATs+, KTs+, QTs+, JTs, ATo+, KTo+, QTo+, JTo' },
    { label: 'Suited connectors', text: short ? 'T9s-76s' : 'T9s-54s' },
    { label: 'Any two', text: 'random' },
  ]
}
