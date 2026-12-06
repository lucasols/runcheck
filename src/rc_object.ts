import { acceptsNullish, isOneOf, literalParserKind } from './parser_checks'
import {
  ErrorWithPath,
  ParseResultCtx,
  PathLabel,
  RcBase,
  RcInferType,
  RcOptionalKeyType,
  RcType,
  defaultProps,
  FastCheck,
  getFastCheck,
  getWarningOrErrorWithPath,
  isObject,
  isRcType,
  normalizedTypeOf,
  parseFailure,
  passesFastCheck,
  rc_array,
  rc_loose_array,
  setPath,
  snakeCase,
} from './runcheck'

/**
 * Creates a type that uses a fallback key when the primary key is undefined.
 * Can be used to rename keys from input or provide alternative key names.
 * @param fallbackKey - The alternative key to use when the primary key is undefined
 * @param type - The type to validate the value against
 * @returns A runcheck type that supports fallback key lookup
 * @example
 * ```typescript
 * const userSchema = rc_object({
 *   name: rc_get_from_key_as_fallback('username', rc_string)
 * })
 * // Will look for 'name' first, then 'username' if 'name' is undefined
 * const result = userSchema.parse({ username: 'john' }) // valid
 * ```
 */
export function rc_get_from_key_as_fallback<T extends RcType<any>>(
  fallbackKey: string,
  type: T,
): RcType<RcInferType<T>> {
  return {
    ...type,
    _alternative_key_: fallbackKey,
  }
}

export type RcObject = {
  [key: string]: RcBase<any, any> | RcObject
}

export type TypeOfObjectType<T extends RcObject> = Flatten<
  AddQuestionMarks<{
    [K in keyof T]: T[K] extends RcType<infer U> ? RequiredKey<U>
    : T[K] extends RcOptionalKeyType<infer W> ? W
    : T[K] extends RcObject ? RequiredKey<TypeOfObjectType<T[K]>>
    : never
  }>
>

export type RcObjTypeReturn<T extends RcObject> = RcType<TypeOfObjectType<T>>

type RequiredKey<T> = { _required_key_: T }

type RequiredKeys<T extends object> = {
  [k in keyof T]: T[k] extends RequiredKey<any> ? k : never
}[keyof T]

type AddQuestionMarks<
  T extends object,
  R extends keyof T = RequiredKeys<T>,
> = Pick<Required<T>, R> & Partial<Omit<T, R>>

type Identity<T> = T

type Flatten<T> = Identity<{
  [k in keyof T]: T[k] extends RequiredKey<infer U> ? U : T[k]
}>

function unwrapToObjSchema(input: unknown): RcType<any> {
  if (isRcType(input)) {
    return input
  } else if (isObject(input)) {
    const objSchema: Record<string, RcType<any>> = {}

    for (const [key, value] of Object.entries(input)) {
      objSchema[key] = unwrapToObjSchema(value)
    }

    return rc_object(objSchema)
  } else if (Array.isArray(input)) {
    const [type, value] = input

    switch (type) {
      case 'optional':
        return unwrapToObjSchema(value).optional()
      case 'nullish_or':
        return unwrapToObjSchema(value).orNullish()
      case 'null_or':
        return unwrapToObjSchema(value).orNull()
      case 'array_of':
        return rc_array(unwrapToObjSchema(value))
      case 'loose_array_of':
        return rc_loose_array(unwrapToObjSchema(value))
      case 'optional_array_of':
        return rc_array(unwrapToObjSchema(value)).optional()
      case 'optional_loose_array_of':
        return rc_loose_array(unwrapToObjSchema(value)).optional()
      case 'null_or_array_of':
        return rc_array(unwrapToObjSchema(value)).orNull()
      case 'null_or_loose_array_of':
        return rc_loose_array(unwrapToObjSchema(value)).orNull()
      case 'nullish_or_array_of':
        return rc_array(unwrapToObjSchema(value)).orNullish()
      case 'nullish_or_loose_array_of':
        return rc_loose_array(unwrapToObjSchema(value)).orNullish()
      default:
        return type
    }
  }

  throw new Error(`invalid schema: ${input}`)
}

