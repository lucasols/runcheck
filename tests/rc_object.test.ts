import { describe, expect, test } from 'vitest'
import { rc_string_autofix } from '../src/autofixable'
import { rc_enable_obj_strict, rc_get_obj_shape } from '../src/rc_object'
import {
  RcParseResult,
  RcType,
  rc_any,
  rc_array,
  rc_assert_is_valid,
  rc_boolean,
  rc_date,
  rc_get_from_key_as_fallback,
  rc_literals,
  rc_loose_array,
  rc_null,
  rc_number,
  rc_obj_builder,
  rc_obj_extends,
  rc_obj_merge,
  rc_obj_omit,
  rc_obj_pick,
  rc_obj_strict,
  rc_object,
  rc_parse,
  rc_parser,
  rc_record,
  rc_string,
  rc_transform,
  rc_undefined,
  rc_union,
  rc_unknown,
} from '../src/runcheck'
import { errorResult, successResult } from './testUtils'

describe('rc_object', () => {
  test('pass', () => {
    const result: RcParseResult<{ hello: string }> = rc_parse(
      { hello: 'world' },
      rc_object({ hello: rc_string }),
    )

    expect(result).toEqual(successResult({ hello: 'world' }))
  })

  test('input is wrong', () => {
    const result: RcParseResult<{ hello: string }> = rc_parse(
      1,
      rc_object({ hello: rc_string }),
    )

    expect(result).toEqual(
      errorResult(
        "Type 'number' is not assignable to 'object{ hello: string }'",
      ),
    )
  })

  test('input is wrong with fallback', () => {
    const result: RcParseResult<{ hello: string }> = rc_parse(
      1,
      rc_object({ hello: rc_string }).withFallback({ hello: 'world' }),
    )

    expect(result).toEqual(
      successResult({ hello: 'world' }, [
        "Fallback used, errors -> Type 'number' is not assignable to 'object{ hello: string }'",
      ]),
    )
  })

  test('fallback warning is reported at the object path', () => {
    const fallback = { type: 'icon' as const, id: 'default', size: 1 }
    const schema = rc_object({
      type: rc_literals('icon'),
      id: rc_string,
      size: rc_number,
    }).withFallback(fallback)

    expect(rc_parse({ id: 'legacy', size: 1 }, schema)).toEqual(
      successResult(fallback, [
        "Fallback used, errors -> $.type: Type 'undefined' is not assignable to 'string(icon)'",
      ]),
    )

    expect(
      rc_parse(
        [{ label: 'a', icon: { id: 'legacy', size: 1 } }],
        rc_array(rc_object({ label: rc_string, icon: schema })),
      ),
    ).toEqual(
      successResult(
        [{ label: 'a', icon: fallback }],
        [
          "$[0].icon: Fallback used, errors -> $.type: Type 'undefined' is not assignable to 'string(icon)'",
        ],
      ),
    )
  })

  test('primitive fields', () => {
    const date = new Date(0)
    const schema = rc_object({
      str: rc_string,
      num: rc_number,
      bool: rc_boolean,
      optional: rc_string.optional(),
      orNull: rc_number.orNull(),
      orNullish: rc_boolean.orNullish(),
      any: rc_any,
      unknown: rc_unknown,
      null: rc_null,
      undefined: rc_undefined,
      date: rc_date,
      fixed: rc_string_autofix,
      withFallback: rc_number.withFallback(0),
    })

    expect(
      rc_parse(
        {
          str: 'a',
          num: 1,
          bool: false,
          orNull: null,
          orNullish: null,
          any: null,
          null: null,
          date,
          fixed: 1,
          withFallback: 'invalid',
        },
        schema,
      ),
    ).toEqual(
      successResult(
        {
          str: 'a',
          num: 1,
          bool: false,
          optional: undefined,
          orNull: null,
          orNullish: null,
          any: null,
          unknown: undefined,
          null: null,
          undefined,
          date,
          fixed: '1',
          withFallback: 0,
        },
        [
          "$.fixed: Autofixed from error -> Type 'number' is not assignable to 'string'",
          "$.withFallback: Fallback used, errors -> Type 'string' is not assignable to 'number'",
        ],
      ),
    )

    const base = {
      str: 'a',
      num: 1,
      bool: true,
      orNull: null,
      null: null,
      date,
      fixed: 'a',
    }

    expect(rc_parse({ ...base, num: NaN }, schema)).toEqual(
      errorResult("$.num: Type 'NaN' is not assignable to 'number'"),
    )
    expect(rc_parse({ ...base, str: null }, schema)).toEqual(
      errorResult("$.str: Type 'null' is not assignable to 'string'"),
    )
    expect(rc_parse({ ...base, optional: null }, schema)).toEqual(
      errorResult(
        "$.optional: Type 'null' is not assignable to 'undefined | string'",
      ),
    )
    expect(rc_parse({ ...base, orNull: undefined }, schema)).toEqual(
      errorResult(
        "$.orNull: Type 'undefined' is not assignable to 'null | number'",
      ),
    )
    expect(rc_parse({ ...base, null: undefined }, schema)).toEqual(
      errorResult("$.null: Type 'undefined' is not assignable to 'null'"),
    )
    expect(rc_parse({ ...base, undefined: null }, schema)).toEqual(
      errorResult("$.undefined: Type 'null' is not assignable to 'undefined'"),
    )
    expect(rc_parse({ ...base, date: new Date(NaN) }, schema)).toEqual(
      errorResult("$.date: Type 'object' is not assignable to 'date'"),
    )
  })

  test('literal fields', () => {
    const status = rc_literals('active', 'archived', 1, true)
    const schema = rc_object({
      status,
      optional: status.optional(),
      orNull: status.orNull(),
      withFallback: status.withFallback('active'),
      withPredicate: status.where((value) => value !== 'archived'),
    })

    expect(
      rc_parse(
        {
          status: 1,
          orNull: null,
          withFallback: 'deleted',
          withPredicate: true,
        },
        schema,
      ),
    ).toEqual(
      successResult(
        {
          status: 1,
          optional: undefined,
          orNull: null,
          withFallback: 'active',
          withPredicate: true,
        },
        [
          "$.withFallback: Fallback used, errors -> Type 'string(deleted)' is not assignable to 'string(active) | string(archived) | number(1) | boolean(true)'",
        ],
      ),
    )

    const base = { status: 'active', orNull: 'archived', withPredicate: 1 }

    expect(rc_parse({ ...base, status: 'deleted' }, schema)).toEqual(
      errorResult(
        "$.status: Type 'string(deleted)' is not assignable to 'string(active) | string(archived) | number(1) | boolean(true)'",
      ),
    )
    expect(rc_parse({ ...base, optional: null }, schema)).toEqual(
      errorResult(
        "$.optional: Type 'null' is not assignable to 'undefined | string(active) | string(archived) | number(1) | boolean(true)'",
      ),
    )
    expect(rc_parse({ ...base, withPredicate: 'archived' }, schema)).toEqual(
      errorResult(
        "$.withPredicate: Predicate failed for type 'string(active) | string(archived) | number(1) | boolean(true)'",
      ),
    )
  })

  test('primitive fields read from alternative and snake case keys', () => {
    const schema = rc_object(
      {
        renamed: rc_get_from_key_as_fallback('oldName', rc_string),
        camelCase: rc_number.orNull(),
      },
      { normalizeKeysFrom: 'snake_case' },
    )

    expect(rc_parse({ oldName: 'a', camel_case: null }, schema)).toEqual(
      successResult({ renamed: 'a', camelCase: null }),
    )
    expect(rc_parse({ renamed: 'b', camelCase: 1 }, schema)).toEqual(
      successResult({ renamed: 'b', camelCase: 1 }),
    )
    expect(rc_parse({ oldName: 1, camel_case: 1 }, schema)).toEqual(
      errorResult("$.renamed: Type 'number' is not assignable to 'string'"),
    )
    expect(
      rc_parse(
        { oldName: 'a', camel_case: 1 },
        rc_obj_strict(
          {
            renamed: rc_get_from_key_as_fallback('oldName', rc_string),
            camelCase: rc_number,
          },
          { normalizeKeysFrom: 'snake_case' },
        ),
      ),
    ).toEqual(successResult({ renamed: 'a', camelCase: 1 }))
  })

  test('input property is wrong', () => {
    const result: RcParseResult<{ hello: string }> = rc_parse(
      { hello: 1 },
      rc_object({ hello: rc_string }),
    )

    expect(result).toEqual(
      errorResult("$.hello: Type 'number' is not assignable to 'string'"),
    )
  })

  test('input properties are wrong', () => {
    const result: RcParseResult<{ hello: string; ok: number; world: string }> =
      rc_parse(
        { hello: 1, ok: '2', world: 'ok' },
        rc_object({ hello: rc_string, ok: rc_number, world: rc_string }),
      )

    expect(result).toEqual(
      errorResult(
        "$.hello: Type 'number' is not assignable to 'string'",
        "$.ok: Type 'string' is not assignable to 'number'",
      ),
    )
  })

  test('nested object error', () => {
    const result = rc_parse(
      { hello: { world: 1 }, value: 'ok', array: [1, 2] },
      rc_object({
        hello: rc_object({ world: rc_string }),
        value: rc_string,
        array: rc_array(rc_number),
      }),
    )

    type Prettify<T> =
      T extends Record<string, any> ?
        {
          [K in keyof T]: Prettify<T[K]>
        }
      : T

    if (!result.error) {
      type Data = Prettify<typeof result.data>

      const _data: Data = {
        hello: { world: '1' },
        value: 'ok',
        array: [1, 2],
      }
    }

    expect(result).toEqual(
      errorResult("$.hello.world: Type 'number' is not assignable to 'string'"),
    )
  })

  test('2 levels nested object error', () => {
    const result = rc_parse(
      { hello: { world: { value: '1' } }, value: 'ok' },
      rc_object({
        hello: {
          world: {
            value: rc_number,
          },
        },
        value: rc_string,
      }),
    )

    if (!result.error) {
      type Data = typeof result.data

      const _data: Data = { hello: { world: { value: 1 } }, value: 'ok' }
    }

    expect(result).toEqual(
      errorResult(
        "$.hello.world.value: Type 'string' is not assignable to 'number'",
      ),
    )
  })

  test('allow excess properties', () => {
    const input = { id: 4, user: 'hello', excess: 'world' }

    const result = rc_parse(
      input,
      rc_object({ user: rc_string.optional(), id: rc_number }),
    )

    expect(result).toEqual(successResult({ id: 4, user: 'hello' }))
  })

  test('handle optional props', () => {
    const input = { id: 4 }

    const result = rc_parse(
      input,
      rc_object({
        user: rc_string.optional(),
        id: rc_number,
      }),
    )

    expect(result).toEqual(successResult({ id: 4 }))
  })

  test('optional object', () => {
    const input = undefined

    const result = rc_parse(
      input,
      rc_object({
        user: rc_string,
        id: rc_number,
      }).optional(),
    )

    expect(result.error).toBeFalsy()
  })

  test('object with array element error', () => {
    const input = {
      id: 4,
      user: 'hello',
      array: [1, 2, '3'],
    }

    const result = rc_parse(
      input,
      rc_object({
        user: rc_string,
        id: rc_number,
        array: rc_array(rc_number),
      }),
    )

    expect(result).toEqual(
      errorResult("$.array[2]: Type 'string' is not assignable to 'number'"),
    )
  })

  test('object with array element object error', () => {
    const input = {
      id: 4,
      user: 'hello',
      array: [{ id: 1 }, { id: 2 }, { id: '3' }],
    }

    const result = rc_parse(
      input,
      rc_object({
        user: rc_string,
        id: rc_number,
        array: rc_array(rc_object({ id: rc_number })),
      }),
    )

    expect(result).toEqual(
      errorResult("$.array[2].id: Type 'string' is not assignable to 'number'"),
    )
  })
})

