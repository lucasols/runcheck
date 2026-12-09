import { describe, expect, test } from 'vitest'
import {
  RcParser,
  RcType,
  rc_parser,
  rc_record,
  rc_string,
  rc_object,
  rc_array,
  rc_any,
  rc_boolean,
  rc_unknown,
  rc_union,
  rc_undefined,
  rc_literals,
  rc_parse,
  rc_loose_record,
  rc_transform,
} from '../src/runcheck'
import { errorResult, successResult } from './testUtils'

describe.each([
  { name: 'rc_record', record: rc_record },
  { name: 'rc_loose_record', record: rc_loose_record },
])('$name parsed values', ({ record }) => {
  test('returns transformed values without mutating the input', () => {
    const parse: RcParser<Record<string, number>> = rc_parser(
      record(rc_transform(rc_string, (value) => value.length)),
    )
    const input = { first: 'hello', second: 'hi' }

    expect(parse(input)).toEqual(successResult({ first: 5, second: 2 }))
    expect(input).toEqual({ first: 'hello', second: 'hi' })
  })

  test('preserves nested defaults and removes excess object properties', () => {
    const parse = rc_parser(
      record(rc_object({ name: rc_string.default('Untitled') })),
    )

    expect(parse({ first: {}, second: { name: 'Logo', extra: true } })).toEqual(
      successResult({ first: { name: 'Untitled' }, second: { name: 'Logo' } }),
    )
  })
})

test('rc_loose_record transforms valid values and warns about rejected values', () => {
  const parse = rc_parser(
    rc_loose_record(rc_transform(rc_string, (value) => value.length)),
  )

  expect(parse({ first: 'hello', invalid: false, last: 'hi' })).toEqual(
    successResult({ first: 5, last: 2 }, [
      "$.invalid: Type 'boolean' is not assignable to 'string_transform'",
    ]),
  )
})