type ShapeEntry = FastCheck & {
  key_: string
  type_: RcType<unknown>
  /** key from `rc_get_from_key_as_fallback`, read if `key` is undefined */
  altKey_: string
  /** snake case key from `normalizeKeysFrom`, read if `key` is undefined */
  snakeCaseKey_: string
}

export type ObjOptions = {
  normalizeKeysFrom?: 'snake_case'
  /** excess keys are not removed if extends is true */
  extends?: boolean
}

function createShapeEntries(
  objShape: Record<string, RcType<any>>,
  normalizeKeysFrom: ObjOptions['normalizeKeysFrom'],
): ShapeEntry[] {
  const shapeEntries: ShapeEntry[] = []

  for (const [key, type] of Object.entries(objShape)) {
    const check = getFastCheck(type)
    shapeEntries.push({
      fastKind_: check.fastKind_,
      literals_: check.literals_,
      undefinedOk_: check.undefinedOk_,
      nullOk_: check.nullOk_,
      mayRecover_: check.mayRecover_,
      key_: key,
      type_: type,
      altKey_: type._alternative_key_ ?? '',
      snakeCaseKey_: normalizeKeysFrom === 'snake_case' ? snakeCase(key) : '',
    })
  }

  return shapeEntries
}

// Use the normal field parser once, including its literal lookup. The union
// already knows how to defer a canonical failure at a specified type and depth.
function parseUnionField(
  entry: ShapeEntry,
  input: unknown,
  ctx: ParseResultCtx,
  path: PathLabel,
) {
  const parentType = ctx.deferredErrorType_
  const parentDepth = ctx.deferredErrorPathLen_
  ctx.deferredErrorType_ = entry.type_
  ctx.deferredErrorPathLen_ = ctx.pathLen_
  const result = entry.type_._parse_(input, ctx)
  ctx.deferredErrorType_ = parentType
  ctx.deferredErrorPathLen_ = parentDepth
  if (!result.ok) {
    result.fieldMismatch_ = {
      path_: path,
      key_: entry.key_,
      type_: entry.type_,
      input_: input,
    }
  }
  return result
}

function parseNonObject<T>(
  type: RcType<T>,
  inputObj: unknown,
  ctx: ParseResultCtx,
  entries: ShapeEntry[],
) {
  if (acceptsNullish(type, inputObj)) {
    return { ok: true as const, data: inputObj, errors: undefined }
  }
  ctx.objErrKeyIndex_ = -1

  if (ctx.objErrShortCircuit_ && !type._detailed_obj_shape_) {
    return parseFailure(type, inputObj, ctx, false)
  }

  if (!type._detailed_obj_shape_) {
    let detailedObjShapeDescription = `${type._kind_}{ `
    let i = 0
    for (const entry of entries) {
      if (detailedObjShapeDescription.length > 100) {
        detailedObjShapeDescription += ', ...'
        break
      }

      if (i !== 0) {
        detailedObjShapeDescription += ', '
      }

      detailedObjShapeDescription += `${entry.key_}: ${entry.type_._kind_}`
      i++
    }

    detailedObjShapeDescription += ' }'
    type._detailed_obj_shape_ = detailedObjShapeDescription
  }

  return parseFailure(type, inputObj, ctx, {
    data: undefined,
    errors: [
      getWarningOrErrorWithPath(
        ctx,
        `Type '${normalizedTypeOf(inputObj, false)}' is not assignable to '${type._detailed_obj_shape_}'`,
      ),
    ],
  })
}

/**
 * Creates an object type validator with specified shape and options.
 * @param shape - The object shape defining the expected properties and their types
 * @param options - Configuration options for the object validator
 * @param options.normalizeKeysFrom - If 'snake_case', automatically converts camelCase keys to snake_case for lookup
 * @param options.extends - If true, allows excess properties in the input object
 * @returns A runcheck type that validates objects with the specified shape
 * @example
 * ```typescript
 * const userSchema = rc_object({
 *   name: rc_string,
 *   age: rc_number,
 *   email: rc_string.optional()
 * })
 * const result = userSchema.parse({ name: 'John', age: 30 }) // valid
 * ```
 */