describe('rc_obj_merges', () => {
  test('merge', () => {
    const parser = rc_parser(
      rc_obj_merge(
        rc_object({
          a: rc_string,
          b: rc_number,
        }),
        rc_object({
          c: rc_string,
        }),
      ),
    )

    const input = { a: 'hello', b: 1, c: 'world' }

    expect(parser(input)).toEqual(
      successResult({
        a: 'hello',
        b: 1,
        c: 'world',
      }),
    )

    const input2 = { a: 'hello', b: 1, c: 2 }

    const result = parser(input2)

    expect(result).toEqual(
      errorResult("$.c: Type 'number' is not assignable to 'string'"),
    )
  })
})

describe('rc_get_from_key_as_fallback', () => {
  const objSchema = {
    id: rc_get_from_key_as_fallback('user_id', rc_number),
    renamed: rc_get_from_key_as_fallback('old_name', rc_number),
    name: rc_string,
  }

  const testSchema = rc_object(objSchema)

  const parse = rc_parser(testSchema)

  test('input with renamed key', () => {
    const input = { user_id: 1, old_name: 2, name: 'hello' }

    const result = parse(input)

    expect(result).toEqual(
      successResult({
        id: 1,
        renamed: 2,
        name: 'hello',
      }),
    )
  })

  test('input with original key', () => {
    const input = { id: 1, renamed: 2, name: 'hello' }

    const result = parse(input)

    expect(result).toEqual(
      successResult({
        id: 1,
        renamed: 2,
        name: 'hello',
      }),
    )
  })

  test('input with wrong type', () => {
    const input = { user_id: '1', renamed: 2, name: 'hello' }

    const result = parse(input)

    expect(result).toEqual(
      errorResult("$.id: Type 'string' is not assignable to 'number'"),
    )
  })

  test('input with wrong keys', () => {
    const input = { user_ids: '1', olds_name: 2, name: 'hello' }

    const result = parse(input)

    expect(result).toEqual(
      errorResult(
        "$.id: Type 'undefined' is not assignable to 'number'",
        "$.renamed: Type 'undefined' is not assignable to 'number'",
      ),
    )
  })

  test('works in rc_strict_obj', () => {
    const input = { user_id: 1, old_name: 2, name: 'hello' }

    const result = rc_parse(input, rc_obj_strict(objSchema))

    expect(result).toEqual(
      successResult({
        id: 1,
        renamed: 2,
        name: 'hello',
      }),
    )
  })

  describe('rc_array with unique key option', () => {
    const helloParser = rc_parser(
      rc_array(
        rc_object({
          id: rc_get_from_key_as_fallback('oldKey', rc_number),
        }),
        { unique: 'id' },
      ),
    )

    test('invalid input', () => {
      const wrongResult: RcParseResult<{ id: number }[]> = helloParser([
        { oldKey: 1 },
        { id: 1 },
        { id: 2 },
        { id: 3 },
      ])

      expect(wrongResult).toEqual(
        errorResult('$[1].id: Type \'number\' with value "1" is not unique'),
      )
    })

    test('valid input', () => {
      const validInput = [{ oldKey: 1 }, { id: 2 }, { id: 3 }]

      expect(helloParser(validInput)).toMatchInlineSnapshot(
        successResult([{ id: 1 }, { id: 2 }, { id: 3 }]),
      )
    })
  })

  test('a value parsed with rc_get_from_key_as_fallback can be validated back with the same schema', () => {
    const input = { user_id: 1, excess: 2, name: 'hello' }

    const schema = rc_object({
      id: rc_get_from_key_as_fallback('user_id', rc_number),
      id_copy: rc_get_from_key_as_fallback('user_id', rc_number),
      name: rc_string,
    })

    const result = rc_parse(input, schema)

    if (result.error) {
      throw new Error('unexpected error')
    }

    expect(result).toEqual(
      successResult({
        id: 1,
        id_copy: 1,
        name: 'hello',
      }),
    )

    const result2 = rc_parse(result.data, schema)

    expect(result2).toEqual(
      successResult({
        id: 1,
        id_copy: 1,
        name: 'hello',
      }),
    )
  })
})