describe('rc_record', () => {
  const parse: RcParser<Record<string, string>> = rc_parser(
    rc_record(rc_string),
  )

  test('dynamic string key', () => {
    expect(parse({ hello: 'world', a: 'b' })).toEqual(
      successResult({ hello: 'world', a: 'b' }),
    )

    expect(parse({ hello: 1 })).toEqual(
      errorResult("$.hello: Type 'number' is not assignable to 'string'"),
    )
  })

  test('multiple keys and one error', () => {
    expect(parse({ hello: 'world', a: 1 })).toEqual(
      errorResult("$.a: Type 'number' is not assignable to 'string'"),
    )
  })

  test('rc_record of rc_object', () => {
    const parse2: RcParser<Record<string, { hello: string }>> = rc_parser(
      rc_record(rc_object({ hello: rc_string })),
    )

    expect(parse2({ hello: 'world', a: { hello: 1 } })).toEqual(
      errorResult(
        "$.hello: Type 'string' is not assignable to 'object{ hello: string }'",
        "$.a.hello: Type 'number' is not assignable to 'string'",
      ),
    )

    expect(parse2({ hello: { hello: '1' } })).toEqual(
      successResult({
        hello: { hello: '1' },
      }),
    )
  })

  test('rc_record with checkKey', () => {
    const parse2: RcParser<Record<string, string>> = rc_parser(
      rc_record(rc_string, {
        checkKey: (key) => key !== 'a',
      }),
    )

    expect(parse2({ hello: 'world', a: 'b' })).toEqual(
      errorResult("$.a: Key 'a' is not allowed"),
    )

    expect(parse2({ hello: 'world' })).toEqual(
      successResult({ hello: 'world' }),
    )
  })

  test('rc_record with checkKey nested error', () => {
    const parse2 = rc_parser(
      rc_object({
        array: rc_array(
          rc_record(rc_string, {
            checkKey: (key) => key !== 'a',
          }),
        ),
      }),
    )

    expect(parse2({ array: [{ hello: 'world', a: 'b' }] })).toEqual(
      errorResult("$.array[0].a: Key 'a' is not allowed"),
    )
  })

  test('rc_record with checkKey and looseCheck', () => {
    const parse2: RcParser<Record<string, string>> = rc_parser(
      rc_record(rc_string, {
        checkKey: (key) => key !== 'a',
        looseCheck: true,
      }),
    )

    expect(parse2({ hello: 'world', a: 'b', b: 2 })).toEqual(
      successResult({ hello: 'world' }, [
        "$.a: Key 'a' is not allowed",
        "$.b: Type 'number' is not assignable to 'string'",
      ]),
    )

    expect(parse2({ hello: 'world' })).toEqual(
      successResult({ hello: 'world' }),
    )
  })

  test('rc_record with checkKey and looseCheck nested', () => {
    const parse2 = rc_parser(
      rc_object({
        array: rc_array(
          rc_record(rc_string, {
            checkKey: (key) => key !== 'a',
            looseCheck: true,
          }),
        ),
      }),
    )

    expect(parse2({ array: [{ hello: 'world', a: 'b' }] })).toEqual(
      successResult(
        {
          array: [{ hello: 'world' }],
        },
        ["$.array[0].a: Key 'a' is not allowed"],
      ),
    )
  })

  test('rc_record with empty array returns error', () => {
    const parse2 = rc_parser(rc_record(rc_any))

    expect(parse2([])).toEqual(
      errorResult("Type 'array' is not assignable to 'record<string, any>'"),
    )

    expect(parse2({})).toEqual(successResult({}))
  })

  test('fallback warning is reported at the record path', () => {
    const fallback = { fallback: 'used' }
    const schema = rc_record(rc_string).withFallback(fallback)

    expect(
      rc_parse({ invalid: 1, valid: 'a', 'last key': 'b' }, schema),
    ).toEqual(
      successResult(fallback, [
        "Fallback used, errors -> $.invalid: Type 'number' is not assignable to 'string'",
      ]),
    )

    expect(
      rc_parse(
        { nested: { valid: 'a', invalid: 1, last: 'b' } },
        rc_object({ nested: schema }),
      ),
    ).toEqual(
      successResult({ nested: fallback }, [
        "$.nested: Fallback used, errors -> $.invalid: Type 'number' is not assignable to 'string'",
      ]),
    )
  })

  test('error msg bug', () => {
    const valueToParse = {
      test: {
        '*': '*',
        ops: {
          data: [
            {
              field: 'criado_por',
              reference: 'id_user',
            },
          ],
        },
        channels: {
          data: [
            {
              OR: [1, 2, 3],
            },
          ],
          fields_excluded: ['add_users', 'add_profiles', 'type'],
        },
        sdfsdf: '*',
        u2rgpuxmvmws4ze6xgzn6: '*',
        '9l5h87yk8337h8giv1846': '*',
      },
    }

    const testObjSchema = rc_object({
      data: rc_array(rc_unknown).optional(),
      required: rc_boolean,
    })

    const testSchema = rc_object({
      test: rc_record(rc_union(rc_undefined, rc_literals('*'), testObjSchema)),
    })

    const result = rc_parse(valueToParse, testSchema)

    expect(result).toEqual(
      errorResult(
        "$.test.ops|union 3|.required: Type 'undefined' is not assignable to 'boolean'",
        "$.test.ops|union 1|: Type 'object' is not assignable to 'undefined'",
        "$.test.ops|union 2|: Type 'object' is not assignable to 'string(*)'",
        "$.test.channels|union 3|.required: Type 'undefined' is not assignable to 'boolean'",
        "$.test.channels|union 1|: Type 'object' is not assignable to 'undefined'",
        "$.test.channels|union 2|: Type 'object' is not assignable to 'string(*)'",
      ),
    )
  })

  test('pure-fast and any records return shallow copies and ignore prototype keys', () => {
    const anyInput = Object.freeze({ a: 1, b: 'two' })
    const anyRes = rc_parse(anyInput, rc_record(rc_any))
    expect(anyRes).toEqual(successResult({ a: 1, b: 'two' }))
    if (anyRes.ok) {
      expect(anyRes.value).not.toBe(anyInput)
    }

    const protoObj = Object.assign(Object.create({ inherited: 'skip' }), {
      own: 'keep',
    })
    expect(rc_parse(protoObj, rc_record(rc_string))).toEqual(
      successResult({ own: 'keep' }),
    )
  })

  test('integer-like keys', () => {
    const input = { b: 'b', 10: 'ten', a: 'a', 2: 'two' }

    function expectValidInput<T>(schema: RcType<Record<string, T>>) {
      const result = rc_parse(input, schema)

      expect(result).toEqual(successResult(input))
      expect(result.ok && result.value).not.toBe(input)
      expect(result.ok && Object.keys(result.value)).toEqual([
        '2',
        '10',
        'b',
        'a',
      ])
    }

    expectValidInput(rc_record(rc_string))
    expectValidInput(rc_record(rc_unknown))
    expectValidInput(rc_record(rc_string.optional()))
    expectValidInput(rc_record(rc_union(rc_string, rc_boolean)))

    expect(
      rc_parse({ ...input, 3: 3, c: false }, rc_record(rc_string)),
    ).toEqual(
      errorResult(
        "$.3: Type 'number' is not assignable to 'string'",
        "$.c: Type 'boolean' is not assignable to 'string'",
      ),
    )

    expect(
      rc_parse(
        { ...input, 3: 3 },
        rc_record(rc_string, { checkKey: (key) => key !== '10' }),
      ),
    ).toEqual(
      errorResult(
        "$.3: Type 'number' is not assignable to 'string'",
        "$.10: Key '10' is not allowed",
      ),
    )

    expect(rc_parse({ ...input, 3: 3 }, rc_loose_record(rc_string))).toEqual(
      successResult(input, [
        "$.3: Type 'number' is not assignable to 'string'",
      ]),
    )
  })

  test('objects that had keys deleted or have many keys', () => {
    const withDeletedKeys: Record<string, unknown> = { a: 'a', b: 1, c: 'c' }
    delete withDeletedKeys.b

    expect(rc_parse(withDeletedKeys, rc_record(rc_string))).toEqual(
      successResult({ a: 'a', c: 'c' }),
    )
    expect(rc_parse(withDeletedKeys, rc_record(rc_unknown))).toEqual(
      successResult({ a: 'a', c: 'c' }),
    )

    const manyKeys: Record<string, unknown> = {}
    for (let i = 0; i < 200; i++) {
      manyKeys[i % 2 === 0 ? `key${i}` : String(i * 7)] = `value ${i}`
    }

    expect(rc_parse(manyKeys, rc_record(rc_string))).toEqual(
      successResult(manyKeys),
    )
    expect(rc_parse(manyKeys, rc_record(rc_unknown))).toEqual(
      successResult(manyKeys),
    )
    expect(
      rc_parse({ ...manyKeys, key198: 198 }, rc_record(rc_string)),
    ).toEqual(
      errorResult("$.key198: Type 'number' is not assignable to 'string'"),
    )
  })
})