export function rc_object<T extends RcObject>(
  shape: T,
  { normalizeKeysFrom, extends: extendsObj }: ObjOptions = {},
): RcObjTypeReturn<T> {
  const objShape: Record<string, RcType<any>> = {}

  for (const [key, value] of Object.entries(shape)) {
    objShape[key] = unwrapToObjSchema(value)
  }

  // Built on the first parse, so schemas that are never parsed don't pay for it
  let shapeEntries: ShapeEntry[] | undefined

  return {
    ...defaultProps,
    _obj_shape_: objShape,
    _kind_: extendsObj ? 'extends_object' : 'object',
    _detailed_obj_shape_: '',
    _is_object_: true,
    _is_extend_obj_: !!extendsObj,
    _parse_(inputObj, ctx, unionMemberPath) {
      const entries = (shapeEntries ??= createShapeEntries(
        objShape,
        normalizeKeysFrom,
      ))

      if (!isObject(inputObj)) {
        return parseNonObject(this, inputObj, ctx, entries)
      }

      const isStrict = this._is_strict_obj_ || ctx.strictObj_

      const excessKeys =
        isStrict ? new Set<string>(Object.keys(inputObj)) : undefined

      if (excessKeys && excessKeys.size > entries.length) {
        ctx.objErrKeyIndex_ = -1
        const errors: ErrorWithPath[] = []

        if (ctx.objErrShortCircuit_) {
          return parseFailure(this, inputObj, ctx, {
            data: undefined,
            errors: [
              getWarningOrErrorWithPath(
                ctx,
                `Expected strict object with ${entries.length} keys but got ${excessKeys.size}`,
              ),
            ],
          })
        }

        for (const { key_: key } of entries) {
          if (!excessKeys.has(key)) {
            errors.push(
              getWarningOrErrorWithPath(ctx, `Key '${key}' is missing`),
            )
          } else {
            excessKeys.delete(key)
          }
        }

        for (const key of excessKeys) {
          errors.push(
            getWarningOrErrorWithPath(
              ctx,
              `Key '${key}' is not defined in the object shape`,
            ),
          )
        }

        return parseFailure(this, inputObj, ctx, { data: undefined, errors })
      }

      const resultObj: Record<string, unknown> = {}
      let resultErrors: ErrorWithPath[] | undefined

      const parentLen = ctx.pathLen_

      for (let i = 0; i < entries.length; i++) {
        const shapeEntry = entries[i]
        if (!shapeEntry) continue
        const key = shapeEntry.key_

        let input = inputObj[key]
        let keyToDeleteFromExcessKeys = key

        if (input === undefined) {
          if (shapeEntry.altKey_) {
            input = inputObj[shapeEntry.altKey_]
            keyToDeleteFromExcessKeys = shapeEntry.altKey_
          }

          if (input === undefined && shapeEntry.snakeCaseKey_) {
            input = inputObj[shapeEntry.snakeCaseKey_]
            keyToDeleteFromExcessKeys = shapeEntry.snakeCaseKey_
          }
        }

        if (excessKeys) excessKeys.delete(keyToDeleteFromExcessKeys)

        // inlined `passesFastCheck` for the most common kinds, a call per
        // field is noticeable before the parser is optimized
        const fastKind = shapeEntry.fastKind_
        if (
          fastKind !== 0 &&
          (input === undefined ? shapeEntry.undefinedOk_
          : input === null ? shapeEntry.nullOk_
          : fastKind === 1 ? typeof input === 'string'
          : fastKind === 2 ? typeof input === 'number' && !Number.isNaN(input)
          : fastKind === 3 ? typeof input === 'boolean'
          : fastKind === literalParserKind ?
            isOneOf(shapeEntry.literals_, input)
          : passesFastCheck(shapeEntry, input))
        ) {
          resultObj[key] = input
          continue
        }

        setPath(ctx, parentLen, key)
        const parseResult =
          (
            unionMemberPath &&
            i === 0 &&
            fastKind !== 0 &&
            !shapeEntry.mayRecover_ &&
            !isStrict &&
            this._fallback_ === undefined &&
            !this._useAutFix_ &&
            typeof input !== 'object'
          ) ?
            parseUnionField(shapeEntry, input, ctx, unionMemberPath)
          : shapeEntry.type_._parse_(input, ctx)

        if (parseResult.ok) {
          resultObj[key] = parseResult.data
        }
        //
        else {
          if (parseResult.fieldMismatch_) {
            ctx.pathLen_ = parentLen
            ctx.objErrKeyIndex_ = 0
            return parseResult
          }
          resultErrors ??= []
          for (const subError of parseResult.errors) {
            resultErrors.push(subError)
          }

          if (ctx.objErrShortCircuit_) {
            ctx.objErrKeyIndex_ = i
            break
          }
        }
      }

      if (excessKeys) {
        if (excessKeys.size > 0) {
          for (const key of excessKeys) {
            ctx.pathLen_ = parentLen
            ;(resultErrors ??= []).push(
              getWarningOrErrorWithPath(
                ctx,
                `Key '${key}' is not defined in the object shape`,
              ),
            )
          }
        }
      }

      // Restore the object's own path before failing too, otherwise fallback
      // and autofix warnings are reported at the last visited key.
      ctx.pathLen_ = parentLen

      if (resultErrors) {
        return parseFailure(this, inputObj, ctx, {
          errors: resultErrors,
          data: undefined,
        })
      }

      if (this._is_extend_obj_) {
        return {
          ok: true,
          data: {
            ...(inputObj as any),
            ...(resultObj as any),
          },
          errors: undefined,
        }
      }

      return { ok: true, data: resultObj as any, errors: undefined }
    },
  }
}

