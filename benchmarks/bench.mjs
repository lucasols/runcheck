import { readFileSync } from 'node:fs'
import { baseline, bench, group, run } from 'mitata'
import * as current from '../dist/runcheck.js'
import * as currentAutofix from '../dist/autofixable.js'
import { getStartupSchemas, makeStartupData } from './startup-fixtures.mjs'

let published
let publishedAutofix
let publishedVersion

try {
  publishedVersion = JSON.parse(
    readFileSync(
      new URL(
        './published/node_modules/runcheck/package.json',
        import.meta.url,
      ),
      'utf8',
    ),
  ).version
  published = await import('./published/node_modules/runcheck/dist/runcheck.js')
  publishedAutofix = await import(
    './published/node_modules/runcheck/dist/autofixable.js'
  )
} catch {
  console.error(
    'Published runcheck build not found. Run `node benchmarks/setup-published.mjs` first.',
  )
  process.exit(1)
}

const currentLabel = 'current build'
const publishedLabel = `runcheck@${publishedVersion} (published)`

// results are written to this sink so v8 cannot dead-code-eliminate the
// parse calls, which would make sub-10ns benches measure nothing
let sink

const validateData = Object.freeze({
  number: 1,
  negNumber: -1,
  maxNumber: Number.MAX_VALUE,
  string: 'string',
  longString:
    'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur. Excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum. Vivendum intellegat et qui, ei denique consequuntur vix. Semper aeterno percipit ut his, sea ex utinam referrentur repudiandae. No epicuri hendrerit consetetur sit, sit dicta adipiscing ex, in facete detracto deterruisset duo. Quot populo ad qui. Sit fugit nostrum et. Ad per diam dicant interesset, lorem iusto sensibus ut sed. No dicam aperiam vis. Pri posse graeco definitiones cu, id eam populo quaestio adipiscing, usu quod malorum te. Ex nam agam veri, dicunt efficiantur ad qui, ad legere adversarium sit. Commune platonem mel id, brute adipiscing duo an. Vivendum intellegat et qui, ei denique consequuntur vix. Offendit eleifend moderatius ex vix, quem odio mazim et qui, purto expetendis cotidieque quo cu, veri persius vituperata ei nec. Duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.',
  boolean: true,
  deeplyNested: {
    foo: 'bar',
    num: 1,
    bool: false,
  },
})

function getSchemas(rc) {
  const objSchema = rc.rc_object({
    number: rc.rc_number,
    negNumber: rc.rc_number,
    maxNumber: rc.rc_number,
    string: rc.rc_string,
    longString: rc.rc_string,
    boolean: rc.rc_boolean,
    deeplyNested: rc.rc_object({
      foo: rc.rc_string,
      num: rc.rc_number,
      bool: rc.rc_boolean,
    }),
  })

  return {
    scalarUnion: rc.rc_union(rc.rc_string, rc.rc_number),
    scalarUnionArray: rc.rc_array(rc.rc_union(rc.rc_string, rc.rc_number)),
    objectUnion: rc.rc_union(
      rc.rc_object({ type: rc.rc_literals('user'), name: rc.rc_string }),
      rc.rc_object({
        type: rc.rc_literals('admin'),
        permissions: rc.rc_array(rc.rc_string),
      }),
    ),
    predicate: rc.rc_number.where((n) => n >= 0),
    filteredArray: rc.rc_array_filter_from_schema(
      rc.rc_number,
      (n) => n % 2 === 0,
      rc.rc_number,
    ),
    obj: objSchema,
    stringObj: rc.rc_object({ string: rc.rc_string }),
    numberArray: rc.rc_array(rc.rc_number),
    numberRecord: rc.rc_record(rc.rc_number),
    strictObject: rc.rc_obj_strict({
      string: rc.rc_string,
      number: rc.rc_number,
    }),
    largeArray: rc.rc_array(
      rc.rc_object({
        string: rc.rc_string,
        number: rc.rc_number,
        array: rc.rc_array(rc.rc_number),
        obj: objSchema,
      }),
    ),
    largeArrayWithUnion: rc.rc_array(
      rc.rc_object({
        string: rc.rc_string,
        number: rc.rc_number,
        array: rc.rc_array(rc.rc_number),
        obj: objSchema,
        union: rc.rc_union(rc.rc_string, rc.rc_object({ foo: rc.rc_string })),
      }),
    ),
    discriminatedUnion: rc.rc_array(
      rc.rc_object({
        string: rc.rc_string,
        number: rc.rc_number,
        array: rc.rc_array(rc.rc_number),
        obj: objSchema,
        union: rc.rc_union(
          rc.rc_string,
          rc.rc_discriminated_union('type', {
            bar: { baz: rc.rc_string, num: rc.rc_number },
            baz: { baz: rc.rc_string, num: rc.rc_number },
            bazs: { baz: rc.rc_string, num: rc.rc_number },
            qux: { baz: rc.rc_string, str: rc.rc_string },
          }),
        ),
      }),
    ),
  }
}

