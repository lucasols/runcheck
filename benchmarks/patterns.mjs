// Compare cold and warm parsing of common web app schemas.
// Usage: node benchmarks/patterns.mjs [runs] [pattern...]
import { compareBuilds } from './compare-builds.mjs'
import { getPatternSchemas, makePatternJson } from './patterns-fixtures.mjs'

await compareBuilds(
  import.meta.url,
  (rc) => ({
    json: makePatternJson(),
    createSchemas: () => getPatternSchemas(rc),
  }),
  { defaultRuns: 9, gcBeforeCreation: true },
)