test('rc_object key name normalization', () => {
  const input = {
    user_id: 1,
    old_name: 2,
    name: 'hello',
  }

  const result = rc_parse(
    input,
    rc_object(
      {
        userId: rc_number,
        oldName: rc_number,
        name: rc_string,
      },
      { normalizeKeysFrom: 'snake_case' },
    ),
  )

  expect(result).toEqual(
    successResult({
      userId: 1,
      oldName: 2,
      name: 'hello',
    }),
  )
})

describe('rc_object with extends option', () => {
  test('rc_object with extends: true behaves like rc_obj_extends', () => {
    const schema = rc_object(
      {
        name: rc_string,
        id: rc_number,
      },
      { extends: true },
    )

    expect(rc_parse({ name: 'hello', id: 1, extra: 'world' }, schema)).toEqual(
      successResult({ name: 'hello', id: 1, extra: 'world' }),
    )
  })

  test('rc_object with extends: false behaves like regular object', () => {
    const schema = rc_object(
      {
        name: rc_string,
        id: rc_number,
      },
      { extends: false },
    )

    expect(rc_parse({ name: 'hello', id: 1, extra: 'world' }, schema)).toEqual(
      successResult({ name: 'hello', id: 1 }),
    )
  })

  test('rc_object without extends option behaves like regular object', () => {
    const schema = rc_object({
      name: rc_string,
      id: rc_number,
    })

    expect(rc_parse({ name: 'hello', id: 1, extra: 'world' }, schema)).toEqual(
      successResult({ name: 'hello', id: 1 }),
    )
  })

  test('rc_object with extends: true and normalizeKeysFrom works together', () => {
    const schema = rc_object(
      {
        userName: rc_string,
        userId: rc_number,
      },
      { extends: true, normalizeKeysFrom: 'snake_case' },
    )

    expect(
      rc_parse({ user_name: 'hello', user_id: 1, extra: 'world' }, schema),
    ).toEqual(
      successResult({
        userName: 'hello',
        userId: 1,
        extra: 'world',
        user_name: 'hello',
        user_id: 1,
      }),
    )
  })
})

test('rc_get_obj_schema', () => {
  const baseSchema = rc_object({
    userId: rc_number,
    oldName: rc_number,
    name: rc_string,
  })

  const subSchema = rc_get_obj_shape(baseSchema).name

  expect(rc_parse('hello', subSchema)).toEqual(successResult('hello'))
})

describe('rc_extends_obj', () => {
  test('extends object', () => {
    const schema = rc_obj_extends({
      name: rc_number,
    })

    expect(rc_parse({ name: 1, a: 2, c: 3 }, schema)).toEqual(
      successResult({ name: 1, a: 2, c: 3 }),
    )
  })

  test('extends object with transformed response', () => {
    const schema = rc_obj_extends({
      name: rc_transform(rc_number, (v) => v + 1),
    })

    expect(rc_parse({ name: 1, a: 2, c: 3 }, schema)).toEqual(
      successResult({ name: 2, a: 2, c: 3 }),
    )
  })

  test('extends object with rc_get_from_key_as_fallback response', () => {
    const schema = rc_obj_extends({
      newKeyName: rc_get_from_key_as_fallback('name', rc_number),
    })

    expect(rc_parse({ name: 1, a: 2, c: 3 }, schema)).toEqual(
      successResult({ newKeyName: 1, a: 2, c: 3, name: 1 }),
    )
  })

  test('extends object using existing object schema', () => {
    const baseSchema = rc_object({
      name: rc_string,
      id: rc_number,
    })

    const schema = rc_obj_extends(baseSchema)

    expect(rc_parse({ name: 'hello', id: 1, extra: 'world' }, schema)).toEqual(
      successResult({ name: 'hello', id: 1, extra: 'world' }),
    )
  })

  test('extends object using existing object schema preserves validation', () => {
    const baseSchema = rc_object({
      name: rc_string,
      id: rc_number,
    })

    const schema = rc_obj_extends(baseSchema)

    expect(rc_parse({ name: 123, id: 1, extra: 'world' }, schema)).toEqual(
      errorResult("$.name: Type 'number' is not assignable to 'string'"),
    )
  })

  test('extends object using existing object schema with options should ignore options', () => {
    const baseSchema = rc_object({
      userName: rc_string,
      userId: rc_number,
    })

    const schema = rc_obj_extends(baseSchema, {
      normalizeKeysFrom: 'snake_case',
    })

    // Options should be ignored when using existing schema - it should use the original keys
    expect(
      rc_parse({ userName: 'hello', userId: 1, extra: 'world' }, schema),
    ).toEqual(successResult({ userName: 'hello', userId: 1, extra: 'world' }))
  })

  test('throws error when using non-object schema', () => {
    const stringSchema = rc_string as any

    expect(() => rc_obj_extends(stringSchema)).toThrow(
      'rc_obj_extends: schema must be an object type',
    )
  })
})

describe('rc_obj_pick', () => {
  const baseSchema = rc_object({
    userId: rc_number,
    oldName: rc_number,
    name: rc_string,
    a: rc_number,
    b: rc_number,
    c: rc_number,
  })

  test('pick keys success', () => {
    const schema = rc_obj_pick(baseSchema, ['userId', 'name'])

    const result = rc_parse({ userId: 1, name: 'hello' }, schema)

    expect(result).toEqual(successResult({ userId: 1, name: 'hello' }))

    rc_assert_is_valid(result)
  })

  test('pick keys excess keys', () => {
    const schema = rc_obj_pick(baseSchema, ['userId', 'name'])

    const result = rc_parse({ userId: 1, name: 'hello', err: 1 }, schema)

    expect(result).toEqual(successResult({ userId: 1, name: 'hello' }))
  })
})

describe('rc_obj_omit', () => {
  const baseSchema = rc_object({
    userId: rc_number,
    oldName: rc_number,
    name: rc_string,
    a: rc_number,
    b: rc_number,
    c: rc_number,
  })

  test('omit keys success', () => {
    const schema = rc_obj_omit(baseSchema, ['userId', 'name'])

    const result = rc_parse({ oldName: 1, a: 2, b: 3, c: 4 }, schema)

    expect(result).toEqual(successResult({ oldName: 1, a: 2, b: 3, c: 4 }))
  })

  test('omit keys excess keys', () => {
    const schema = rc_obj_omit(baseSchema, ['userId', 'name'])

    const result = rc_parse({ oldName: 1, a: 2, b: 3, c: 4, err: 1 }, schema)

    expect(result).toEqual(successResult({ oldName: 1, a: 2, b: 3, c: 4 }))
  })

  test('missing keys', () => {
    const schema = rc_obj_omit(baseSchema, ['userId', 'name'])

    const result = rc_parse({ a: 2, b: 3, c: 4 }, schema)

    expect(result).toEqual(
      errorResult("$.oldName: Type 'undefined' is not assignable to 'number'"),
    )
  })
})

