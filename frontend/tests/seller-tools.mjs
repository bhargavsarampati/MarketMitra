import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Use only a disposable signed-in account on a blank product form.
export async function sellerTools(page, photo) {
  const button = (name) => page.getByRole('button', { name, exact: true })
  const click = (name) => button(name).click()
  const field = (name) => page.getByLabel(name, { exact: false })
  const dialog = page.locator('dialog')
  const closed = () => dialog.waitFor({ state: 'hidden' })
  const root = page.url()
  const screenshot = async (name) => {
    if (process.env.MM_SCREEN_DIR)
      await page.screenshot({ path: process.env.MM_SCREEN_DIR + '/' + name + '.png' })
  }
  const fit = async () =>
    assert(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...document.querySelectorAll('dialog')].every((d) => d.scrollWidth <= d.clientWidth + 1),
      ),
    )
  await field('Product name').fill('Vitamin C Glow Serum')
  await field('Price').fill('799')
  await field('Key features').fill('Citrus fragrance')
  await field('Occasion').fill('Diwali')
  await page.locator('input[type=file]').setInputFiles(photo)
  await button('Remove photo').waitFor()
  await click('Catalog')
  await click('Save to catalog')
  await dialog.getByText('Saved to your catalog').waitFor()
  await screenshot('catalog')
  await click('Close')
  await closed()
  await page.goto(root, { waitUntil: 'networkidle' })
  await click('Catalog')
  await field('Search catalog').fill('missing product')
  await dialog.getByText('No matching products.').waitFor()
  await field('Search catalog').fill('glow')
  await click('Use product')
  await closed()
  assert.equal(await field('Price').inputValue(), '799')
  await button('Remove photo').waitFor()
  await click('Promo card')
  await field('Brand').fill('Soléa')
  await field('Discount (%)').fill('105')
  assert.equal(await button('Download PNG').isDisabled(), true)
  await field('Discount (%)').fill('40')
  await dialog.getByText('₹479.40').waitFor()
  await click('Copy offer')
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /₹479.40/)
  await screenshot('promo')
  for (const [format, height] of [
    ['Square', 1080],
    ['Portrait', 1350],
    ['Story', 1920],
  ]) {
    await click(format)
    await page.waitForFunction((h) => document.querySelector('dialog canvas')?.height === h, height)
    const downloading = page.waitForEvent('download')
    await click('Download PNG')
    const file = await downloading
    const png = await readFile(await file.path())
    assert.equal(png.readUInt32BE(16), 1080)
    assert.equal(png.readUInt32BE(20), height)
    if (process.env.MM_SCREEN_DIR) await file.saveAs(process.env.MM_SCREEN_DIR + '/' + format + '.png')
  }
  await click('Grove palette')
  await field('Show full photo').check()
  for (const width of [320, 390, 768]) {
    await page.setViewportSize({ width, height: 820 })
    await fit()
    await screenshot('mobile-' + width)
  }
  await click('Close')
  await closed()
  assert.equal(await field('Price').inputValue(), '799')
  await field('Price').fill('899')
  await click('Catalog')
  await click('Update product')
  await dialog.getByText('Product updated').waitFor()
  await dialog.getByText(/₹899/).waitFor()
  await click('Remove Vitamin C Glow Serum from catalog')
  await click('Remove product')
  await dialog.getByText('0 saved products').waitFor()
  await click('Close')
  await closed()
  await page.setViewportSize({ width: 1440, height: 900 })
  console.log('Catalog save, reload, update, delete, discount, clipboard and three PNG sizes passed')
}
