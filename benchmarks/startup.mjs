// Compare cold and warm parsing of cached data restored at app startup.
// Usage: node benchmarks/startup.mjs [runs] [workload...]
import { compareBuilds } from './compare-builds.mjs'
import { getStartupSchemas, makeStartupJson } from './startup-fixtures.mjs'

await compareBuilds(
  import.meta.url,
  async (rc, distUrl) => {
    const autofix = await import(`${distUrl}autofixable.js`)
    return {
      json: makeStartupJson(),
      createSchemas: () => getStartupSchemas(rc, autofix),
    }
  },
  { defaultRuns: 15, gcBeforeCreation: false },
)