test('reproduce wrong message bug', () => {
  const dataToValidate = [
    {
      attachments: [
        {
          id: 'GpkM0HesSgi5cJZifxGPB-2',
          ext: 'png',
          date: '2023-04-06T15:14',
          file: {
            data: [137, 96, 130],
            type: 'Buffer',
          },
          name: 'Screen Shot',
          size: 306577,
          type: 'image',
          user: {
            id: 82,
            name: 'Teilor Magrin',
          },
          isNew: true,
          status: 'temp_uploaded',
          user_id: 82,
          fileType: 'image/png',
          originalName: 'Screen Shot.png',
        },
      ],
    },
  ]

  const apiFileObjSchema = rc_object({
    id: rc_string,
    name: rc_string,
    originalName: rc_string,
    ext: rc_string,
    fileType: rc_string,
    file: rc_string,
    size: rc_number,
    user_id: rc_number.orNull(),
    videoThumb: rc_string.optional(),
    universal_file: rc_string.optional(),
    transcription: rc_string.optional(),
    short_transcription: rc_string.optional(),
    audio_conversion_status: rc_literals(
      'pending',
      'success',
      'error',
    ).optional(),
  })

  const attachmentsSchema = rc_loose_array(apiFileObjSchema).withFallback([])

  const schema = rc_object({
    attachments: attachmentsSchema.orNullish(),
  })

  const result = rc_parse(dataToValidate, rc_array(schema))

  expect(result).toMatchObject({
    warnings: [
      "$[0].attachments[0]: Rejected, error -> #.file: Type 'object' is not assignable to 'string'",
    ],
  })
})

describe('rc_obj_builder', () => {
  type ArrayProps = {
    primitiveArray: string[]
    optionalPrimitiveArray?: number[]
    primitiveArrayOrNull: string[] | null
    primitiveArrayOrNullish?: string[] | null

    objArray: {
      a: string
    }[]
    optionalObjArray?: {
      a: string
    }[]
    objArrayOrNull:
      | {
          a: string
        }[]
      | null
    objArrayOrNullish?:
      | {
          a: string
        }[]
      | null
  }

  type Test = {
    a: string
    b: number
    c?: string
    obj: {
      a: string
      b: number
      array?: number[]
      looseArray: string[]
      veryLongPropertyNameThatShouldBeAutocompleted: string
    }
    objOrNull: {
      a: string
      literal: 'a' | 'b' | 'c'
    } | null
    obj2: {
      a: string
    }
    literal: 'a' | 'b'
    literalInObjArray: null | {
      items: {
        id: string
        type: 'a' | 'b' | 'c'
      }[]
    }
    obj2OrNull?: {
      a: string
    } | null
  } & ArrayProps

  const obj2 = rc_object({
    a: rc_string,
  })

  const obj3 = rc_obj_builder<{ a: string }>()({
    a: rc_string,
  })

  const shape = rc_obj_builder<Test>()({
    a: rc_string,
    b: rc_number,
    c: rc_string.optional(),
    obj: {
      a: rc_string,
      b: rc_number,
      array: rc_array(rc_number).optional(),
      looseArray: rc_loose_array(rc_string),
      veryLongPropertyNameThatShouldBeAutocompleted: rc_string,
    },
    objOrNull: rc_object({
      a: rc_string,
      literal: rc_literals('a', 'b', 'c'),
    }).orNull(),
    obj2,
    literal: rc_literals('a', 'b'),
    literalInObjArray: rc_object({
      items: rc_loose_array(
        rc_object({
          id: rc_string,
          type: rc_literals('a', 'b', 'c'),
        }),
      ),
    }).orNull(),
    obj2OrNull: obj3.orNullish(),
    primitiveArray: ['array_of', rc_string],
    optionalPrimitiveArray: ['optional_array_of', rc_number],
    primitiveArrayOrNull: ['null_or_array_of', rc_string],
    primitiveArrayOrNullish: ['nullish_or_array_of', rc_string],
    objArray: ['array_of', { a: rc_string }],
    optionalObjArray: ['optional_array_of', { a: rc_string }],
    objArrayOrNull: ['null_or_array_of', { a: rc_string }],
    objArrayOrNullish: ['nullish_or_array_of', { a: rc_string }],
  })

  const baseValues = {
    a: 'a',
    b: 1,
    c: 'c',
    literal: 'a',
    obj: {
      a: 'a',
      b: 1,
      looseArray: ['a', 'b'],
      veryLongPropertyNameThatShouldBeAutocompleted: 'a',
    },
    objOrNull: null,
    obj2: { a: 'a' },
    literalInObjArray: null,
    primitiveArray: ['a'],
    optionalPrimitiveArray: [1, 2],
    primitiveArrayOrNull: ['a'],
    primitiveArrayOrNullish: ['a'],
    objArray: [{ a: 'a' }],
    optionalObjArray: [{ a: 'a' }],
    objArrayOrNull: [{ a: 'a' }],
    objArrayOrNullish: [{ a: 'a' }],
  }

  test('with base values', () => {
    const result = rc_parse(baseValues, shape)

    expect(result).toEqual(successResult(expect.anything()))
  })

  test('with undefined/null values', () => {
    const result = rc_parse(
      {
        ...baseValues,
        optionalPrimitiveArray: undefined,
        primitiveArrayOrNull: null,
        primitiveArrayOrNullish: null,
        optionalObjArray: undefined,
        objArrayOrNull: null,
        objArrayOrNullish: null,
      },
      shape,
    )

    expect(result).toEqual(successResult(expect.anything()))
  })

  test('with undefined on nullish schemas', () => {
    const result = rc_parse(
      {
        ...baseValues,
        primitiveArrayOrNullish: undefined,
        objArrayOrNullish: undefined,
      },
      shape,
    )

    expect(result).toEqual(successResult(expect.anything()))
  })

  describe('array props with loose array', () => {
    const schema = rc_obj_builder<ArrayProps>()({
      primitiveArray: ['loose_array_of', rc_string],
      optionalPrimitiveArray: ['optional_loose_array_of', rc_number],
      primitiveArrayOrNull: ['null_or_loose_array_of', rc_string],
      primitiveArrayOrNullish: ['nullish_or_loose_array_of', rc_string],
      objArray: ['loose_array_of', { a: rc_string }],
      optionalObjArray: ['optional_loose_array_of', { a: rc_string }],
      objArrayOrNull: ['null_or_loose_array_of', { a: rc_string }],
      objArrayOrNullish: ['nullish_or_loose_array_of', { a: rc_string }],
    })

    const baseArrayValues: ArrayProps = {
      primitiveArray: ['a'],
      optionalPrimitiveArray: [1, 2],
      primitiveArrayOrNull: ['a'],
      primitiveArrayOrNullish: ['a'],
      objArray: [{ a: 'a' }],
      objArrayOrNull: [{ a: 'a' }],
      objArrayOrNullish: [{ a: 'a' }],
    }

    test('with values', () => {
      const result = rc_parse(baseArrayValues, schema)

      expect(result).toEqual(successResult(expect.anything()))
    })

    test('with undefined/null values', () => {
      const result = rc_parse(
        {
          ...baseArrayValues,
          optionalPrimitiveArray: undefined,
          primitiveArrayOrNull: null,
          primitiveArrayOrNullish: null,
          objArrayOrNull: null,
          objArrayOrNullish: null,
        },
        schema,
      )

      expect(result).toEqual(successResult(expect.anything()))
    })

    test('with undefined on nullish schemas', () => {
      const result = rc_parse(
        {
          ...baseArrayValues,
          primitiveArrayOrNullish: undefined,
          objArrayOrNullish: undefined,
        },
        schema,
      )

      expect(result).toEqual(successResult(expect.anything()))
    })

    test('with warnings', () => {
      const result = rc_parse(
        {
          primitiveArray: [1, 'ok'],
          optionalPrimitiveArray: [1, 'err'],
          primitiveArrayOrNull: ['ok', 0],
          primitiveArrayOrNullish: ['ok', 0],
          optionalObjArray: [{ a: 'a' }, { a: 0 }],
          objArray: [{ a: 'a' }, { a: 0 }],
          objArrayOrNull: [{ a: 'a' }, { a: 0 }],
          objArrayOrNullish: [{ a: 'a' }, { a: 0 }],
        },
        schema,
      )

      expect(result).toEqual(
        successResult(
          {
            primitiveArray: ['ok'],
            optionalPrimitiveArray: [1],
            primitiveArrayOrNull: ['ok'],
            primitiveArrayOrNullish: ['ok'],
            optionalObjArray: [{ a: 'a' }],
            objArray: [{ a: 'a' }],
            objArrayOrNull: [{ a: 'a' }],
            objArrayOrNullish: [{ a: 'a' }],
          },
          [
            "$.primitiveArray[0]: Rejected, error -> Type 'number' is not assignable to 'string'",
            "$.optionalPrimitiveArray[1]: Rejected, error -> Type 'string' is not assignable to 'number'",
            "$.primitiveArrayOrNull[1]: Rejected, error -> Type 'number' is not assignable to 'string'",
            "$.primitiveArrayOrNullish[1]: Rejected, error -> Type 'number' is not assignable to 'string'",
            "$.objArray[1]: Rejected, error -> #.a: Type 'number' is not assignable to 'string'",
            "$.optionalObjArray[1]: Rejected, error -> #.a: Type 'number' is not assignable to 'string'",
            "$.objArrayOrNull[1]: Rejected, error -> #.a: Type 'number' is not assignable to 'string'",
            "$.objArrayOrNullish[1]: Rejected, error -> #.a: Type 'number' is not assignable to 'string'",
          ],
        ),
      )
    })
  })
})

