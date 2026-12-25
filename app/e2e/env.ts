import { fileURLToPath } from 'node:url'

/** Where `npm run e2e` puts the build that the test servers serve. */
export const APP_DIR = fileURLToPath(new URL('../test-results/dist', import.meta.url))
export const TIME_ZONE = 'Asia/Taipei'
