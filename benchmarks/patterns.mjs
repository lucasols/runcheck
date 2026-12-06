// Measures the patterns web apps commonly validate (see patterns-fixtures.mjs)
// in fresh processes: the first (cold) parse, which is what an app pays at
// load time, and the warm per-parse time after the parsers are optimized.
// Compares the current build with the published version and checks both
// return the same results.
//
// usage: node benchmarks/patterns.mjs [runs] [pattern...]
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { deepStrictEqual } from 'node:assert'
import { deserialize, serialize } from 'node:v8'

const builds = {
  current: new URL('../dist/', import.meta.url).href,
  published: new URL('./published/node_modules/runcheck/dist/', import.meta.url)
    .href,
}

if (process.argv[2] === '--child') {
  const [, , , distUrl, onlyArg] = process.argv
  const rc = await import(`${distUrl}runcheck.js`)
  const { getPatternSchemas, makePatternJson } = await import(
    './patterns-fixtures.mjs'
  )

  const json = makePatternJson()
  const only = onlyArg ? onlyArg.split(',') : Object.keys(json)
  const cold = {}
  const warm = {}
  const results = {}

  globalThis.gc()
  const schemaStart = performance.now()
  const schemas = getPatternSchemas(rc)
  cold.schemaCreation = performance.now() - schemaStart

  for (const name of only) {
    const input = JSON.parse(json[name])
    // keep collections of earlier allocations out of the timed parse
    globalThis.gc()
    const start = performance.now()
    const result = rc.rc_parse(input, schemas[name])
    cold[name] = performance.now() - start
    results[name] = {
      ok: result.ok,
      value: result.value,
      errors: result.errors,
      warnings: result.warnings,
    }
  }

  // a sink so v8 cannot drop the parse calls
  let sink = 0
  for (const name of only) {
    const inputs = []
    for (let i = 0; i < 20; i++) inputs.push(JSON.parse(json[name]))
    const samples = []
    const deadline = performance.now() + 250
    let i = 0
    while (performance.now() < deadline || samples.length < 15) {
      const start = performance.now()
      const result = rc.rc_parse(inputs[i++ % inputs.length], schemas[name])
      samples.push(performance.now() - start)
      if (result.ok) sink++
    }
    samples.sort((a, b) => a - b)
    warm[name] = samples[Math.floor(samples.length / 2)]
  }

  // Preserve own properties with undefined values across the process boundary.
  writeFileSync(1, serialize({ cold, warm, results, sink }))
  process.exit(0)
}

const args = process.argv.slice(2)
const runs = Number(args[0]) || 9
const only = args.slice(Number(args[0]) ? 1 : 0).join(',')
const script = fileURLToPath(import.meta.url)

function runChild(build) {
  return deserialize(
    execFileSync(
      process.execPath,
      ['--expose-gc', script, '--child', builds[build], only],
      { maxBuffer: 256 * 1024 * 1024 },
    ),
  )
}

const samples = { current: [], published: [] }

for (let i = 0; i < runs; i++) {
  const outputs = {}
  for (const build of i % 2 ?
    ['current', 'published']
  : ['published', 'current']) {
    const { cold, warm, results } = runChild(build)
    samples[build].push({ cold, warm })
    outputs[build] = results
  }
  for (const name of Object.keys(outputs.published)) {
    deepStrictEqual(
      outputs.current[name],
      outputs.published[name],
      `Output differs for ${name}`,
    )
  }
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const names = Object.keys(samples.current[0].cold)
const rows = names.map((name) => {
  const row = { pattern: name }
  for (const phase of ['cold', 'warm']) {
    const values = samples.published.map((s) => s[phase][name])
    if (values[0] === undefined) continue
    const published = median(values)
    const current = median(samples.current.map((s) => s[phase][name]))
    row[`${phase} pub (ms)`] = published.toFixed(3)
    row[`${phase} cur (ms)`] = current.toFixed(3)
    row[`${phase} speedup`] = `${(published / current).toFixed(2)}x`
  }
  return row
})

console.log(`Median of ${runs} fresh processes per build`)
console.table(rows)
