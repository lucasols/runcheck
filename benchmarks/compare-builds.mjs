import { deepStrictEqual } from 'node:assert'
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { deserialize, serialize } from 'node:v8'

const builds = {
  current: new URL('../dist/', import.meta.url).href,
  published: new URL('./published/node_modules/runcheck/dist/', import.meta.url)
    .href,
}

function median(values) {
  values.sort((a, b) => a - b)
  return values[Math.floor(values.length / 2)]
}

function output(result) {
  return {
    ok: result.ok,
    value: result.value,
    errors: result.errors,
    warnings: result.warnings,
  }
}

async function measure(getFixtures, gcBeforeCreation) {
  const [, , , distUrl, ...selected] = process.argv
  const rc = await import(`${distUrl}runcheck.js`)
  const { json, createSchemas } = await getFixtures(rc, distUrl)
  const names =
    selected.length ?
      selected.filter((name) => name !== 'schemaCreation')
    : Object.keys(json)
  const cold = {}
  const warm = {}
  const results = {}
  const warmResults = {}

  if (gcBeforeCreation) globalThis.gc()
  const schemaStart = performance.now()
  const schemas = createSchemas()
  cold.schemaCreation = performance.now() - schemaStart

  for (const name of names) {
    const input = JSON.parse(json[name])
    globalThis.gc()
    const start = performance.now()
    const result = rc.rc_parse(input, schemas[name])
    cold[name] = performance.now() - start
    results[name] = output(result)
  }

  for (const name of names) {
    const inputs = Array.from({ length: 20 }, () => JSON.parse(json[name]))
    const samples = []
    const deadline = performance.now() + 250
    let i = 0
    let result
    do {
      const start = performance.now()
      result = rc.rc_parse(inputs[i++ % inputs.length], schemas[name])
      samples.push(performance.now() - start)
    } while (performance.now() < deadline || samples.length < 15)
    warm[name] = median(samples)
    warmResults[name] = output(result)
  }

  // Repeated construction runs last so it cannot warm the first parse.
  const samples = []
  const deadline = performance.now() + 250
  let lastSchemas
  do {
    const start = performance.now()
    lastSchemas = createSchemas()
    samples.push(performance.now() - start)
  } while (performance.now() < deadline || samples.length < 15)
  warm.schemaCreation = median(samples)

  for (const name of names) {
    deepStrictEqual(
      warmResults[name],
      results[name],
      `Warm output differs for ${name}`,
    )
    const result = rc.rc_parse(JSON.parse(json[name]), lastSchemas[name])
    deepStrictEqual(
      output(result),
      results[name],
      `Rebuilt schema differs for ${name}`,
    )
  }

  // JSON would discard own properties whose value is undefined.
  writeFileSync(1, serialize({ cold, warm, results }))
}

export async function compareBuilds(
  scriptUrl,
  getFixtures,
  { defaultRuns, gcBeforeCreation },
) {
  if (process.argv[2] === '--child') {
    await measure(getFixtures, gcBeforeCreation)
    return
  }

  const args = process.argv.slice(2)
  const runs = Number(args[0]) || defaultRuns
  const selected = args.slice(Number(args[0]) ? 1 : 0)
  const script = fileURLToPath(scriptUrl)
  const samples = { current: [], published: [] }

  for (let i = 0; i < runs; i++) {
    const outputs = {}
    for (const build of i % 2 ?
      ['current', 'published']
    : ['published', 'current']) {
      const buffer = execFileSync(
        process.execPath,
        ['--expose-gc', script, '--child', builds[build], ...selected],
        { maxBuffer: 256 * 1024 * 1024 },
      )
      const { cold, warm, results } = deserialize(buffer)
      samples[build].push({ cold, warm })
      outputs[build] = results
    }
    for (const name of Object.keys(outputs.published)) {
      deepStrictEqual(
        outputs.current[name],
        outputs.published[name],
        `Build outputs differ for ${name}`,
      )
    }
  }

  const rows = Object.keys(samples.current[0].cold).map((name) => {
    const row = { workload: name }
    for (const phase of ['cold', 'warm']) {
      const published = median(samples.published.map((s) => s[phase][name]))
      const current = median(samples.current.map((s) => s[phase][name]))
      row[`${phase} pub (ms)`] = published.toFixed(5)
      row[`${phase} cur (ms)`] = current.toFixed(5)
      row[`${phase} speedup`] = `${(published / current).toFixed(4)}x`
    }
    return row
  })

  console.log(`Median of ${runs} fresh processes per build`)
  console.table(rows)
}