type ExtendsOptions = Omit<ObjOptions, 'extends'>

/**
 * Creates an object type that extends the input with additional properties.
 * Unlike strict objects, this allows excess properties from the input to be preserved.
 * @param shapeOrSchema - Either an object shape or an existing object type
 * @param options - Configuration options (excluding 'extends' which is always true)
 * @returns A runcheck type that validates and extends objects
 * @example
 * ```typescript
 * const baseSchema = rc_obj_extends({
 *   name: rc_string
 * })
 * // Input: { name: 'John', extra: 'data' }
 * // Output: { name: 'John', extra: 'data' } (preserves extra properties)
 * ```
 */
export function rc_obj_extends<T extends RcObject>(
  shape: T,
  options?: ExtendsOptions,
): RcObjTypeReturn<T>
export function rc_obj_extends<T extends Record<string, any>>(
  schema: RcType<T>,
  options?: ExtendsOptions,
): RcType<T>
export function rc_obj_extends(
  shapeOrSchema: RcObject | RcType<Record<string, any>>,
  options?: ExtendsOptions,
): RcType<Record<string, any>> {
  // If it's an existing RcType with object shape, use it directly
  if (isRcType(shapeOrSchema)) {
    if (!shapeOrSchema._obj_shape_) {
      throw new Error('rc_obj_extends: schema must be an object type')
    }

    return {
      ...shapeOrSchema,
      _kind_: 'extends_object',
      _is_extend_obj_: true,
    }
  }

  // Otherwise, treat it as a shape and create a new object
  return {
    ...rc_object(shapeOrSchema as any, options),
    _kind_: 'extends_object',
    _is_extend_obj_: true,
  }
}

/**
 * Extracts the object shape from an object type for inspection or manipulation.
 * @param type - The object type to extract the shape from
 * @returns The object shape containing the property types
 * @throws Error if the type is not an object type
 * @example
 * ```typescript
 * const userSchema = rc_object({ name: rc_string, age: rc_number })
 * const shape = rc_get_obj_shape(userSchema)
 * // shape = { name: RcType<string>, age: RcType<number> }
 * ```
 */
export function rc_get_obj_shape<T extends Record<string, any>>(
  type: RcType<T>,
): {
  [K in keyof T]: RcType<T[K]>
} {
  if (!type._obj_shape_) {
    throw new Error('type does not have an object shape')
  }

  return type._obj_shape_ as T
}

/**
 * Creates a strict object type that rejects input with excess properties.
 * @param shape - The object shape defining the expected properties and their types
 * @param options - Configuration options for the object validator
 * @returns A runcheck type that validates objects strictly (no excess properties allowed)
 * @example
 * ```typescript
 * const strictUser = rc_obj_strict({
 *   name: rc_string,
 *   age: rc_number
 * })
 * const result = strictUser.parse({ name: 'John', age: 30 }) // valid
 * const result2 = strictUser.parse({ name: 'John', age: 30, extra: 'data' }) // invalid
 * ```
 */