describe('rc_strict_obj', () => {
  test('stric object', () => {
    const input = { id: 4, user: 'hello', excess: 'world' }

    const result = rc_parse(
      input,
      rc_obj_strict({ user: rc_string, id: rc_number }),
    )

    expect(result).toEqual(
      errorResult("Key 'excess' is not defined in the object shape"),
    )
  })

  test('strict object keeps strictness with modifiers', () => {
    const input = { id: 4, user: 'hello', excess: 'world' }

    const result = rc_parse(
      input,
      rc_obj_strict({ user: rc_string, id: rc_number }).optional(),
    )

    expect(result).toEqual(
      errorResult("Key 'excess' is not defined in the object shape"),
    )
  })

  test('rc_enable_obj_strict: use a obj type as input', () => {
    const objSchema = rc_object({ user: rc_string, id: rc_number })

    const strictObjSchema = rc_enable_obj_strict(objSchema)

    const input = { id: 4, user: 'hello', excess: 'world' }

    const result = rc_parse(input, strictObjSchema)

    expect(result).toEqual(
      errorResult("Key 'excess' is not defined in the object shape"),
    )
  })

  test('rc_enable_obj_strict: use a obj type as input, recursive', () => {
    const objSchema = rc_object({
      user: rc_string,
      id: rc_number,
      obj: rc_object({ user: rc_string, id: rc_number }),
      obj2: { string: rc_string },
    })

    const strictObjSchema = rc_enable_obj_strict(objSchema)

    const input = {
      id: 4,
      user: 'hello',
      obj: { id: 4, user: 'hello', excess: 'world' },
      obj2: { string: 'hello', excess: 'world' },
    }

    const result = rc_parse(input, strictObjSchema)

    expect(result).toEqual(
      errorResult(
        "$.obj: Key 'excess' is not defined in the object shape",
        "$.obj2: Key 'excess' is not defined in the object shape",
      ),
    )
  })

  test('rc_enable_obj_strict: disable recursive strict obj', () => {
    const objSchema = rc_object({
      user: rc_string,
      id: rc_number,
      obj: rc_object({ user: rc_string, id: rc_number }),
      obj2: { string: rc_string },
    })

    const strictObjSchema = rc_enable_obj_strict(objSchema, {
      nonRecursive: true,
    })

    const input = {
      id: 4,
      user: 'hello',
      obj: { id: 4, user: 'hello', excess: 'world' },
      obj2: { string: 'hello', excess: 'world' },
    }

    const result = rc_parse(input, strictObjSchema)

    expect(result).toEqual(
      successResult({
        id: 4,
        user: 'hello',
        obj: { id: 4, user: 'hello' },
        obj2: { string: 'hello' },
      }),
    )
  })

  test('rc_enable_obj_strict: recursive should affect objects inside arrays', () => {
    const objSchema = rc_object({
      array: rc_array(rc_object({ id: rc_number, user: rc_string })),
    })

    const strictObjSchema = rc_enable_obj_strict(objSchema)

    const input = {
      array: [
        { id: 4, user: 'hello', excess: 'world' },
        { id: 4, user: 'hello', excess: 'world' },
      ],
    }

    const result = rc_parse(input, strictObjSchema)

    expect(result).toEqual(
      errorResult(
        "$.array[0]: Key 'excess' is not defined in the object shape",
      ),
    )
  })

  test('input with less keys than the shape', () => {
    const input = { id: 4 }

    const result = rc_parse(
      input,
      rc_obj_strict({ user: rc_string, id: rc_number }),
    )

    expect(result).toEqual(
      errorResult("$.user: Type 'undefined' is not assignable to 'string'"),
    )
  })

  test('missing and extra keys', () => {
    const input = { id: 4, extra: 'hello', extra2: 'hello' }

    const result = rc_parse(
      input,
      rc_obj_strict({ user: rc_string, id: rc_number }),
    )

    expect(result).toEqual(
      errorResult(
        "Key 'user' is missing",
        "Key 'extra' is not defined in the object shape",
        "Key 'extra2' is not defined in the object shape",
      ),
    )
  })

  test('input with missing optional key should not return error', () => {
    const input = { user: 1 }

    const result = rc_parse(
      input,
      rc_obj_strict({ user: rc_number, optional_extra: rc_number.optional() }),
    )

    expect(result).toEqual(
      successResult({ user: 1, optional_extra: undefined }),
    )
  })
})

test('rc_obj_builder should return error for wrong schema', () => {
  rc_obj_builder<{ a: string }>()({
    a: rc_string,
    // @ts-expect-error - should return a excess key error
    b: rc_number,
  })

  // @ts-expect-error - should return a missing key error
  rc_obj_builder<{ a: string; b: number }>()({
    a: rc_string,
  })

  rc_obj_builder<{ a: 'ok' | 'wrong' | null }>()({
    // @ts-expect-error - should return a invalid schema error
    a: rc_literals('ok', 'wrong'),
  })

  expect(true).toEqual(true)
})

