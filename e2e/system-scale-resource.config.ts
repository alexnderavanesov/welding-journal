import { resolve } from 'node:path'
import { defineConfig } from '@playwright/test'
import base from '../playwright.config'

if (process.env.AUDIT_SCALE_CONTAINER !== '1' || process.env.E2E_DATABASE_PROFILE !== 'scale-500k-cold') {
  throw new Error('Use the isolated 500k resource runner')
}

export default defineConfig({
  ...base, testDir:resolve('e2e/tests'), testMatch:'system-scale-operator.spec.ts',
  webServer:{ ...base.webServer, cwd:resolve('.'), command:'node e2e/mixed-resource-server.mjs',
    reuseExistingServer:false, gracefulShutdown:{signal:'SIGTERM',timeout:15_000} },
})