const cur = getSchemas(current)
const pub = getSchemas(published)

// primitive parses are only a few ns each, so each bench iteration parses a
// batch of mixed values to keep per-iteration work well above jit/measurement
// noise
const booleans = Array.from({ length: 64 }, (_, i) => i % 2 === 0)
const numbers = Array.from({ length: 64 }, (_, i) => i + 0.5)
const strings = Array.from({ length: 64 }, (_, i) => `string${i}`)

const deoptObjects = Array.from({ length: 64 }, (_, i) => ({
  string: `string${i}`,
  [`key${i}`]: i,
}))

const numberArray = Array.from({ length: 100 }, (_, i) => i + 0.5)
const invalidNumberArray = [...numberArray.slice(0, -1), 'invalid']
const numberRecord = Object.fromEntries(
  Array.from({ length: 100 }, (_, i) => [`key${i}`, i + 0.5]),
)
const invalidNestedObject = {
  ...validateData,
  deeplyNested: { ...validateData.deeplyNested, bool: 'invalid' },
}

const largeArray = Array.from({ length: 100 }, (_, i) => ({
  string: `string${i}`,
  number: i,
  array: [1, 2, 3],
  obj: validateData,
}))

const largeArrayWithUnion = Array.from({ length: 100 }, (_, i) => ({
  string: `string${i}`,
  number: i,
  array: [1, 2, 3],
  obj: validateData,
  union: i % 2 === 0 ? 'foo' : { foo: 'bar' },
}))

const discriminatedUnionArray = Array.from({ length: 100 }, (_, i) => ({
  string: `string${i}`,
  number: i,
  array: [1, 2, 3],
  obj: validateData,
  union: i % 2 === 0 ? 'foo' : { type: 'qux', baz: 'qux', str: `${i}` },
}))

group('parse boolean (64 values)', () => {
  baseline(currentLabel, () => {
    for (const value of booleans) {
      sink = current.rc_unwrap(current.rc_parse(value, current.rc_boolean))
    }
  })

  bench(publishedLabel, () => {
    for (const value of booleans) {
      sink = published.rc_unwrap(
        published.rc_parse(value, published.rc_boolean),
      )
    }
  })
})

group('parse number (64 values)', () => {
  baseline(currentLabel, () => {
    for (const value of numbers) {
      sink = current.rc_unwrap(current.rc_parse(value, current.rc_number))
    }
  })

  bench(publishedLabel, () => {
    for (const value of numbers) {
      sink = published.rc_unwrap(published.rc_parse(value, published.rc_number))
    }
  })
})

group('parse string (64 values)', () => {
  baseline(currentLabel, () => {
    for (const value of strings) {
      sink = current.rc_unwrap(current.rc_parse(value, current.rc_string))
    }
  })

  bench(publishedLabel, () => {
    for (const value of strings) {
      sink = published.rc_unwrap(published.rc_parse(value, published.rc_string))
    }
  })
})

group('parse nested object', () => {
  baseline(currentLabel, () => {
    sink = current.rc_unwrap(current.rc_parse(validateData, cur.obj))
  })

  bench(publishedLabel, () => {
    sink = published.rc_unwrap(published.rc_parse(validateData, pub.obj))
  })
})

group('reject invalid nested object', () => {
  baseline(currentLabel, () => {
    sink = current.rc_parse(invalidNestedObject, cur.obj)
  })

  bench(publishedLabel, () => {
    sink = published.rc_parse(invalidNestedObject, pub.obj)
  })
})

group('parse number array (100 values)', () => {
  baseline(currentLabel, () => {
    sink = current.rc_unwrap(current.rc_parse(numberArray, cur.numberArray))
  })

  bench(publishedLabel, () => {
    sink = published.rc_unwrap(published.rc_parse(numberArray, pub.numberArray))
  })
})

