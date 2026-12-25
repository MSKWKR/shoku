import { test as base } from '@playwright/test'
import { Phone } from './phone'
import { ApiServer } from './server'

interface Fixtures {
  server: ApiServer
  /** A new phone with its own storage; set up for that person unless told otherwise. */
  phoneOf: (person: string, setUp?: boolean) => Promise<Phone>
}

export const test = base.extend<Fixtures>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructured first argument
  server: async ({}, provide) => {
    const server = await ApiServer.create()
    try {
      await server.start()
      await provide(server)
    } finally {
      await server.destroy()
    }
  },
  // The server also serves the app, as it does at home.
  baseURL: async ({ server }, provide) => {
    await provide(server.url)
  },
  phoneOf: async ({ browser, server, contextOptions }, provide) => {
    const contexts: { close(): Promise<void> }[] = []
    await provide(async (person, setUp = true) => {
      const context = await browser.newContext({ ...contextOptions, baseURL: server.url })
      contexts.push(context)
      const phone = new Phone(await context.newPage())
      await phone.page.goto('/')
      if (setUp) await phone.setUp(person, server.token)
      return phone
    })
    for (const context of contexts) await context.close()
  },
})

export { expect } from '@playwright/test'
