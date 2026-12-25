import { expect, type Locator, type Page } from '@playwright/test'

/** What a person does on one phone, by accessible names. */
export class Phone {
  constructor(readonly page: Page) {}

  button(name: string | RegExp): Locator {
    return this.page.getByRole('button', { name, exact: typeof name === 'string' })
  }

  heading(name: string): Locator {
    return this.page.getByRole('heading', { name, exact: true })
  }

  /** One thing on the list, by its name and notes. */
  thing(name: string | RegExp): Locator {
    return this.page.getByRole('checkbox', { name })
  }

  async setUp(person: string, code: string): Promise<void> {
    await this.page.getByLabel('這是誰的手機？').fill(person)
    await this.page.getByLabel('家庭密碼').fill(code)
    await this.button('開始用').click()
    await expect(this.heading('買菜清單')).toBeVisible()
  }

  /** Adds things by their picture buttons and returns to the list. */
  async add(...names: string[]): Promise<void> {
    // A person needs longer than this to find the button; quicker counts as a double tap.
    await this.page.waitForTimeout(400)
    await this.button('＋ 加東西').click()
    for (const name of names) {
      await this.button(name).click()
      await expect(this.button(`${name}，已在清單上`)).toBeVisible()
    }
    await this.button('好了，看清單').click()
  }

  /** The phone looks at the app again, which syncs at once instead of within ten seconds. */
  async look(): Promise<void> {
    await this.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  }

  async takePhoto(): Promise<void> {
    // A real picture, made in the page: wider than tall, to exercise the cropping.
    const png = await this.page.evaluate(() => {
      const canvas = document.createElement('canvas')
      canvas.width = 800
      canvas.height = 600
      const paint = canvas.getContext('2d')!
      paint.fillStyle = '#7a3b12'
      paint.fillRect(0, 0, 800, 600)
      return canvas.toDataURL('image/png').split(',')[1]
    })
    await this.page
      .locator('input[type=file]')
      .setInputFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  }
}