group('reject number array at last item (100 values)', () => {
  baseline(currentLabel, () => {
    sink = current.rc_parse(invalidNumberArray, cur.numberArray)
  })

  bench(publishedLabel, () => {
    sink = published.rc_parse(invalidNumberArray, pub.numberArray)
  })
})

group('parse number record (100 values)', () => {
  baseline(currentLabel, () => {
    sink = current.rc_unwrap(current.rc_parse(numberRecord, cur.numberRecord))
  })

  bench(publishedLabel, () => {
    sink = published.rc_unwrap(
      published.rc_parse(numberRecord, pub.numberRecord),
    )
  })
})

group('parse strict object', () => {
  const input = { string: 'value', number: 1 }

  baseline(currentLabel, () => {
    sink = current.rc_unwrap(current.rc_parse(input, cur.strictObject))
  })

  bench(publishedLabel, () => {
    sink = published.rc_unwrap(published.rc_parse(input, pub.strictObject))
  })
})

group('parse object with unknown keys (v8 deopt, 64 values)', () => {
  baseline(currentLabel, () => {
    for (const value of deoptObjects) {
      sink = current.rc_unwrap(current.rc_parse(value, cur.stringObj))
    }
  })

  bench(publishedLabel, () => {
    for (const value of deoptObjects) {
      sink = published.rc_unwrap(published.rc_parse(value, pub.stringObj))
    }
  })
})

group('parse large array', () => {
  baseline(currentLabel, () => {
    sink = current.rc_unwrap(current.rc_parse(largeArray, cur.largeArray))
  })

  bench(publishedLabel, () => {
    sink = published.rc_unwrap(published.rc_parse(largeArray, pub.largeArray))
  })
})

group('parse large array with union', () => {
  baseline(currentLabel, () => {
    sink = current.rc_unwrap(
      current.rc_parse(largeArrayWithUnion, cur.largeArrayWithUnion),
    )
  })

  bench(publishedLabel, () => {
    sink = published.rc_unwrap(
      published.rc_parse(largeArrayWithUnion, pub.largeArrayWithUnion),
    )
  })
})

group('parse discriminated union', () => {
  baseline(currentLabel, () => {
    sink = current.rc_unwrap(
      current.rc_parse(discriminatedUnionArray, cur.discriminatedUnion),
    )
  })

  bench(publishedLabel, () => {
    sink = published.rc_unwrap(
      published.rc_parse(discriminatedUnionArray, pub.discriminatedUnion),
    )
  })
})

// Keep schemas and inputs outside the timed callbacks. Successful later-member
// matches exercise the cost of failures that never reach the caller.
for (const [name, key, inputs] of [
  ['scalar union, first member', 'scalarUnion', strings],
  ['scalar union, second member', 'scalarUnion', numbers],
  ['scalar union, invalid', 'scalarUnion', booleans],
  [
    'mixed scalar union array',
    'scalarUnionArray',
    [numbers.map((n, i) => (i % 2 ? n : String(n)))],
  ],
  [
    'object union, invalid discriminator',
    'objectUnion',
    strings.map((name) => ({ type: 'guest', name })),
  ],
  ['number predicate', 'predicate', numbers],
  ['schema-filtered array', 'filteredArray', [numbers.map(Math.floor)]],
]) {
  group(name, () => {
    baseline(currentLabel, () => {
      for (const input of inputs) sink = current.rc_parse(input, cur[key])
    })
    bench(publishedLabel, () => {
      for (const input of inputs) sink = published.rc_parse(input, pub[key])
    })
  })
}

const startupData = makeStartupData()
const curStartup = getStartupSchemas(current, currentAutofix)
const pubStartup = getStartupSchemas(published, publishedAutofix)

// Same shapes as data validated at app startup, see startup-fixtures.mjs
for (const [name, key] of [
  ['startup: 1000 tabs (loose array, unique fn)', 'tabs'],
  ['startup: 2000 users (loose array, autofix)', 'users'],
  ['startup: 300 table configs (record, unions)', 'tableConfigs'],
]) {
  group(name, () => {
    baseline(currentLabel, () => {
      sink = current.rc_parse(startupData[key], curStartup[key])
    })
    bench(publishedLabel, () => {
      sink = published.rc_parse(startupData[key], pubStartup[key])
    })
  })
}

group('schema creation', () => {
  baseline(currentLabel, () => {
    sink = getSchemas(current)
  })

  bench(publishedLabel, () => {
    sink = getSchemas(published)
  })
})

await run()

globalThis.__benchSink = sink
