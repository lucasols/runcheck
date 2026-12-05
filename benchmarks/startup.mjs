// Measures the first (cold) parse of startup-like schemas in fresh processes,
// which is what an app pays at load time, before the parsers are optimized by
// the JIT. Compares the current build with the published version and checks
// both return the same results.
//
// usage: node benchmarks/startup.mjs [runs]
import { execFileSync } from 'node:child_process'
import { writeSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { fileURLToPath } from 'node:url'

const workloads = ['tabs', 'users', 'tableConfigs']

const builds = {
  current: new URL('../dist/', import.meta.url).href,
  published: new URL('./published/node_modules/runcheck/dist/', import.meta.url)
    .href,
}

if (process.argv[2] === '--child') {
  const distUrl = process.argv[3]
  const rc = await import(`${distUrl}runcheck.js`)
  const autofix = await import(`${distUrl}autofixable.js`)
  const { getStartupSchemas, makeStartupJson } = await import(
    './startup-fixtures.mjs'
  )

  const json = makeStartupJson()
  const times = {}
  const results = {}

  const schemaStart = performance.now()
  const schemas = getStartupSchemas(rc, autofix)
  times.schemaCreation = performance.now() - schemaStart

  for (const name of workloads) {
    const input = JSON.parse(json[name])
    // keep collections of earlier allocations out of the timed parse
    globalThis.gc()
    const start = performance.now()
    const result = rc.rc_parse(input, schemas[name])
    times[name] = performance.now() - start
    results[name] = {
      ok: result.ok,
      value: result.value,
      errors: result.errors,
      warnings: result.warnings,
    }
  }

  writeSync(1, JSON.stringify({ times, results }))
  process.exit(0)
}

const runs = Number(process.argv[2]) || 15
const script = fileURLToPath(import.meta.url)

function runChild(build) {
  return JSON.parse(
    execFileSync(
      process.execPath,
      ['--expose-gc', script, '--child', builds[build]],
      {
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      },
    ),
  )
}

const samples = { current: [], published: [] }
let reference

for (let i = 0; i < runs; i++) {
  for (const build of i % 2 ?
    ['current', 'published']
  : ['published', 'current']) {
    const { times, results } = runChild(build)
    samples[build].push(times)

    if (i === 0) {
      if (!reference) {
        reference = { build, results }
      } else if (!isDeepStrictEqual(reference.results, results)) {
        for (const name of workloads) {
          const a = reference.results[name]
          const b = results[name]

          for (const field of ['ok', 'value', 'errors', 'warnings']) {
            if (isDeepStrictEqual(a[field], b[field])) continue

            const index =
              Array.isArray(a[field]) && Array.isArray(b[field]) ?
                a[field].findIndex((v, i) => !isDeepStrictEqual(v, b[field][i]))
              : -1

            console.error(
              `'${name}' ${field} differ between builds`,
              index === -1 ? '' : (
                {
                  index,
                  [reference.build]: a[field][index],
                  [build]: b[field][index],
                }
              ),
            )
          }
        }
        process.exitCode = 1
      }
    }
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const rows = [...workloads, 'schemaCreation'].map((name) => {
  const published = median(samples.published.map((t) => t[name]))
  const current = median(samples.current.map((t) => t[name]))
  return {
    workload: name,
    'published (ms)': published.toFixed(3),
    'current (ms)': current.toFixed(3),
    speedup: `${(published / current).toFixed(2)}x`,
  }
})

console.log(`Cold parse, median of ${runs} fresh processes per build`)
console.table(rows)
