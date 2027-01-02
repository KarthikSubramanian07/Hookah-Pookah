import { AxeBuilder } from '@axe-core/playwright'
import { type Page, expect, test } from '@playwright/test'

const summaryValue = (page: Page, name: string) => page.locator('.answer-bar').filter({ hasText: name }).locator('.answer-bar-value')
const methodNote = (page: Page) => page.locator('.method-note')
const openRangeEditor = (page: Page) => page.getByRole('button', { name: 'Edit range' }).click()

async function waitDone(page: Page) {
  await expect(page.locator('.answer')).toHaveAttribute('data-state', 'done', { timeout: 45_000 })
}

test.describe('calculator', () => {
  test('default spot resolves exactly with a plain-language answer', async ({ page }) => {
    await page.goto('/holdem')
    await waitDone(page)
    await expect(methodNote(page)).toHaveText('Exact: every possible deal was checked')
    await expect(page.locator('.answer-big')).toHaveText('46.2%')
    await expect(page.locator('.answer .verdict')).toHaveText('Coin flip')
    await expect(summaryValue(page, 'You')).toHaveText('46.21%')
    await expect(summaryValue(page, 'Opponent 1')).toHaveText('53.79%')
  })

  test('simple mode hides advanced tools until switched on', async ({ page }) => {
    await page.goto('/holdem')
    await waitDone(page)
    await expect(page.getByRole('button', { name: 'Range' })).toHaveCount(0)
    await expect(page.locator('#quick')).toHaveCount(0)
    await expect(page.getByRole('group', { name: 'Dead cards' })).toHaveCount(0)
    await expect(page.locator('.chances-table')).toHaveCount(0)
    await expect(page.locator('.chance-list')).toBeVisible()
    await page.getByRole('switch', { name: /Advanced/ }).check()
    await expect(page.getByRole('button', { name: 'Range' }).first()).toBeVisible()
    await expect(page.locator('#quick')).toBeVisible()
    await expect(page.getByRole('group', { name: 'Dead cards' })).toBeVisible()
    await expect(page.locator('.chances-table')).toBeVisible()
    await page.reload()
    await expect(page.getByRole('switch', { name: /Advanced/ })).toBeChecked()
  })

  test('quick spot entry loads a matchup and updates the URL', async ({ page }) => {
    await page.goto('/holdem')
    await waitDone(page)
    await page.keyboard.press('/')
    await page.keyboard.type('AsAh vs KsKh')
    await page.keyboard.press('Enter')
    await waitDone(page)
    await expect(summaryValue(page, 'You')).toHaveText('82.64%')
    await expect(page).toHaveURL(/\/holdem\?p=AsAh&p=KsKh$/)
    await page.locator('#quick').fill('AhAh vs KK')
    await page.locator('#quick').press('Enter')
    await expect(page.locator('#quick-help')).toHaveText(/Ah appears twice/)
  })

  test('shared URLs restore the full spot', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=r:QQ%2B,AKs&b=Qh7h2c&d=3s')
    await waitDone(page)
    await expect(page.getByRole('switch', { name: /Advanced/ })).toBeChecked()
    await openRangeEditor(page)
    await expect(page.locator('#range-1')).toHaveValue('QQ+,AKs')
    await expect(page.getByRole('button', { name: /Flop card 1: Queen of hearts/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Dead card 1: Three of spades/ })).toBeVisible()
    await expect(methodNote(page)).toHaveText(/^Exact/)
  })

  test('cards can be typed straight into slots and moved between owners', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=QsQd')
    await waitDone(page)
    const slot = page.getByRole('button', { name: /^You card 1:/ })
    await slot.focus()
    await page.keyboard.press('Backspace')
    await expect(slot).toHaveAccessibleName(/empty/)
    await page.keyboard.type('7c')
    await expect(slot).toHaveAccessibleName(/Seven of clubs/)
    await waitDone(page)
    await expect(page).toHaveURL(/p=7cKh/)

    // Picking a card that player 2 holds moves it to the hero.
    await slot.click()
    const picker = page.getByRole('dialog', { name: /Pick a card/ })
    await expect(picker).toBeVisible()
    await picker.getByRole('gridcell', { name: /Queen of spades, in use by Opp 1/ }).click()
    await expect(page.getByRole('button', { name: /^Opponent 1 card 1: empty/ })).toBeVisible()
    await expect(page).toHaveURL(/p=QsKh&p=\?Qd/)
  })

  test('the picker supports keyboard selection and closes with Escape', async ({ page }) => {
    await page.goto('/holdem?p=??&p=QsQd')
    await page.getByRole('button', { name: /^You card 1:/ }).click()
    const picker = page.getByRole('dialog', { name: /Pick a card/ })
    await page.keyboard.type('ah')
    await expect(page.getByRole('button', { name: /^You card 1: Ace of hearts/ })).toBeVisible()
    // Picker advanced to the second slot.
    await page.keyboard.type('kh')
    await expect(page.getByRole('button', { name: /^You card 2: King of hearts/ })).toBeVisible()
    await expect(picker).toBeHidden()
    await waitDone(page)
    await expect(summaryValue(page, 'You')).toHaveText('46.21%')
  })

  test('Monte Carlo shows an interval and stops at the target', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=??&p=??&p=??')
    await waitDone(page)
    await expect(methodNote(page)).toHaveText(/^Estimate, accurate to ±0\.\d+%/)
    const value = Number((await summaryValue(page, 'You').textContent())!.replace('%', ''))
    // AKs against three random hands: 41.43% (seeded 20M-trial reference in preflopRanking.ts).
    expect(Math.abs(value - 41.43)).toBeLessThan(0.3)
    await page.getByRole('switch', { name: /Advanced/ }).check()
    await expect(page.locator('.answer-bar-ci').first()).toBeVisible()
  })

  test('Stop never passes the previous hand off as the answer to the new one', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=??&p=??&p=??')
    await waitDone(page)
    await page.getByRole('switch', { name: /Advanced/ }).check()
    await page.getByRole('button', { name: '±0.02%' }).click()
    await page.locator('#quick').fill('7c2d vs random vs random vs random')
    // Press Stop the instant it is offered for the new hand, in the page so no frame is missed.
    await page.evaluate(() => {
      let changed = false
      const timer = setInterval(() => {
        if (!changed) changed = document.querySelector<HTMLElement>('.answer')!.dataset.state === 'running' && location.search.includes('7c2d')
        const stop = document.querySelector<HTMLButtonElement>('.answer-meta button')
        if (!changed || !stop) return
        clearInterval(timer)
        stop.click()
      }, 1)
    })
    await page.locator('#quick').press('Enter')
    await expect(page).toHaveURL(/p=7c2d/)
    await waitDone(page)
    await expect(methodNote(page)).toHaveText(/^Estimate, accurate to/)
    // 7-2 offsuit against three random hands wins about 14%; the previous hand won about 41%.
    const value = Number((await page.locator('.answer-big').textContent())!.replace('%', ''))
    expect(Math.abs(value - 14.3)).toBeLessThan(3)
  })

  test('a slow exact hand shows no number until every deal is counted', async ({ page }) => {
    await page.addInitScript(() => {
      const seen = new Set<string>()
      Object.assign(window, { seen })
      const note = () => {
        const text = (selector: string) => document.querySelector(selector)?.textContent ?? ''
        const answer = document.querySelector<HTMLElement>('.answer')
        if (answer) seen.add([answer.dataset.state, text('.answer-big'), text('.method-note'), text('.potodds-verdict')].join(' / '))
        requestAnimationFrame(note)
      }
      note()
    })
    await page.goto('/holdem?p=AhKh&p=??&p=??&b=Jh7h2cQd')
    await waitDone(page)
    await expect(page.locator('.answer-big')).toHaveText('47.0%')
    const running = await page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen].filter((s) => s.startsWith('running')))
    expect(running).toContain('running / ·· / Checking every possible deal… / ')
    expect(running.filter((s) => /\d%|Exact/.test(s))).toEqual([])
  })

  test('stopping early on the flop still checks the next cards', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=??&p=??&p=??&b=Jh7h2c')
    await page.getByRole('switch', { name: /Advanced/ }).check()
    await page.getByRole('button', { name: '±0.02%' }).click()
    await page.locator('.answer-meta').getByRole('button', { name: 'Stop' }).click()
    await waitDone(page)
    await expect(page.locator('.nextcard-cell:not(.is-used)').filter({ hasText: /^\d+$/ })).toHaveCount(47, { timeout: 30_000 })
  })

  test('switching games keeps clean routes and history', async ({ page }) => {
    await page.goto('/holdem')
    await waitDone(page)
    await page.getByRole('link', { name: 'PLO4' }).click()
    await expect(page).toHaveURL(/\/plo\?/)
    await waitDone(page)
    await expect(summaryValue(page, 'You')).toHaveText('61.48%')
    await expect(page.getByRole('button', { name: 'Range' })).toHaveCount(0)
    await page.goBack()
    await expect(page).toHaveURL(/\/holdem/)
    await waitDone(page)
    await expect(summaryValue(page, 'You')).toHaveText('46.21%')
  })

  test('short deck rule sets change the result', async ({ page }) => {
    await page.goto('/short-deck?p=AsAh&p=KsKh')
    await waitDone(page)
    await expect(summaryValue(page, 'You')).toHaveText('74.96%')
    await page.getByRole('button', { name: 'Classic rules' }).click()
    await waitDone(page)
    await expect(summaryValue(page, 'You')).toHaveText('75.02%')
    await expect(page).toHaveURL(/rules=classic/)
  })

  test('painting the range grid rewrites the range', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=r:AA')
    await waitDone(page)
    await openRangeEditor(page)
    const kk = page.locator('.range-cell', { hasText: /^KK$/ })
    const qq = page.locator('.range-cell', { hasText: /^QQ$/ })
    const a = await kk.boundingBox()
    const b = await qq.boundingBox()
    await page.mouse.move(a!.x + a!.width / 2, a!.y + a!.height / 2)
    await page.mouse.down()
    await page.mouse.move(b!.x + b!.width / 2, b!.y + b!.height / 2, { steps: 6 })
    await page.mouse.up()
    await expect(page.locator('#range-1')).toHaveValue('QQ+')
    await page.getByRole('button', { name: '50%' }).click()
    await page.locator('.range-cell', { hasText: /^AKs$/ }).click()
    await expect(page.locator('#range-1')).toHaveValue('QQ+, AKs:50%')
    await expect(page.locator('.range-meta')).toContainText('20 combos')
    // Undo reverts the last paint.
    await page.locator('body').click({ position: { x: 5, y: 300 } })
    await page.keyboard.press('ControlOrMeta+z')
    await expect(page.locator('#range-1')).toHaveValue('QQ+')
  })

  test('percent slider and presets build ranges', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=r:AA')
    await openRangeEditor(page)
    await page.getByRole('button', { name: 'Top 5%' }).click()
    await expect(page.locator('#range-1')).toHaveValue('5%')
    await expect(page.locator('.range-meta')).toContainText(/6[0-9] combos/)
    await page.getByRole('slider', { name: 'Range ends at percent' }).fill('30')
    await expect(page.locator('#range-1')).toHaveValue('30%')
  })

  test('next card heatmap covers every turn card and deals on click', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=QsQd&b=Jh7h2c')
    await waitDone(page)
    const cells = page.locator('.nextcard-cell:not(.is-used)')
    await expect(cells).toHaveCount(45)
    await expect(page.locator('.nextcard-summary')).toContainText('improve your chances', { timeout: 30_000 })
    await expect(cells.filter({ hasText: /^\d+$/ })).toHaveCount(45, { timeout: 30_000 })
    await page.getByRole('gridcell', { name: /^Ten of hearts: 100.0% to win/ }).click()
    await expect(page).toHaveURL(/b=Jh7h2cTh/)
    await waitDone(page)
    await expect(page.getByRole('heading', { name: 'Which river cards help you?' })).toBeVisible()
  })

  test('sampled next-card numbers say how accurate they are', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=??&p=??&b=Jh7h2c')
    const numbers = page.locator('.nextcard-cell:not(.is-used)').filter({ hasText: /^\d+$/ })
    const foot = page.locator('.nextcard .section-foot')
    await expect(numbers).toHaveCount(47, { timeout: 45_000 })
    await expect(foot).toHaveText(/These are estimates, accurate to about ±0\.\d points\.$/)
    await expect(numbers.first()).toHaveAttribute('title', /: \d+% \([+-]\d+\)$/)
    // Few enough deals to count them all: no margin, and the decimal is back.
    await page.goto('/holdem?p=AhKh&p=QsQd&b=Jh7h2c')
    await expect(numbers).toHaveCount(45, { timeout: 45_000 })
    await expect(foot).not.toContainText('estimates')
    await expect(numbers.first()).toHaveAttribute('title', /: \d+\.\d% \([+-]\d+\.\d\)$/)
  })

  test('pot odds gives a verdict', async ({ page }) => {
    await page.goto('/holdem?p=AsAh&p=KsKh')
    await waitDone(page)
    await page.getByText('Should I call?').click()
    await expect(page.locator('.potodds-verdict')).toHaveText('Calling makes money in the long run')
    await page.getByLabel('To call').fill('1000')
    await expect(page.locator('.potodds-verdict')).toHaveText('Calling loses money in the long run')
  })

  test('explains invalid spots without breaking', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=r:AA')
    await openRangeEditor(page)
    await page.locator('#range-1').fill('zzz')
    await expect(page.locator('.player-problem')).toHaveText('Range has no valid hands')
    await expect(page.locator('.answer-blocker')).toHaveText('Opponent 1: range has no valid hands.')
    await page.locator('#range-1').fill('KK')
    await waitDone(page)
    await expect(page.locator('.answer-big')).toBeVisible()
  })

  test('has no detectable accessibility violations', async ({ page }) => {
    await page.goto('/holdem?p=AhKh&p=QsQd&b=Jh7h2c')
    await waitDone(page)
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([])
  })
})