test('reproduce bug in rc_rename_from_key: return validation error on parsed JSON', () => {
  type LegacyPlanSeatPermissions = {
    current_plan: string
    exceded_actions: boolean
    has_access_pages: boolean
    payment_expired: boolean
    plan_level: string
    can_access_lowcode: boolean
  }

  const planSeatPermissionsSchema = rc_obj_builder<LegacyPlanSeatPermissions>()(
    {
      current_plan: rc_string,
      exceded_actions: rc_boolean,
      has_access_pages: rc_boolean,
      payment_expired: rc_boolean,
      plan_level: rc_string,
      can_access_lowcode: rc_boolean,
    },
  )

  type NewLegacyPlanSeatPermissions = {
    can_create_premium_fields: boolean
    can_create_premium_blocks: boolean
  }

  const newPlanSeatPermissionsSchema =
    rc_obj_builder<NewLegacyPlanSeatPermissions>()({
      can_create_premium_fields: rc_boolean,
      can_create_premium_blocks: rc_boolean,
    })

  const userDataSchema = rc_object({
    plan_seat_permissions: planSeatPermissionsSchema.optional(),
    legacy_plan_permissions: rc_get_from_key_as_fallback(
      'plan_seat_permissions',
      newPlanSeatPermissionsSchema.optional(),
    ),
  })

  const inputJSON =
    '{"data":{"plan_seat_permissions":{"current_plan":"developer","exceded_actions":false,"has_access_pages":true,"payment_expired":false,"plan_level":"developer","can_access_lowcode":true},"legacy_plan_permissions":{"can_create_premium_fields":true,"can_create_premium_blocks":true}},"timestamp":1698724504554,"version":"0","kb":1.6640625}'

  const parsedJSON = JSON.parse(inputJSON)

  expect(parsedJSON).toMatchInlineSnapshot(`
    {
      "data": {
        "legacy_plan_permissions": {
          "can_create_premium_blocks": true,
          "can_create_premium_fields": true,
        },
        "plan_seat_permissions": {
          "can_access_lowcode": true,
          "current_plan": "developer",
          "exceded_actions": false,
          "has_access_pages": true,
          "payment_expired": false,
          "plan_level": "developer",
        },
      },
      "kb": 1.6640625,
      "timestamp": 1698724504554,
      "version": "0",
    }
  `)

  const result = rc_parse(
    JSON.parse(inputJSON),
    rc_object({
      data: userDataSchema,
      timestamp: rc_number,
      version: rc_string,
      kb: rc_number,
    }),
  )

  expect(result.ok && result.data).toMatchInlineSnapshot(`
    {
      "data": {
        "legacy_plan_permissions": {
          "can_create_premium_blocks": true,
          "can_create_premium_fields": true,
        },
        "plan_seat_permissions": {
          "can_access_lowcode": true,
          "current_plan": "developer",
          "exceded_actions": false,
          "has_access_pages": true,
          "payment_expired": false,
          "plan_level": "developer",
        },
      },
      "kb": 1.6640625,
      "timestamp": 1698724504554,
      "version": "0",
    }
  `)
})

describe('rc_obj_builder modifiers', () => {
  describe('optional', () => {
    type Type = {
      obj: undefined | { a: string }
      obj2?: { a: string }
    }

    const shape = rc_obj_builder<Type>()({
      obj: ['optional', { a: rc_string }],
      obj2: ['optional', { a: rc_string }],
    })

    test('pass', () => {
      expect(rc_parse({ obj: { a: 'a' }, obj2: { a: 'a' } }, shape)).toEqual(
        successResult({ obj: { a: 'a' }, obj2: { a: 'a' } }),
      )

      expect(rc_parse({ obj: undefined, obj2: undefined }, shape)).toEqual(
        successResult({}),
      )

      expect(rc_parse({ obj: { a: 'a' } }, shape)).toEqual(
        successResult({ obj: { a: 'a' } }),
      )
    })

    test('fail', () => {
      expect(rc_parse({ obj: null }, shape)).toEqual(
        errorResult(
          "$.obj: Type 'null' is not assignable to 'undefined | object{ a: string }'",
        ),
      )
    })
  })

  describe('nullish_or', () => {
    type Type = {
      obj: null | undefined | { a: string; b: number }
      obj2?: null | { a: string }
    }

    const shape = rc_obj_builder<Type>()({
      obj: ['nullish_or', { a: rc_string, b: rc_number }],
      obj2: ['nullish_or', { a: rc_string }],
    })

    test('pass', () => {
      expect(
        rc_parse({ obj: { a: 'a', b: 1 }, obj2: { a: 'a' } }, shape),
      ).toEqual(successResult({ obj: { a: 'a', b: 1 }, obj2: { a: 'a' } }))

      expect(rc_parse({ obj: undefined, obj2: undefined }, shape)).toEqual(
        successResult({}),
      )

      expect(rc_parse({ obj: null, obj2: null }, shape)).toEqual(
        successResult({ obj: null, obj2: null }),
      )

      expect(rc_parse({ obj: { a: 'a', b: 2 } }, shape)).toEqual(
        successResult({ obj: { a: 'a', b: 2 } }),
      )
    })

    test('fail', () => {
      expect(rc_parse({ obj: 1 }, shape)).toEqual(
        errorResult(
          "$.obj: Type 'number' is not assignable to 'null | undefined | object{ a: string, b: number }'",
        ),
      )
    })
  })

  describe('null_or', () => {
    type Type = {
      obj: null | { a: string }
    }

    const shape = rc_obj_builder<Type>()({
      obj: ['null_or', { a: rc_string }],
    })

    test('pass', () => {
      expect(rc_parse({ obj: { a: 'a' } }, shape)).toEqual(
        successResult({ obj: { a: 'a' } }),
      )

      expect(rc_parse({ obj: null }, shape)).toEqual(
        successResult({ obj: null }),
      )
    })

    test('fail', () => {
      expect(rc_parse({ obj: undefined }, shape)).toEqual(
        errorResult(
          "$.obj: Type 'undefined' is not assignable to 'null | object{ a: string }'",
        ),
      )
    })
  })
})

describe('detailed shape description in error message', () => {
  test('rc_object description is truncated in error message', () => {
    const schema = rc_object({
      a: rc_string,
      b: rc_string,
      c: rc_string,
      d: rc_string,
      e: rc_string,
      f: rc_string,
      g: rc_string,
      h: rc_string,
      i: rc_string,
      j: rc_string,
      k: rc_string,
      l: rc_string,
      m: rc_string,
      n: rc_string,
      o: rc_string,
      p: rc_string,
      q: rc_string,
      r: rc_string,
      s: rc_string,
      t: rc_string,
      u: rc_string,
      v: rc_string,
      w: rc_string,
      x: rc_string,
      y: rc_string,
      z: rc_string,
    })

    const result = rc_parse(1, schema)

    expect(result).toEqual(
      errorResult(
        "Type 'number' is not assignable to 'object{ a: string, b: string, c: string, d: string, e: string, f: string, g: string, h: string, i: string, ... }'",
      ),
    )
  })

  test('error in union includes each member type', () => {
    const schema = rc_union(rc_string, rc_obj_strict({ a: rc_string }))

    const result = rc_parse(1, schema)

    expect(result).toEqual(
      errorResult(
        "$|union 1|: Type 'number' is not assignable to 'string'",
        "$|union 2|: Type 'number' is not assignable to 'strict_obj'",
      ),
    )
  })
})

test('error in empty string key', () => {
  const schema = rc_object({
    '': rc_string,
    record: rc_record(rc_string),
  })

  const result = rc_parse({ '': 1, record: { '': 1 } }, schema)

  expect(result).toEqual(
    errorResult(
      "$['']: Type 'number' is not assignable to 'string'",
      "$.record['']: Type 'number' is not assignable to 'string'",
    ),
  )
})