export function rc_obj_strict<T extends RcObject>(
  shape: T,
  options?: ObjOptions,
): RcObjTypeReturn<T> {
  return {
    ...rc_object(shape, options),
    _kind_: 'strict_obj',
    _is_strict_obj_: true,
  }
}

/**
 * Enables strict object validation for a type, rejecting excess properties.
 * @param type - The type to make strict
 * @param options - Configuration options
 * @param options.nonRecursive - If true, only affects the immediate object type, not nested objects
 * @returns The type with strict object validation enabled
 * @example
 * ```typescript
 * const userSchema = rc_object({ name: rc_string, age: rc_number })
 * const strictUser = rc_enable_obj_strict(userSchema)
 * // Now rejects objects with excess properties
 * ```
 */
export function rc_enable_obj_strict<T extends RcType<any>>(
  type: T,
  {
    nonRecursive,
  }: {
    nonRecursive?: boolean
  } = {},
): T {
  if (nonRecursive) {
    if (!type._obj_shape_) {
      throw new Error(
        'rc_enable_obj_strict: nonRecursive option can only be used on object types',
      )
    }

    return {
      ...type,
      _kind_: 'strict_obj',
      _is_strict_obj_: true,
    }
  }

  return {
    ...type,
    _parse_(input, ctx) {
      const parentStrictObj = ctx.strictObj_
      ctx.strictObj_ = true
      const result = type._parse_(input, ctx)
      ctx.strictObj_ = parentStrictObj
      return result
    },
  }
}

type AnyObj = Record<string, unknown>

type Extends<T extends AnyObj, W extends AnyObj> = Omit<T, keyof W> & W

/**
 * Merges multiple object types into a single object type.
 * Later objects override properties from earlier objects.
 * @param objs - The object types to merge (2-4 objects supported)
 * @returns A runcheck type representing the merged object
 * @example
 * ```typescript
 * const base = rc_object({ name: rc_string, age: rc_number })
 * const extended = rc_object({ email: rc_string, age: rc_string }) // age overrides
 * const merged = rc_obj_merge(base, extended)
 * // Result: { name: string, age: string, email: string }
 * ```
 */
export function rc_obj_merge<A extends AnyObj, B extends AnyObj>(
  ...objs: [RcType<A>, RcType<B>]
): RcType<Extends<A, B>>
export function rc_obj_merge<
  A extends AnyObj,
  B extends AnyObj,
  C extends AnyObj,
>(...objs: [RcType<A>, RcType<B>, RcType<C>]): RcType<Extends<Extends<A, B>, C>>
export function rc_obj_merge<
  A extends AnyObj,
  B extends AnyObj,
  C extends AnyObj,
  D extends AnyObj,
>(
  ...objs: [RcType<A>, RcType<B>, RcType<C>, RcType<D>]
): RcType<Extends<Extends<Extends<A, B>, C>, D>>
export function rc_obj_merge(
  ...objs: RcType<Record<string, unknown>>[]
): RcType<any> {
  const finalShape = {} as any

  for (const objShape of objs) {
    Object.assign(finalShape, objShape._obj_shape_)
  }

  return rc_object(finalShape)
}

/**
 * Creates a new object type with only the specified properties from the original.
 * @param obj - The object type to pick properties from
 * @param keys - The keys to pick from the object
 * @returns A runcheck type containing only the picked properties
 * @throws Error if the input is not an object type
 * @example
 * ```typescript
 * const userSchema = rc_object({ name: rc_string, age: rc_number, email: rc_string })
 * const nameAndAge = rc_obj_pick(userSchema, ['name', 'age'])
 * // Result: { name: string, age: number }
 * ```
 */
export function rc_obj_pick<O extends AnyObj, K extends keyof O>(
  obj: RcType<O>,
  keys: K[],
): RcType<Pick<O, K>> {
  const shape = {} as any

  if (!obj._obj_shape_) {
    throw new Error('rc_obj_pick: obj must be an object type')
  }

  for (const key of keys) {
    const keyShape = obj._obj_shape_[key as string]
    if (keyShape) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      shape[key] = keyShape
    }
  }

  return rc_object(shape) as any
}