test.describe('site', () => {
  test('route pages carry their own SEO metadata', async ({ page }) => {
    await page.goto('/plo')
    await expect(page).toHaveTitle(/PLO/)
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://hookah-pookah.pages.dev/plo')
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /og\.png$/)
  })

  test('clean routes answer directly without redirects', async ({ request }) => {
    for (const path of ['/holdem', '/short-deck', '/plo', '/plo5']) {
      const res = await request.get(`${path}?p=AhKh`, { maxRedirects: 0 })
      expect(res.status(), path).toBe(200)
      expect(await res.text()).toContain(`<link rel="canonical" href="https://hookah-pookah.pages.dev${path}"`)
    }
  })

  test('robots, sitemap and security headers are served', async ({ request }) => {
    const robots = await request.get('/robots.txt')
    expect(await robots.text()).toContain('Sitemap: https://hookah-pookah.pages.dev/sitemap.xml')
    const sitemap = await request.get('/sitemap.xml')
    const sitemapBody = await sitemap.text()
    expect(sitemapBody).toContain('<loc>https://hookah-pookah.pages.dev/short-deck</loc>')
    expect(sitemapBody).toContain('<loc>https://hookah-pookah.pages.dev/about</loc>')
    expect(sitemapBody).toContain('<loc>https://hookah-pookah.pages.dev/contact</loc>')
    expect(sitemapBody).toContain('<loc>https://hookah-pookah.pages.dev/privacy</loc>')
    const home = await request.get('/holdem')
    expect(home.headers()['content-security-policy']).toContain("worker-src 'self'")
    expect(home.headers()['x-content-type-options']).toBe('nosniff')
    expect(home.headers()['vary'] || '').toMatch(/Accept/i)
  })

  test('no console errors or CSP violations during a full session', async ({ page }) => {
    const errors: string[] = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto('/holdem?p=AhKh&p=??&p=??&b=Jh7h2c')
    await waitDone(page)
    await expect(page.locator('.nextcard-cell').filter({ hasText: /^\d+$/ }).first()).toBeVisible({ timeout: 30_000 })
    expect(errors).toEqual([])
  })
})