describe('object fast paths and edge cases', () => {
  test('frozen pure and mixed objects return mutable shallow copies', () => {
    const pure = rc_object({ a: rc_string, b: rc_number })
    const frozenPure = Object.freeze({ a: 'ok', b: 1 })
    const pureRes = rc_parse(frozenPure, pure)
    expect(pureRes).toEqual(successResult({ a: 'ok', b: 1 }))
    if (pureRes.ok) {
      expect(pureRes.value).not.toBe(frozenPure)
      pureRes.value.a = 'mutated'
      expect(frozenPure.a).toBe('ok')
    }

    const mixed = rc_object({
      a: rc_string,
      b: rc_number,
      nested: rc_object({ x: rc_boolean }),
    })
    const frozenMixed = Object.freeze({
      a: 'ok',
      b: 1,
      nested: Object.freeze({ x: true }),
    })
    for (let i = 0; i < 1030; i++) {
      const r = rc_parse(frozenMixed, mixed)
      expect(r.ok).toBe(true)
      if (r.ok && i === 1029) {
        expect(r.value).not.toBe(frozenMixed)
        r.value.a = 'changed'
        expect(frozenMixed.a).toBe('ok')
      }
    }
  })

  test('non-plain prototypes and null-prototype objects work correctly', () => {
    const schema = rc_object({ a: rc_string, b: rc_number })
    const protoObj = Object.create({ a: 'inherited', b: 42 })
    expect(rc_parse(protoObj, schema)).toEqual(
      successResult({ a: 'inherited', b: 42 }),
    )

    const nullProto = Object.assign(Object.create(null), { a: 'hi', b: 7 })
    expect(rc_parse(nullProto, schema)).toEqual(
      successResult({ a: 'hi', b: 7 }),
    )
  })

  test('Object.prototype keys behave consistently across classic and adapted plans', () => {
    const schema = rc_object({
      a: rc_string,
      toString: rc_string.optional(),
      constructor: rc_string,
    })
    expect(rc_parse({ a: 'ok' }, schema)).toEqual(
      errorResult(
        "$.toString: Type 'function' is not assignable to 'undefined | string'",
        "$.constructor: Type 'function' is not assignable to 'string'",
      ),
    )
    expect(
      rc_parse(
        Object.assign(Object.create(null), { a: 'ok', constructor: 'c' }),
        schema,
      ),
    ).toEqual(successResult({ a: 'ok', toString: undefined, constructor: 'c' }))
  })

  test('adapted mixed plan handles divergence after slow field without double-calling', () => {
    let calls = 0
    const inner = rc_object({
      id: rc_string.where((s) => {
        calls++
        return s.length > 0
      }),
    })
    const schema = rc_object({
      a: rc_string,
      inner,
      b: rc_number,
      opt: rc_string.optional(),
    })

    // Warm up past mixed fast path threshold with `opt` omitted
    for (let i = 0; i < 1030; i++) {
      const res = rc_parse({ a: 'x', inner: { id: 'ok' }, b: 1 }, schema)
      expect(res.ok).toBe(true)
    }

    calls = 0
    // Diverge AFTER `inner` runs: `opt` is now present at the end
    const divergedRes = rc_parse(
      { a: 'x', inner: { id: 'ok' }, b: 1, opt: 'present' },
      schema,
    )
    expect(divergedRes).toEqual(
      successResult({ a: 'x', inner: { id: 'ok' }, b: 1, opt: 'present' }),
    )
    expect(calls).toBe(1)

    // Diverge with error after slow field on adapted mixed plan
    calls = 0
    const divergedErr = rc_parse(
      { a: 'x', inner: { id: 'ok' }, b: 'bad', opt: 'present' },
      schema,
    )
    expect(divergedErr).toEqual(
      errorResult("$.b: Type 'string' is not assignable to 'number'"),
    )
    expect(calls).toBe(1)
  })

  test('out-of-order pure and mixed objects preserve schema error order', () => {
    const pure = rc_object({ a: rc_string, b: rc_number, c: rc_boolean })
    // Adapt plan to reverse key order
    expect(rc_parse({ c: true, b: 1, a: 'ok' }, pure)).toEqual(
      successResult({ a: 'ok', b: 1, c: true }),
    )
    expect(rc_parse({ c: 'bad', b: 'bad', a: 123 }, pure)).toEqual(
      errorResult(
        "$.a: Type 'number' is not assignable to 'string'",
        "$.b: Type 'string' is not assignable to 'number'",
        "$.c: Type 'string' is not assignable to 'boolean'",
      ),
    )

    const mixed = rc_object({
      a: rc_string,
      b: rc_number,
      nested: rc_object({ x: rc_string }),
      c: rc_boolean,
      opt: rc_string.optional(),
    })
    // Warm up out-of-order with single non-pure field (`nested`) followed by ordered tail (`c`)
    for (let i = 0; i < 1030; i++) {
      expect(
        rc_parse({ b: 1, a: 'ok', nested: { x: 'hi' }, c: true }, mixed).ok,
      ).toBe(true)
    }
    expect(
      rc_parse({ b: 'bad', a: 1, nested: { x: 2 }, c: 'no' }, mixed),
    ).toEqual(
      errorResult(
        "$.a: Type 'number' is not assignable to 'string'",
        "$.b: Type 'string' is not assignable to 'number'",
        "$.nested.x: Type 'number' is not assignable to 'string'",
        "$.c: Type 'string' is not assignable to 'boolean'",
      ),
    )
    expect(
      rc_parse({ b: 1, a: 'ok', nested: { x: 2 }, c: 'no' }, mixed),
    ).toEqual(
      errorResult(
        "$.nested.x: Type 'number' is not assignable to 'string'",
        "$.c: Type 'string' is not assignable to 'boolean'",
      ),
    )
  })

  test('rc_literals with 6+ values uses Set fast check accurately', () => {
    const largeLit = rc_literals('a', 'b', 'c', 'd', 'e', 'f', 'g')
    const schema = rc_object({
      lit: largeLit,
      optLit: largeLit.optional(),
    })
    expect(rc_parse({ lit: 'g' }, schema)).toEqual(
      successResult({ lit: 'g', optLit: undefined }),
    )
    expect(rc_parse({ lit: 'z' }, schema)).toEqual(
      errorResult(
        "$.lit: Type 'string(z)' is not assignable to 'string(a) | string(b) | string(c) | string(d) | string(e) | string(f) | string(g)'",
      ),
    )
  })
})