/**
 * Creates a new object type without the specified properties from the original.
 * @param obj - The object type to omit properties from
 * @param keys - The keys to omit from the object
 * @returns A runcheck type without the omitted properties
 * @throws Error if the input is not an object type
 * @example
 * ```typescript
 * const userSchema = rc_object({ name: rc_string, age: rc_number, email: rc_string })
 * const withoutEmail = rc_obj_omit(userSchema, ['email'])
 * // Result: { name: string, age: number }
 * ```
 */
export function rc_obj_omit<O extends AnyObj, K extends keyof O>(
  obj: RcType<O>,
  keys: K[],
): RcType<Omit<O, K>> {
  const shape = {} as any

  if (!obj._obj_shape_) {
    throw new Error('rc_obj_omit: obj must be an object type')
  }

  for (const key of Object.keys(obj._obj_shape_)) {
    if (!(keys as any[]).includes(key)) {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
      shape[key] = obj._obj_shape_[key]
    }
  }

  return rc_object(shape) as any
}

type ExpectedSchema<T> = (t: T) => T

type RcTypeWithSchemaEqualTo<T> = { __rc_type: ExpectedSchema<T> }

type StrictObjTypeToRcType<T> = {
  [K in keyof T]-?: StrictTypeToRcType<T[K]>
}

type IsUnion<T, U extends T = T> =
  T extends unknown ?
    [U] extends [T] ?
      false
    : true
  : false

type StrictTypeToRcType<T> =
  [T] extends [(infer U)[]] ?
    | ['array_of' | 'loose_array_of', StrictTypeToRcType<U>]
    | RcTypeWithSchemaEqualTo<T>
  : [T] extends [(infer U)[] | undefined] ?
    | ['optional_array_of' | 'optional_loose_array_of', StrictTypeToRcType<U>]
    | RcTypeWithSchemaEqualTo<T>
  : [T] extends [(infer U)[] | null] ?
    | ['null_or_array_of' | 'null_or_loose_array_of', StrictTypeToRcType<U>]
    | RcTypeWithSchemaEqualTo<T>
  : [T] extends [(infer U)[] | undefined | null] ?
    | [
        'nullish_or_array_of' | 'nullish_or_loose_array_of',
        StrictTypeToRcType<U>,
      ]
    | RcTypeWithSchemaEqualTo<T>
  : [T] extends [Record<string, any>] ?
    IsUnion<T> extends true ?
      RcTypeWithSchemaEqualTo<T>
    : StrictObjTypeToRcType<T> | RcTypeWithSchemaEqualTo<T>
  : [T] extends [Record<string, any> | null] ?
    ['null_or', StrictObjTypeToRcType<T>] | RcTypeWithSchemaEqualTo<T>
  : [T] extends [Record<string, any> | undefined] ?
    ['optional', StrictObjTypeToRcType<T>] | RcTypeWithSchemaEqualTo<T>
  : [T] extends [Record<string, any> | null | undefined] ?
    ['nullish_or', StrictObjTypeToRcType<T>] | RcTypeWithSchemaEqualTo<T>
  : RcTypeWithSchemaEqualTo<T>

export type StrictTypeToRcTypeBase<T extends Record<string, any>> = {
  [K in keyof T]-?: StrictTypeToRcType<T[K]>
}

/**
 * Creates a type-safe object builder that enforces the structure matches a TypeScript type.
 * Useful for creating schemas that must conform to existing TypeScript interfaces.
 * @returns A builder function that takes a schema matching the specified TypeScript type
 * @example
 * ```typescript
 * interface User {
 *   name: string
 *   age: number
 *   email?: string
 * }
 *
 * const userBuilder = rc_obj_builder<User>()
 * const userSchema = userBuilder({
 *   name: rc_string,
 *   age: rc_number,
 *   email: ['optional', rc_string]
 * })
 * ```
 */
export function rc_obj_builder<T extends Record<string, any>>() {
  return <S extends StrictTypeToRcTypeBase<T>>(
    schema: {
      [K in keyof S]: K extends keyof T ? S[K] : never
    },
    options?: ObjOptions,
  ): RcType<T> => {
    return rc_object(schema as any, options) as any
  }
}
