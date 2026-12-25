import { expect, test } from './fixtures'

test('two people share one list', async ({ phoneOf, server }) => {
  const mother = await phoneOf('媽媽')
  const son = await phoneOf('小明')
  await mother.add('雞蛋', '青菜')
  await expect(mother.thing('雞蛋')).not.toContainText('加的')

  await expect.poll(async () => Object.keys(await server.list())).toEqual(['雞蛋', '青菜'])
  await son.look()
  await expect(son.thing(/雞蛋/)).toContainText('媽媽加的')
  await son.thing(/雞蛋/).click()
  await expect(son.page.getByRole('status')).toContainText('「雞蛋」買到了')
  await expect(son.page.getByText('還有 1 樣要買')).toBeVisible()

  await expect.poll(async () => (await server.list())['雞蛋'].done).toBe(1)
  await mother.look()
  await expect(mother.thing(/雞蛋/)).toBeChecked()
  await expect(mother.thing(/雞蛋/)).toContainText('小明買到了')
})

test('changes reach an open phone by themselves', async ({ phoneOf }) => {
  const mother = await phoneOf('媽媽')
  const son = await phoneOf('小明')
  await son.add('香蕉')
  await expect(mother.thing(/香蕉/)).toBeVisible({ timeout: 15_000 })
})

test('both change things without a connection, and nothing is lost', async ({
  phoneOf,
  server,
}) => {
  const mother = await phoneOf('媽媽')
  const son = await phoneOf('小明')
  await mother.add('雞蛋')
  await expect.poll(async () => Object.keys(await server.list())).toEqual(['雞蛋'])
  await son.look()
  await expect(son.thing(/雞蛋/)).toBeVisible()

  await mother.page.context().setOffline(true)
  await son.page.context().setOffline(true)
  // One buys it, the other wants three; both think of milk.
  await son.thing(/雞蛋/).click()
  await son.add('鮮奶')
  await mother.button('修改雞蛋').click()
  await mother.button('多一個').click()
  await mother.button('多一個').click()
  await mother.button('好了').click()
  await mother.add('鮮奶')
  await expect(mother.page.getByText('沒有連線，先記在這支手機')).toBeVisible()

  for (const phone of [mother, son, mother]) {
    await phone.page.context().setOffline(false)
    await phone.look()
    await expect(phone.page.getByText('沒有連線')).toBeHidden()
  }
  for (const phone of [mother, son]) {
    await phone.look()
    await expect(phone.thing(/鮮奶/)).toHaveCount(1)
    await expect(phone.thing(/雞蛋/)).toBeChecked()
    await expect(phone.thing(/雞蛋/)).toContainText('數量 3')
  }
  const list = await server.list()
  expect(list['雞蛋']).toMatchObject({ qty: 3, done: 1, done_by: '小明' })
})

test('a removed item disappears everywhere and can be found again', async ({ phoneOf, server }) => {
  const mother = await phoneOf('媽媽')
  const son = await phoneOf('小明')
  await mother.add('魚', '豆腐')
  await expect.poll(async () => Object.keys(await server.list())).toHaveLength(2)
  await son.look()
  await son.button('修改魚').click()

  // The item vanishes while the other person has it open.
  await mother.button('修改魚').click()
  await mother.button('從清單拿掉').click()
  await expect(mother.thing(/魚/)).toBeHidden()
  await expect.poll(async () => Object.keys(await server.list())).toEqual(['豆腐'])
  await son.look()
  await expect(son.heading('買菜清單')).toBeVisible()
  await expect(son.thing(/魚/)).toBeHidden()

  await son.button('找回拿掉的').click()
  await son.button('把魚放回清單').click()
  await son.button('好了，看清單').click()
  await expect(son.thing(/魚/)).toBeVisible()
  await expect.poll(async () => Object.keys(await server.list())).toHaveLength(2)
})

test('a replaced server gets the list back from the phones', async ({ phoneOf, server }) => {
  const mother = await phoneOf('媽媽')
  await mother.add('雞蛋', '白米')
  await expect.poll(async () => Object.keys(await server.list())).toHaveLength(2)
  await server.replaceDatabase()
  await mother.look()
  await expect.poll(async () => Object.keys(await server.list())).toHaveLength(2)
})