describe('fast paths of objects with enough keys', () => {
  // objects with only primitive fields use the fast path from 4 keys
  function getPureSchema() {
    return rc_object({
      id: rc_number,
      name: rc_string,
      active: rc_boolean,
      color: rc_string.orNull(),
      label: rc_string.optional(),
      count: rc_number.optional(),
      status: rc_literals('on', 'off').withFallback('off'),
    })
  }

  // objects with nested schemas use the fast path from 8 keys, after 1024 parses
  function getMixedSchema(onNestedCheck?: () => void) {
    return rc_object({
      id: rc_number,
      name: rc_string,
      active: rc_boolean,
      color: rc_string.orNull(),
      nested: rc_object({
        x: rc_string.where((value) => {
          onNestedCheck?.()
          return value !== 'invalid'
        }),
      }),
      tags: rc_array(rc_string),
      label: rc_string.optional(),
      count: rc_number.optional(),
      status: rc_literals('on', 'off').withFallback('off'),
    })
  }

  const pureInput = {
    id: 1,
    name: 'a',
    active: true,
    color: null,
    label: 'l',
    count: 2,
    status: 'on',
  }

  const mixedInput = {
    id: 1,
    name: 'a',
    active: true,
    color: null,
    nested: { x: 'ok' },
    tags: ['t'],
    label: 'l',
    count: 2,
    status: 'on',
  }

  function omitKeys(obj: Record<string, unknown>, keys: string[]) {
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(obj)) {
      if (!keys.includes(key)) result[key] = obj[key]
    }
    return result
  }

  function getOwnKeys(value: unknown) {
    return typeof value === 'object' && value !== null ? Object.keys(value) : []
  }

  function getVariations(base: Record<string, unknown>): unknown[] {
    const withDeletedKey: Record<string, unknown> = { ...base, tmp: 1 }
    delete withDeletedKey.tmp

    class Instance {
      constructor() {
        Object.assign(this, base)
      }
    }

    return [
      base,
      Object.freeze({ ...base }),
      omitKeys(base, ['label']),
      omitKeys(base, ['count']),
      omitKeys(base, ['label', 'count']),
      omitKeys(base, ['label', 'count', 'status']),
      { ...base, label: undefined },
      { ...base, extra: 1 },
      { extra: 1, ...base },
      { ...base, 0: 'index key' },
      Object.fromEntries(Object.entries(base).reverse()),
      { label: 'first', ...omitKeys(base, ['label']) },
      withDeletedKey,
      new Instance(),
      Object.assign(Object.create(null), base),
      Object.create(base),
      // invalid inputs
      omitKeys(base, ['name']),
      { ...base, id: 'wrong' },
      { ...base, status: 'wrong' },
      { ...base, count: 'wrong', id: null },
      { ...base, name: undefined },
      { ...base, color: undefined },
      Object.fromEntries(
        Object.entries({ ...base, active: 1, id: 'wrong' }).reverse(),
      ),
      { ...base, nested: { x: 'ok', extra: 1 } },
      { ...base, nested: { x: 'invalid' } },
      { ...base, nested: { x: 'invalid' }, count: 'wrong', id: 'wrong' },
      { ...base, tags: ['t', 1], extra: 1 },
      { ...omitKeys(base, ['label']), nested: null, status: 'wrong' },
      [],
      null,
    ]
  }

  // The first parse of a schema always uses the regular parser, so a new
  // schema gives the result that the fast paths have to match.
  function expectSameResultAsNewSchema<T>(
    schema: RcType<T>,
    getNewSchema: () => RcType<T>,
    input: unknown,
  ) {
    const inputBefore = structuredClone(input)
    const inputKeysBefore = getOwnKeys(input)
    const result = rc_parse(input, schema)
    const expected = rc_parse(input, getNewSchema())

    expect(result).toStrictEqual(expected)
    expect(input).toEqual(inputBefore)
    expect(getOwnKeys(input)).toEqual(inputKeysBefore)

    if (result.ok && expected.ok && typeof result.value === 'object') {
      expect(result.value).not.toBe(input)
    }
  }

  test.each([
    ['all keys', pureInput],
    ['optional keys absent', omitKeys(pureInput, ['label', 'count'])],
    [
      'keys not in the schema order',
      Object.fromEntries(Object.entries(pureInput).reverse()),
    ],
  ])(
    'pure objects give the same results as the regular parser, first input with %s',
    (_, firstInput) => {
      const schema = getPureSchema()

      expect(rc_parse(firstInput, schema).ok).toBe(true)

      // repeated so the inputs the fast path can't handle disable it midway
      for (let round = 0; round < 3; round++) {
        for (const input of getVariations(pureInput)) {
          expectSameResultAsNewSchema(schema, getPureSchema, input)
        }
      }
    },
  )

  test.each([
    ['all keys', mixedInput],
    ['optional keys absent', omitKeys(mixedInput, ['label', 'count'])],
    [
      'pure keys not in the schema order',
      {
        ...Object.fromEntries(
          Object.entries(omitKeys(mixedInput, ['nested', 'tags'])).reverse(),
        ),
        nested: mixedInput.nested,
        tags: mixedInput.tags,
      },
    ],
  ])(
    'mixed objects give the same results as the regular parser, warmed up with %s',
    (_, firstInput) => {
      const schema = getMixedSchema()

      for (let i = 0; i < 1030; i++) {
        expect(rc_parse(firstInput, schema).ok).toBe(true)
      }

      for (let round = 0; round < 3; round++) {
        for (const input of getVariations(mixedInput)) {
          expectSameResultAsNewSchema(schema, () => getMixedSchema(), input)
        }
      }
    },
  )

  test('absent optional keys are returned as undefined', () => {
    const schema = getPureSchema()

    expect(rc_parse(pureInput, schema).ok).toBe(true)

    expect(
      rc_parse(omitKeys(pureInput, ['label', 'count']), schema).unwrap(),
    ).toStrictEqual({ ...pureInput, label: undefined, count: undefined })

    const mixedSchema = getMixedSchema()

    for (let i = 0; i < 1030; i++) {
      expect(rc_parse(mixedInput, mixedSchema).ok).toBe(true)
    }

    expect(
      rc_parse(omitKeys(mixedInput, ['label', 'count']), mixedSchema).unwrap(),
    ).toStrictEqual({ ...mixedInput, label: undefined, count: undefined })
  })

  test('inputs that keep the key order of the first input', () => {
    const reverseKeys = (obj: Record<string, unknown>) =>
      Object.fromEntries(Object.entries(obj).reverse())

    const schema = getPureSchema()

    for (const input of [
      reverseKeys(pureInput),
      reverseKeys(pureInput),
      reverseKeys(omitKeys(pureInput, ['label', 'count'])),
      reverseKeys({ ...pureInput, name: 1, active: 'wrong' }),
      reverseKeys(pureInput),
    ]) {
      expectSameResultAsNewSchema(schema, getPureSchema, input)
    }

    // a single nested schema allows the other keys to be in any order
    const getSingleNestedSchema = () =>
      rc_object({
        id: rc_number,
        name: rc_string,
        active: rc_boolean,
        color: rc_string.orNull(),
        label: rc_string.optional(),
        count: rc_number.optional(),
        status: rc_literals('on', 'off').withFallback('off'),
        nested: rc_object({ x: rc_string }),
      })
    const singleNestedInput = {
      ...reverseKeys(pureInput),
      nested: { x: 'ok', extra: 1 },
    }
    const singleNestedSchema = getSingleNestedSchema()

    for (let i = 0; i < 1030; i++) {
      expect(rc_parse(singleNestedInput, singleNestedSchema).ok).toBe(true)
    }

    for (const input of [
      singleNestedInput,
      { ...reverseKeys(omitKeys(pureInput, ['count'])), nested: { x: 'ok' } },
      { ...singleNestedInput, extra: 1 },
      { ...singleNestedInput, nested: { x: 1 } },
      { ...reverseKeys({ ...pureInput, id: 'wrong' }), nested: { x: 1 } },
      {
        ...reverseKeys({ ...pureInput, status: 'wrong' }),
        nested: { x: 'ok' },
      },
      singleNestedInput,
    ]) {
      expectSameResultAsNewSchema(
        singleNestedSchema,
        getSingleNestedSchema,
        input,
      )
    }
  })

  test('nested schemas are checked once per parse', () => {
    let calls = 0
    const schema = getMixedSchema(() => {
      calls++
    })

    for (let i = 0; i < 1030; i++) {
      expect(rc_parse(mixedInput, schema).ok).toBe(true)
    }

    for (const input of getVariations(mixedInput)) {
      calls = 0
      rc_parse(input, schema)
      expect(calls).toBeLessThanOrEqual(1)
    }
  })

  test('strict objects accept absent optional keys and reject extra ones', () => {
    const shape = {
      id: rc_number,
      name: rc_string,
      active: rc_boolean,
      color: rc_string.orNull(),
      label: rc_string.optional(),
    }
    const input = { id: 1, name: 'a', active: true, color: null, label: 'l' }

    for (const schema of [
      rc_obj_strict(shape),
      rc_enable_obj_strict(rc_object(shape)),
    ]) {
      expect(rc_parse(input, schema)).toEqual(successResult(input))

      expect(
        rc_parse(omitKeys(input, ['label']), schema).unwrap(),
      ).toStrictEqual({ ...input, label: undefined })

      expect(rc_parse({ ...input, extra: 1 }, schema)).toEqual(
        errorResult("Key 'extra' is not defined in the object shape"),
      )

      expect(rc_parse(input, schema)).toEqual(successResult(input))
    }
  })

  test('objects with 20 or more keys', () => {
    const keys = Array.from({ length: 24 }, (_, i) => `key${i}`)
    const schema = rc_object(
      Object.fromEntries(keys.map((key) => [key, rc_number.optional()])),
    )
    const input = Object.fromEntries(keys.map((key, i) => [key, i]))

    for (let i = 0; i < 3; i++) {
      expect(rc_parse(input, schema)).toEqual(successResult(input))

      // the result of a parse can be parsed again
      expect(rc_parse(rc_parse(input, schema).unwrap(), schema)).toEqual(
        successResult(input),
      )

      expect(rc_parse({ ...input, key23: 'wrong' }, schema)).toEqual(
        errorResult(
          "$.key23: Type 'string' is not assignable to 'undefined | number'",
        ),
      )
    }
  })
})
