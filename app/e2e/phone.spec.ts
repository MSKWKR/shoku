import { expect, test } from './fixtures'

test('the first start checks the family code', async ({ phoneOf, server }) => {
  const { page, button, heading } = await phoneOf('', false).then((phone) => ({
    page: phone.page,
    button: phone.button.bind(phone),
    heading: phone.heading.bind(phone),
  }))
  await expect(heading('第一次使用')).toBeVisible()
  await expect(button('開始用')).toBeDisabled()
  await page.getByLabel('這是誰的手機？').fill('媽媽')
  await page.getByLabel('家庭密碼').fill('wrong')
  await button('開始用').click()
  await expect(page.getByRole('alert')).toContainText('家庭密碼不對')
  await page.getByLabel('家庭密碼').fill(` ${server.token} `)
  await button('開始用').click()
  await expect(page.getByText('清單是空的')).toBeVisible()
  await page.reload()
  await expect(heading('買菜清單')).toBeVisible()
})

test('typing, renaming, buying, undoing and clearing', async ({ phoneOf }) => {
  const phone = await phoneOf('媽媽')
  await phone.button('＋ 加東西').click()
  await phone.button('打字').click()
  const box = phone.page.getByRole('textbox', { name: '東西的名字' })
  await expect(box).toBeFocused()
  await box.fill('蘿')
  await expect(phone.button('紅蘿蔔')).toBeVisible()
  await box.fill('白蘿蔔')
  await box.press('Enter')
  await expect(phone.page.getByRole('status')).toContainText('加了「白蘿蔔」')
  await phone.button('好了，看清單').click()

  await phone.button('修改白蘿蔔').click()
  await phone.button('改名字').click()
  await expect(box).toHaveValue('白蘿蔔')
  await box.fill('大白蘿蔔')
  await phone.button('改好了').click()
  await phone.button('好了').click()

  await phone.thing('大白蘿蔔').click()
  await expect(phone.page.getByText('都買齊了')).toBeVisible()
  await phone.button('復原').click()
  await expect(phone.thing('大白蘿蔔')).not.toBeChecked()
  await phone.thing('大白蘿蔔').click()
  await phone.button('收掉買好的東西').click()
  await expect(phone.page.getByText('清單是空的')).toBeVisible()
  await phone.button('復原').click()
  await expect(phone.thing('大白蘿蔔')).toBeChecked()
})

test('a shaky double tap counts once, a change of mind counts', async ({ phoneOf }) => {
  const phone = await phoneOf('媽媽')
  await phone.add('雞蛋')
  const egg = phone.thing('雞蛋')
  await egg.dblclick()
  await expect(egg).toBeChecked()
  for (const ticked of [false, true, false]) {
    await phone.page.waitForTimeout(400)
    await egg.click()
    await expect(egg).toBeChecked({ checked: ticked, timeout: 200 })
  }
})

test('a double tap does not press the button that takes its place', async ({ phoneOf }) => {
  const phone = await phoneOf('媽媽')
  for (const [button, heading] of [
    ['＋ 加東西', '要買什麼？'],
    ['好了，看清單', '買菜清單'],
  ]) {
    await phone.button(button).dblclick()
    await phone.page.waitForTimeout(400)
    await expect(phone.heading(heading)).toBeVisible()
  }
})

test('quick taps on the quantity all count', async ({ phoneOf }) => {
  const phone = await phoneOf('媽媽')
  await phone.add('雞蛋')
  await phone.button('修改雞蛋').click()
  await phone.button('多一個').click({ clickCount: 4 })
  await phone.button('好了').click()
  await expect(phone.thing(/雞蛋/)).toContainText('數量 5')
})

test('a photo gets a name, which counts only once confirmed', async ({ phoneOf, server }) => {
  const phone = await phoneOf('媽媽')
  await phone.button('＋ 加東西').click()
  await phone.takePhoto()
  await expect(phone.page.getByText('醬油')).toBeVisible()
  const picture = phone.page.locator('main img')
  expect(await picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(480)
  expect(await server.list()).toEqual({})
  await phone.button('對，加進清單').click()
  await expect(phone.page.getByRole('status')).toContainText('加了「醬油」')
  await phone.button('好了，看清單').click()
  await expect(phone.thing('醬油')).toBeVisible()
  await expect(phone.page.locator('main img')).toHaveCount(0)
  await expect.poll(async () => Object.keys(await server.list())).toEqual(['醬油'])
  expect(server.claude.calls).toBe(1)
})

test('a photo nobody can name leads to typing or another photo', async ({ phoneOf, server }) => {
  server.claude.answer = { sure: false, name: '' }
  const phone = await phoneOf('媽媽')
  await phone.button('＋ 加東西').click()
  await phone.takePhoto()
  await expect(phone.page.getByText('看不出來是什麼')).toBeVisible()
  server.claude.answer = { sure: true, name: '醬油' }
  await phone.takePhoto()
  await expect(phone.page.getByText('醬油')).toBeVisible()
  await phone.button('不對，我來打字').click()
  await expect(phone.page.getByRole('textbox')).toBeFocused()
  expect(await server.list()).toEqual({})
})

test('a photo without a connection says so', async ({ phoneOf }) => {
  const phone = await phoneOf('媽媽')
  await phone.button('＋ 加東西').click()
  await phone.page.context().setOffline(true)
  await phone.takePhoto()
  await expect(phone.page.getByText('沒有連線，現在不能看照片')).toBeVisible()
  await phone.button('打字').click()
  await expect(phone.page.getByRole('textbox')).toBeFocused()
})

test('without speech recognition it points to typing', async ({ phoneOf }) => {
  const phone = await phoneOf('媽媽')
  await phone.page.evaluate(() => {
    Object.assign(window, { SpeechRecognition: undefined, webkitSpeechRecognition: undefined })
  })
  await phone.button('＋ 加東西').click()
  await phone.button('用說的').click()
  await expect(phone.page.getByRole('status')).toHaveText('這裡沒辦法用說的')
  await phone.button('打字').click()
  await expect(phone.page.getByRole('textbox')).toBeFocused()
})

test('it opens and works without a connection', async ({ phoneOf, server }) => {
  const phone = await phoneOf('媽媽')
  await phone.add('雞蛋')
  await phone.page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await expect.poll(async () => Object.keys(await server.list())).toEqual(['雞蛋'])
  await server.stop()
  await phone.page.reload()
  await expect(phone.thing('雞蛋')).toBeVisible()
  await phone.add('青菜')
  await server.start()
  await phone.look()
  await expect.poll(async () => Object.keys(await server.list())).toEqual(['雞蛋', '青菜'])
})

test('larger text fits a small phone', async ({ phoneOf }) => {
  const phone = await phoneOf('媽媽')
  await phone.page.setViewportSize({ width: 320, height: 568 })
  await phone.add('雞蛋')
  await phone.button('設定').click()
  await phone.button('最大').click()
  await expect(phone.button('最大')).toHaveAttribute('aria-pressed', 'true')
  await phone.button('回上一頁').click()
  await expect(phone.thing('雞蛋')).toBeVisible()
  const size = await phone.page.evaluate(() => getComputedStyle(document.documentElement).fontSize)
  expect(size).toBe('20px')
  const wide = await phone.page.evaluate(() => {
    const scroll = document.querySelector('.scroll')!
    return scroll.scrollWidth - scroll.clientWidth
  })
  expect(wide).toBe(0)
})
