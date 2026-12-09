// Parses objects of many unrelated schemas in turns, like a big app does.
//
// The parsers of all schemas share the same code, so the property reads,
// writes and object spreads in them see the objects of every schema. With a
// handful of schemas, as in the other benchmarks, v8 specializes that code to
// their few shapes and makes it several times faster than it is in an app
// with hundreds of schemas. Use this benchmark to check changes to the object
// and record parsers under those conditions.
//
// usage: node benchmarks/many-schemas.mjs [schemas=300] [--after-deleted-key]
//
// --after-deleted-key first parses an object that had a key deleted. That
// makes v8 use slower property reads in for..in loops from then on.
import * as current from '../dist/runcheck.js'

const published = await import(
  './published/node_modules/runcheck/dist/runcheck.js'
)

const schemaCount = Number(process.argv[2]) || 300
const afterDeletedKey = process.argv.includes('--after-deleted-key')
const inputsPerSchema = 3
const builds = { current, published }

let sink

function range(length, getItem) {
  return Array.from({ length }, (_, i) => getItem(i))
}

function fromJson(value) {
  return JSON.parse(JSON.stringify(value))
}

function getPureFields(rc, schemaIndex, keyCount) {
  const shape = {}
  const getInput = (inputIndex) => {
    const input = {}
    for (let k = 0; k < keyCount; k++) {
      input[`s${schemaIndex}k${k}`] =
        k % 3 === 0 ? inputIndex
        : k % 3 === 1 ? `value ${inputIndex}`
        : inputIndex % 2 ? null
        : 'x'
    }
    return input
  }

  for (let k = 0; k < keyCount; k++) {
    shape[`s${schemaIndex}k${k}`] =
      k % 3 === 0 ? rc.rc_number
      : k % 3 === 1 ? rc.rc_string
      : rc.rc_string.orNull()
  }

  return { shape, getInput }
}

const workloads = {
  'object, primitive fields': (rc, schemaIndex, keyCount) => {
    const { shape, getInput } = getPureFields(rc, schemaIndex, keyCount)
    return { schema: rc.rc_object(shape), getInput }
  },
  'object, 1 nested object and 1 array': (rc, schemaIndex, keyCount) => {
    const { shape, getInput } = getPureFields(rc, schemaIndex, keyCount - 2)
    const subKey = `s${schemaIndex}sub`
    const tagsKey = `s${schemaIndex}tags`
    return {
      schema: rc.rc_object({
        ...shape,
        [subKey]: rc.rc_object({ a: rc.rc_string, b: rc.rc_number }),
        [tagsKey]: rc.rc_array(rc.rc_string),
      }),
      getInput: (inputIndex) => ({
        ...getInput(inputIndex),
        [subKey]: { a: 'a', b: inputIndex },
        [tagsKey]: ['tag'],
      }),
    }
  },
  'record of numbers': (rc, schemaIndex, keyCount) => ({
    schema: rc.rc_record(rc.rc_number),
    getInput: (inputIndex) =>
      Object.fromEntries(
        range(keyCount, (k) => [`r${schemaIndex}k${k}`, inputIndex + k]),
      ),
  }),
  'record of numbers, numeric id keys': (rc, schemaIndex, keyCount) => ({
    schema: rc.rc_record(rc.rc_number),
    getInput: (inputIndex) =>
      Object.fromEntries(
        range(keyCount, (k) => [
          String(1000 + schemaIndex * 97 + k * 13),
          inputIndex + k,
        ]),
      ),
  }),
}

function getParseAll(rc, getWorkload, keyCount) {
  const schemas = []
  const inputs = []

  for (let s = 0; s < schemaCount; s++) {
    const { schema, getInput } = getWorkload(rc, s, keyCount)
    schemas.push(schema)
    inputs.push(fromJson(range(inputsPerSchema, getInput)))
  }

  return () => {
    for (let i = 0; i < inputsPerSchema; i++) {
      for (let s = 0; s < schemaCount; s++) {
        sink = rc.rc_parse(inputs[s][i], schemas[s])
      }
    }
  }
}

function parseObjectsWithDeletedKey(rc) {
  const schema = rc.rc_object({
    a: rc.rc_number,
    b: rc.rc_string,
    c: rc.rc_number,
    d: rc.rc_string,
  })
  const withNested = rc.rc_object({
    ...Object.fromEntries(range(8, (k) => [`key${k}`, rc.rc_number])),
    nested: rc.rc_object({ a: rc.rc_number }),
  })
  const getNestedInput = () => ({
    ...Object.fromEntries(range(8, (k) => [`key${k}`, k])),
    nested: { a: 1 },
  })

  // the object parsers pick their strategy from the first inputs
  for (let i = 0; i < 1100; i++) {
    sink = rc.rc_parse({ a: 1, b: 'b', c: 2, d: 'd' }, schema)
    sink = rc.rc_parse(getNestedInput(), withNested)
  }

  const input = { a: 1, b: 'b', tmp: 0, c: 2, d: 'd' }
  delete input.tmp
  const nestedInput = { tmp: 0, ...getNestedInput() }
  delete nestedInput.tmp

  for (let i = 0; i < 10; i++) {
    sink = rc.rc_parse(input, schema)
    sink = rc.rc_parse(nestedInput, withNested)
  }
}

function median(values) {
  return values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)]
}

if (afterDeletedKey) {
  for (const rc of Object.values(builds)) parseObjectsWithDeletedKey(rc)
}

const rows = []

for (const [name, getWorkload] of Object.entries(workloads)) {
  for (const keyCount of [3, 5, 8, 12, 16, 24]) {
    const parseAll = {
      current: getParseAll(builds.current, getWorkload, keyCount),
      published: getParseAll(builds.published, getWorkload, keyCount),
    }

    // enough parses of each schema to get past the warm-up of the parsers
    for (let i = 0; i < 400; i++) {
      parseAll.current()
      parseAll.published()
    }

    const times = { current: [], published: [] }

    for (let round = 0; round < 15; round++) {
      const order =
        round % 2 ? ['current', 'published'] : ['published', 'current']

      for (const build of order) {
        const start = performance.now()
        for (let i = 0; i < 20; i++) parseAll[build]()
        times[build].push(
          ((performance.now() - start) * 1e6) /
            (20 * schemaCount * inputsPerSchema),
        )
      }
    }

    const currentTime = median(times.current)
    const publishedTime = median(times.published)

    rows.push({
      workload: name,
      keys: keyCount,
      'published (ns)': Math.round(publishedTime),
      'current (ns)': Math.round(currentTime),
      speedup: `${(publishedTime / currentTime).toFixed(2)}x`,
    })
  }
}

console.table(rows)

globalThis.__benchSink = sink
