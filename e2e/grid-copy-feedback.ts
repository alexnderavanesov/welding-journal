import { expect, type Locator } from '@playwright/test'

export async function expectGridCopyFlash(cell: Locator) {
  await expect.poll(() => cell.evaluate(el => ({
    active: el.getAnimations().some(animation => animation.id === 'grid-copy'),
    background: getComputedStyle(el).backgroundColor,
  })), { intervals: [16, 25, 50] }).toEqual({ active: true, background: 'rgb(237, 243, 248)' })
}
