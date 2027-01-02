import { describe, expect, it } from 'vitest'
import { Z95, halfWidthText } from '../src/ui/format.ts'

describe('halfWidthText', () => {
  const shown = (halfWidth: number) => halfWidthText(halfWidth / 100 / Z95)

  it('rounds up so the stated margin never understates the error', () => {
    expect(shown(0.149)).toBe('0.2')
    expect(shown(0.341)).toBe('0.4')
    expect(shown(0.0912)).toBe('0.10')
    expect(shown(0.0141)).toBe('0.02')
  })

  it('leaves the precision targets as they are', () => {
    expect(shown(0.5)).toBe('0.5')
    expect(shown(0.1)).toBe('0.1')
    expect(shown(0.02)).toBe('0.02')
  })
})
