import {
  RcObject,
  StrictTypeToRcTypeBase,
  TypeOfObjectType,
  rc_object,
} from './rc_object'
import {
  PARSE_FAIL,
  PathLabel,
  Prettify,
  RcBase,
  RcType,
  createSchema,
  getWarningOrErrorWithPath,
  isNullishAllowed,
  isObject,
  isRcType,
  normalizedTypeOf,
  parseFailure,
  pathLabel,
  setPath,
} from './runcheck'

/**
 * Creates a discriminated union type validator.
 * Uses a discriminator key to determine which schema to validate against.
 * @param discriminatorKey - The property name used to discriminate between union members
 * @param types - An object mapping discriminator values to their corresponding schemas
 * @returns A runcheck type that validates discriminated union objects
 * @example
 * ```typescript
 * const shapeSchema = rc_discriminated_union('type', {
 *   circle: { radius: rc_number },
 *   rectangle: { width: rc_number, height: rc_number }
 * })
 *
 * const result1 = shapeSchema.parse({ type: 'circle', radius: 5 }) // valid
 * const result2 = shapeSchema.parse({ type: 'rectangle', width: 10, height: 20 }) // valid
 * const result3 = shapeSchema.parse({ type: 'triangle', sides: 3 }) // invalid - unknown discriminator
 * ```
 */
export function rc_discriminated_union<
  K extends string,
  T extends Record<string, RcObject | RcBase<any, any>>,
>(
  discriminatorKey: K,
  types: T,
): RcType<
  Prettify<
    {
      [P in keyof T]: {
        [Q in K]: P
      } & (T[P] extends RcType<infer U> ? U
      : T[P] extends RcObject ? TypeOfObjectType<T[P]>
      : never)
    }[keyof T]
  >
> {
  const preComputedTypesShape: Record<string, RcType<any>> = Object.create(null)
  const discriminatorPaths: Record<string, PathLabel> = Object.create(null)
  let discriminatorKeyPath: PathLabel | undefined

  for (const key in types) {
    const type = types[key]
    preComputedTypesShape[key] = isRcType(type) ? type : rc_object(type as any)
  }

  const schema = createSchema(function (this: RcType<any>, input, ctx) {
    if (!isObject(input)) {
      if (isNullishAllowed(this, input)) return input
      ctx.objErrKeyIndex_ = -1
      return parseFailure(this, input, ctx, undefined)
    }

    const discriminator = input[discriminatorKey]
    const parentLen = ctx.pathLen_
    const type = preComputedTypesShape[discriminator]

    if (!type) {
      const invalidValueType = normalizedTypeOf(discriminator, true)

      setPath(
        ctx,
        parentLen,
        (discriminatorKeyPath ??= pathLabel(`.${discriminatorKey}`)),
      )
      const error = getWarningOrErrorWithPath(
        ctx,
        `Type '${invalidValueType}' is not a valid discriminator`,
      )
      ctx.pathLen_ = parentLen

      return parseFailure(this, input, ctx, [error])
    }

    let discPath = discriminatorPaths[discriminator]
    if (!discPath) {
      discPath = pathLabel(`|${discriminatorKey}: ${discriminator}|`)
      discriminatorPaths[discriminator] = discPath
    }

    ctx.pathSegs_[parentLen] = discPath
    ctx.pathLen_ = parentLen + 1

    const parsed = type._parse_(input, ctx)

    ctx.pathLen_ = parentLen

    if (parsed === PARSE_FAIL) {
      return parseFailure(this, input, ctx, ctx.errors_)
    }

    // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access
    parsed[discriminatorKey] = discriminator

    return parsed
  }, 'discriminated_union')

  schema._is_object_ = true
  schema._shape_ = {
    kind: 'discriminated_union',
    key: discriminatorKey,
    types: preComputedTypesShape,
  }

  return schema as unknown as RcType<any>
}

type OmitDiscriminator<K, D extends Record<string, unknown>> =
  D extends any ? Omit<D, K & string> : never

/**
 * Creates a type-safe discriminated union builder that enforces the structure matches a TypeScript type.
 * @param discriminatorKey - The property name used to discriminate between union members
 * @returns A builder function that takes a schema mapping matching the specified TypeScript discriminated union
 * @example
 * ```typescript
 * type Shape =
 *   | { type: 'circle', radius: number }
 *   | { type: 'rectangle', width: number, height: number }
 *
 * const shapeBuilder = rc_discriminated_union_builder<Shape, 'type'>('type')
 * const shapeSchema = shapeBuilder({
 *   circle: { radius: rc_number },
 *   rectangle: { width: rc_number, height: rc_number }
 * })
 * ```
 */
export function rc_discriminated_union_builder<
  D extends Record<string, unknown>,
  K extends keyof D,
>(discriminatorKey: K) {
  return (schema: {
    [P in D[K] & string]: StrictTypeToRcTypeBase<
      OmitDiscriminator<K, D & { [Q in K]: P }>
    >
  }): RcType<D> => {
    return rc_discriminated_union(
      discriminatorKey as any,
      schema as any,
    ) as unknown as RcType<D>
  }
}
