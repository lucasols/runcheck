export {
  rc_discriminated_union,
  rc_discriminated_union_builder,
} from './rc_discriminated_union'
export { rc_intersection } from './rc_intersection'
export { rc_get_shape } from './rc_get_shape'
export type {
  RcShape,
  RcPrimitiveShape,
  RcLiteralShape,
  RcCoerceShape,
  RcOptionalShape,
  RcNullableShape,
  RcNullishShape,
  RcObjectShape,
  RcRecordShape,
  RcArrayShape,
  RcTupleShape,
  RcUnionShape,
  RcIntersectionShape,
  RcDiscriminatedUnionShape,
  RcRecursiveShape,
} from './rc_get_shape'
export {
  rc_enable_obj_strict,
  rc_get_from_key_as_fallback,
  rc_get_obj_shape,
  rc_obj_builder,
  rc_obj_extends,
  rc_obj_merge,
  rc_obj_omit,
  rc_obj_pick,
  rc_obj_strict,
  rc_object,
} from './rc_object'
import { StandardSchemaV1 } from '@standard-schema/spec'

export type RcOkResult<T> = {
  /** @deprecated use errors instead */
  error: false
  errors: false
  ok: true
  /** @deprecated use value instead */
  data: T
  value: T
  warnings: string[] | false
  unwrap: () => T
  unwrapOr: (defaultValue: T) => T
  unwrapOrNull: () => T | null
}

export type RcErrorResult<T> = {
  ok: false
  /** @deprecated use errors instead */
  error: true
  errors: string[]
  unwrap: () => T
  unwrapOr: (defaultValue: T) => T
  unwrapOrNull: () => T | null
}

export type RcParseResult<T> = RcOkResult<T> | RcErrorResult<T>

export type RcInferType<T extends RcType<any>> =
  T extends RcType<infer U> ? U : never

type ParseResultCtx = {
  warnings_: string[]
  /**
   * Path segments of the value being parsed. Only the first `pathLen_`
   * segments are part of the path. Segments are joined lazily by `getPath` so
   * valid inputs never pay for path strings.
   */
  pathSegs_: (PathSegment | undefined)[]
  pathLen_: number
  objErrShortCircuit_: boolean
  objErrKeyIndex_: number
  strictObj_: boolean
  noWarnings_: boolean
  noLooseArray_: boolean | 'nonRecursive'
  unionErrorLimit_: number
  deferredErrorType_: RcType<any> | undefined
  deferredErrorPathLen_: number
}

/**
 * A path segment that is used as is, e.g. `|union 1|`
 * @internal
 */
export type PathLabel = { label_: string }

/** Object keys are strings, array indexes are numbers */
type PathSegment = string | number | PathLabel

/** @internal */
export function pathLabel(label: string): PathLabel {
  return { label_: label }
}

const outputPathLabel = pathLabel('|output|')

// Reusing the ctx (and its path segments array) avoids allocating them on every
// parse. Nested parses (e.g. inside predicates) find the pool empty and create
// their own ctx, a parse that throws simply doesn't return its ctx to the pool.
let ctxPool: ParseResultCtx | undefined

function createCtx(noWarnings: boolean, unionErrorLimit: number) {
  const pooled = ctxPool
  if (pooled) {
    ctxPool = undefined
    pooled.pathLen_ = 0
    pooled.objErrShortCircuit_ = false
    pooled.objErrKeyIndex_ = 0
    pooled.noWarnings_ = noWarnings
    pooled.strictObj_ = false
    pooled.noLooseArray_ = false
    pooled.unionErrorLimit_ = unionErrorLimit
    pooled.deferredErrorType_ = undefined
    pooled.deferredErrorPathLen_ = 0
    return pooled
  }

  const ctx: ParseResultCtx = {
    warnings_: [],
    pathSegs_: [],
    pathLen_: 0,
    objErrShortCircuit_: false,
    objErrKeyIndex_: 0,
    noWarnings_: noWarnings,
    strictObj_: false,
    noLooseArray_: false,
    unionErrorLimit_: unionErrorLimit,
    deferredErrorType_: undefined,
    deferredErrorPathLen_: 0,
  }

  return ctx
}

function releaseCtx(ctx: ParseResultCtx) {
  if (ctx.warnings_.length > 0) ctx.warnings_ = []
  ctxPool = ctx
}

/** @internal */
export function setPath(
  ctx: ParseResultCtx,
  parentLen: number,
  segment: PathSegment | undefined,
) {
  ctx.pathSegs_[parentLen] = segment
  ctx.pathLen_ = parentLen + 1
}

function getPath(ctx: ParseResultCtx): string {
  let path = ''

  for (let i = 0; i < ctx.pathLen_; i++) {
    const segment = ctx.pathSegs_[i]

    path +=
      typeof segment === 'string' ?
        segment === '' || segment.includes(' ') ?
          `['${segment}']`
        : `.${segment}`
      : typeof segment === 'number' ? `[${segment}]`
      : (segment?.label_ ?? '')
  }

  return path
}

// A union materializes these errors only if every member fails. Match both the
// schema and path so nested failures still reach predicates and fixes normally.
const deferredTypeErrors: ErrorWithPath[] = []

type InternalParseResult<T> =
  | { ok: true; data: T; errors: undefined }
  | { ok: false; errors: ErrorWithPath[]; data: undefined }

type WithFallback<T> = (
  fallback: T | ((invalidInput: unknown) => T),
) => RcType<T>

export type AutoFixResult<T> =
  | false
  | { errors: string[]; safeFix?: undefined; fixed?: undefined }
  | {
      fixed: T
      errors?: undefined
      /** do not report autofix as warning */
      safeFix?: boolean
    }

type WithAutofix<T> = (
  customAutofix: (input: unknown) => AutoFixResult<T>,
) => RcType<T>

type RemoveArrayNever<T> = T extends never[] ? never : T

export type RcOptionalKeyType<T> = RcBase<T, true>

export type RcType<T> = RcBase<T, false>

type Schema<T> = (t: T) => T

/**
 * Compact schema shape metadata stored on types at creation time. Resolved
 * lazily to a full `RcShape` tree by `rc_get_shape`.
 * @internal
 */
export type InternalShapeMarker =
  | 'string'
  | 'number'
  | 'boolean'
  | 'date'
  | 'null'
  | 'undefined'
  | 'any'
  | 'unknown'
  | { kind: 'literal'; values: (string | number | boolean)[] }
  | { kind: 'coerce'; target: 'string' | 'number' | 'boolean' | 'date' }
  | { kind: 'union'; types: readonly RcBase<any, any>[] }
  | { kind: 'intersection'; types: readonly RcBase<any, any>[] }
  | { kind: 'tuple'; types: readonly RcBase<any, any>[] }
  | { kind: 'record'; valueType: RcBase<any, any> }
  | {
      kind: 'discriminated_union'
      key: string
      types: Record<string, RcBase<any, any>>
    }
  | { kind: 'recursive'; getType: () => RcBase<any, any> }

export type RcBase<T, RequiredKey extends boolean> = {
  __rc_type: Schema<T>
  readonly withFallback: WithFallback<T>
  readonly where: (
    predicate: (input: T) => boolean | { error: string },
  ) => RcType<T>
  /** RcType | undefined */
  readonly optional: () => RcType<T | undefined>
  /** { key?: RcType | undefined } */
  readonly optionalKey: () => RcOptionalKeyType<T | undefined>
  /** RcType | null */
  readonly orNull: () => RcType<T | null>
  /** RcType | null | undefined */
  readonly orNullish: () => RcType<T | null | undefined>
  readonly withAutofix: WithAutofix<T>
  readonly default: <D extends NotUndefined<T>>(
    defaultValue: D | (() => D),
  ) => RcType<NotUndefined<T> | RemoveArrayNever<D>>
  readonly nullishDefault: <D extends NotNullish<T>>(
    defaultValue: D | (() => D),
  ) => RcType<NotNullish<T> | RemoveArrayNever<D>>

  readonly or: <O>(schema: RcType<O>) => RcType<T | O>
  readonly parse: (input: unknown, options?: ParseOptions) => RcParseResult<T>
  readonly parseJson: (
    jsonString: string,
    options?: ParseOptions,
  ) => RcParseResult<T>

  // This should not be stripped out because it is used in type inference
  readonly _optional_key_?: RequiredKey
  /** @internal */
  readonly _parse_: (
    input: unknown,
    ctx: ParseResultCtx,
  ) => InternalParseResult<T>
  /** @internal */
  readonly _kind_: string
  /** @internal */
  readonly _fallback_: T | ((invalidInput: unknown) => T) | undefined
  /** @internal */
  readonly _optional_: boolean
  /** @internal */
  readonly _orNullish_: boolean
  /** @internal */
  readonly _orNull_: boolean
  /** @internal */
  readonly _useAutFix_: boolean
  /** @internal */
  readonly _is_extend_obj_: boolean
  /** @internal */
  readonly _is_strict_obj_: boolean
  /** @internal */
  readonly _is_object_: boolean
  /** @internal */
  readonly _array_item_type_: RcType<any> | undefined
  /** @internal */
  readonly _show_value_in_error_: boolean
  /** @internal */
  readonly _alternative_key_: string | undefined
  /** @internal */
  _detailed_obj_shape_: string | undefined
  /** @internal */
  readonly _obj_shape_: Record<string, RcType<any>> | undefined
  /** @internal */
  readonly _autoFix_: ((input: unknown) => AutoFixResult<T>) | undefined
  /** @internal */
  readonly _literal_values_: T[] | undefined
  /** @internal */
  readonly _shape_: InternalShapeMarker | undefined
}

const getUndefined = () => undefined

function withFallback(this: RcType<any>, fallback: any): RcType<any> {
  return {
    ...this,
    _fallback_: fallback === undefined ? getUndefined : fallback,
  }
}

function defaultMethod<T>(
  this: RcType<T>,
  defaultValue: NotUndefined<T> | (() => NotUndefined<T>),
): RcType<NotUndefined<T>> {
  return rc_default(this, defaultValue)
}

function nullishDefaultMethod<T>(
  this: RcType<T>,
  defaultValue: NotNullish<T> | (() => NotNullish<T>),
): RcType<NotNullish<T>> {
  return rc_nullish_default(this, defaultValue)
}

function orMethod<T, O>(this: RcType<T>, schema: RcType<O>): RcType<T | O> {
  return rc_union(this, schema)
}

function parseMethod<T>(
  this: RcType<T>,
  input: unknown,
  options: ParseOptions,
): RcParseResult<T> {
  return rc_parse(input, this, options)
}

function parseJsonMethod<T>(
  this: RcType<T>,
  jsonString: string,
  options: ParseOptions,
): RcParseResult<T> {
  return rc_parse_json(jsonString, this, options)
}

/** @internal */
export type ErrorWithPath = string & { __withPath: true }
type ErrorWithoutPath = string & { __withPath?: never }

export function getWarningOrErrorWithPath(
  ctx: ParseResultCtx,
  message: ErrorWithoutPath,
): ErrorWithPath {
  const path = getPath(ctx)
  return `${path ? `$${path}: ` : ''}${message}` as ErrorWithPath
}

function addWarning(ctx: ParseResultCtx, warning: string) {
  ctx.warnings_.push(
    warning.startsWith('$') ? warning : getWarningOrErrorWithPath(ctx, warning),
  )
}

function addWarnings(ctx: ParseResultCtx, warnings: string[]) {
  for (const warning of warnings) {
    addWarning(ctx, warning)
  }
}

type IsValid<T> =
  | boolean
  | { data: T; errors: false }
  | { data: undefined; errors: ErrorWithPath[] }

function parseIf<T>(
  type: RcType<T>,
  input: unknown,
  ctx: ParseResultCtx,
  isValid: boolean,
): InternalParseResult<T> {
  if (isValid) return { ok: true, data: input as T, errors: undefined }
  if (type._optional_ && input === undefined) {
    return { ok: true, data: input as T, errors: undefined }
  }

  if (type._orNullish_ && (input === null || input === undefined)) {
    return { ok: true, data: input as T, errors: undefined }
  }

  if (type._orNull_ && input === null) {
    return { ok: true, data: input as T, errors: undefined }
  }

  return parseFailure(type, input, ctx, isValid)
}

// Keep fallback, autofix and diagnostic work out of the common success path.
/** @internal */
export function parseFailure<T>(
  type: RcType<T>,
  input: unknown,
  ctx: ParseResultCtx,
  isValid: false | { data: undefined; errors: ErrorWithPath[] },
): InternalParseResult<T> {
  if (!ctx.noWarnings_) {
    const fb = type._fallback_

    if (fb !== undefined) {
      addWarning(
        ctx,
        `Fallback used, errors -> ${getResultErrors(
          isValid,
          ctx,
          type,
          input,
        )}`,
      )

      return { ok: true, data: isFn(fb) ? fb(input) : fb, errors: undefined }
    }

    if (type._useAutFix_ && type._autoFix_) {
      const autofixed = type._autoFix_(input)

      if (autofixed) {
        if (!autofixed.safeFix) {
          addWarning(
            ctx,
            `Autofixed from error -> ${getResultErrors(
              isValid,
              ctx,
              type,
              input,
            )}`,
          )
        }

        if (autofixed.errors) {
          const errors: ErrorWithPath[] = []
          for (const error of autofixed.errors) {
            errors.push(getWarningOrErrorWithPath(ctx, error))
          }

          return {
            ok: false,
            data: undefined,
            errors,
          }
        }

        return { ok: true, data: autofixed.fixed, errors: undefined }
      }
    }
  }

  return {
    ok: false,
    data: undefined,
    errors:
      isValid ? isValid.errors
      : (
        ctx.deferredErrorType_ === type &&
        ctx.deferredErrorPathLen_ === ctx.pathLen_
      ) ?
        deferredTypeErrors
      : [getWarningOrErrorWithPath(ctx, getErrorMsg(type, input))],
  }
}

export function parse<T>(
  type: RcType<T>,
  input: unknown,
  ctx: ParseResultCtx,
  checkIfIsValid: () => IsValid<T>,
): InternalParseResult<T> {
  if (type._optional_ && input === undefined) {
    return { ok: true, data: input as T, errors: undefined }
  }

  if (type._orNullish_ && (input === null || input === undefined)) {
    return { ok: true, data: input as T, errors: undefined }
  }

  if (type._orNull_ && input === null) {
    return { ok: true, data: input as T, errors: undefined }
  }

  const isValid = checkIfIsValid()
  if (isValid && (isValid === true || !isValid.errors)) {
    return {
      ok: true,
      data: isValid === true ? (input as T) : isValid.data,
      errors: undefined,
    }
  }
  return parseFailure(type, input, ctx, isValid)
}

function getResultErrors(
  isValid: false | { errors: string[] },
  ctx: ParseResultCtx,
  type: RcType<any>,
  input: unknown,
) {
  if (!isValid) return getErrorMsg(type, input)

  const path = getPath(ctx)
  return isValid.errors.map((err) => err.replace(path, '')).join('; ')
}

function withAutofix(
  this: RcType<any>,
  customAutofix: (input: unknown) => any,
): RcType<any> {
  return {
    ...this,
    _useAutFix_: true,
    _autoFix_: customAutofix,
  }
}

function where(
  this: RcType<any>,
  predicate: (input: any) => boolean | { error: string },
): RcType<any> {
  // Keep the original parser while reading later modifiers from the derived schema.
  // eslint-disable-next-line @typescript-eslint/no-this-alias
  const schema = this

  return {
    ...schema,
    _parse_(input, ctx) {
      if (
        (this._optional_ && input === undefined) ||
        (this._orNullish_ && (input === null || input === undefined)) ||
        (this._orNull_ && input === null)
      ) {
        return { ok: true, data: input, errors: undefined }
      }

      const result = schema._parse_(input, ctx)
      if (!result.ok) {
        return parseFailure(this, input, ctx, {
          errors: result.errors,
          data: undefined,
        })
      }

      const predicateResult = predicate(result.data)
      if (predicateResult === true) return result

      return parseFailure(this, input, ctx, {
        errors: [
          getWarningOrErrorWithPath(
            ctx,
            `Predicate failed${
              predicateResult === false ?
                ` for type '${this._kind_}'`
              : `: ${predicateResult.error}`
            }`,
          ),
        ],
        data: undefined,
      })
    },
  }
}

function optional(this: RcType<any>): RcType<any> {
  return {
    ...this,
    _optional_: true,
    _kind_: `undefined | ${this._kind_}`,
  }
}

function getErrorMsg(type: RcType<any>, input: unknown): string {
  return `Type '${normalizedTypeOf(
    input,
    !!type._show_value_in_error_,
  )}' is not assignable to '${type._kind_}'`
}

function orNull(this: RcType<any>): RcType<any> {
  return {
    ...this,
    _orNull_: true,
    _kind_: `null | ${this._kind_}`,
  }
}

function orNullish(this: RcType<any>): RcType<any> {
  return {
    ...this,
    _orNullish_: true,
    _kind_: `null | undefined | ${this._kind_}`,
  }
}

export const defaultProps: Omit<RcType<any>, '_parse_' | '_kind_'> = {
  __rc_type: undefined as any,
  withFallback,
  where,
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment -- perf improvement to avoid polymorphic deoptimizations
  // @ts-ignore
  _parse_: undefined as any,
  _kind_: undefined as any,
  optional,
  optionalKey: optional as any,
  orNullish,
  withAutofix,
  orNull,
  default: defaultMethod as any,
  nullishDefault: nullishDefaultMethod as any,
  or: orMethod as any,
  parse: parseMethod as any,
  parseJson: parseJsonMethod as any,
  _array_item_type_: undefined,
  _fallback_: undefined,
  _predicate_: undefined,
  _optional_: false,
  _orNull_: false,
  _orNullish_: false,
  _useAutFix_: false,
  _show_value_in_error_: false,
  _alternative_key_: undefined,
  _autoFix_: undefined,
  _obj_shape_: undefined,
  _detailed_obj_shape_: undefined,
  _is_object_: false,
  _is_extend_obj_: false,
  _is_strict_obj_: false,
  _shape_: undefined,
}

/** Equivalent to ts type: `undefined`. */
export const rc_undefined: RcType<undefined> = {
  ...(defaultProps as Omit<RcType<undefined>, '_parse_' | '_kind_'>),
  _parse_(input, ctx) {
    if (input === undefined) {
      return { ok: true, data: input, errors: undefined }
    }

    return parseIf(this, input, ctx, false)
  },
  _kind_: 'undefined',
  _shape_: 'undefined',
}

/** Equivalent to ts type: `null`. */
export const rc_null: RcType<null> = {
  ...(defaultProps as Omit<RcType<null>, '_parse_' | '_kind_'>),
  _parse_(input, ctx) {
    if (input === null) {
      return { ok: true, data: input, errors: undefined }
    }

    return parseIf(this, input, ctx, false)
  },
  _kind_: 'null',
  _shape_: 'null',
}

/** Equivalent to ts type: `any`. */
export const rc_any: RcType<any> = {
  ...defaultProps,
  _parse_(input) {
    return { ok: true, data: input, errors: undefined }
  },
  _kind_: 'any',
  _shape_: 'any',
}

/** Equivalent to ts type: `unknown`. */
export const rc_unknown: RcType<unknown> = {
  ...defaultProps,
  _parse_(input) {
    return { ok: true, data: input, errors: undefined }
  },
  _kind_: 'unknown',
  _shape_: 'unknown',
}

/** Equivalent to ts type: `boolean`. */
export const rc_boolean: RcType<boolean> = {
  ...defaultProps,
  _parse_(input, ctx) {
    return parseIf(this, input, ctx, typeof input === 'boolean')
  },
  _kind_: 'boolean',
  _shape_: 'boolean',
}

/** Equivalent to ts type: `string`. */
export const rc_string: RcType<string> = {
  ...defaultProps,
  _parse_(input, ctx) {
    if (typeof input === 'string') {
      return { ok: true, data: input, errors: undefined }
    }

    return parseIf(this, input, ctx, false)
  },
  _kind_: 'string',
  _shape_: 'string',
}

/** Equivalent to ts type: `number`. Excludes `NaN`. */
export const rc_number: RcType<number> = {
  ...defaultProps,
  _parse_(input, ctx) {
    if (typeof input === 'number' && !Number.isNaN(input)) {
      return { ok: true, data: input, errors: undefined }
    }

    return parseIf(this, input, ctx, false)
  },
  _kind_: 'number',
  _shape_: 'number',
}

/**
 * Equivalent to ts type: `number`. Excludes `NaN`. Coerces finite numeric
 * `string` inputs without warnings, unlike autofix.
 */
export const rc_coerce_number: RcType<number> = {
  ...defaultProps,
  _parse_(input, ctx) {
    return parse(this, input, ctx, () => {
      if (typeof input === 'number') {
        return !Number.isNaN(input)
      }

      if (typeof input === 'string' && input.trim() !== '') {
        const coerced = Number(input)

        if (Number.isFinite(coerced)) {
          return { data: coerced, errors: false }
        }
      }

      return false
    })
  },
  _kind_: 'number_or_numeric_string',
  _shape_: { kind: 'coerce', target: 'number' },
}

/**
 * Equivalent to ts type: `string`. Coerces `number` inputs (excluding `NaN`)
 * without warnings, unlike autofix.
 */
export const rc_coerce_string: RcType<string> = {
  ...defaultProps,
  _parse_(input, ctx) {
    return parse(this, input, ctx, () => {
      if (typeof input === 'string') return true

      if (typeof input === 'number' && !Number.isNaN(input)) {
        return { data: String(input), errors: false }
      }

      return false
    })
  },
  _kind_: 'string_or_number',
  _shape_: { kind: 'coerce', target: 'string' },
}

/**
 * Equivalent to ts type: `boolean`. Coerces `0 | 1 | 'true' | 'false'` inputs
 * without warnings, unlike autofix.
 */
export const rc_coerce_boolean: RcType<boolean> = {
  ...defaultProps,
  _parse_(input, ctx) {
    return parse(this, input, ctx, () => {
      if (typeof input === 'boolean') return true

      if (input === 0 || input === 1) {
        return { data: input === 1, errors: false }
      }

      if (input === 'true' || input === 'false') {
        return { data: input === 'true', errors: false }
      }

      return false
    })
  },
  _kind_: 'boolean_or_boolean_like',
  _shape_: { kind: 'coerce', target: 'boolean' },
}

/**
 * Equivalent to ts type: `Date`. Coerces date `string` or epoch `number`
 * inputs (following `new Date()` parsing rules) without warnings, unlike
 * autofix. Excludes invalid dates.
 */
export const rc_coerce_date: RcType<Date> = {
  ...defaultProps,
  _parse_(input, ctx) {
    return parse(this, input, ctx, () => {
      if (input instanceof Date) {
        return !Number.isNaN(input.getTime())
      }

      if (
        (typeof input === 'string' && input.trim() !== '') ||
        typeof input === 'number'
      ) {
        const coerced = new Date(input)

        if (!Number.isNaN(coerced.getTime())) {
          return { data: coerced, errors: false }
        }
      }

      return false
    })
  },
  _kind_: 'date_or_date_like',
  _shape_: { kind: 'coerce', target: 'date' },
}

/** Equivalent to ts type: `Date`. Excludes invalid dates. */
export const rc_date: RcType<Date> = {
  ...defaultProps,
  _parse_(input, ctx) {
    return parseIf(
      this,
      input,
      ctx,
      typeof input === 'object' &&
        input instanceof Date &&
        !Number.isNaN(input.getTime()),
    )
  },
  _kind_: 'date',
  _shape_: 'date',
}

/** Validates class instances using `instanceof` checks.
 *
 * @example
 * ```typescript
 * const userSchema = rc_instanceof(User) // schema is equivalent to `User` type
 * const result = userSchema.parse(new User('John', 30)) // valid
 * const result2 = userSchema.parse(new Admin('John', 30)) // invalid
 * ```
 */
export function rc_instanceof<T extends new (...args: any[]) => any>(
  classToCheck: T,
): RcType<InstanceType<T>> {
  return {
    ...defaultProps,
    _parse_(input, ctx) {
      return parseIf(this, input, ctx, input instanceof classToCheck)
    },
    _kind_: `instanceof_${classToCheck.name || 'AnonymousClass'}`,
  }
}

type LiteralType = string | number | boolean

/** Validates literal values like `'hello' | true | 1`. */
export function rc_literals<T extends LiteralType[]>(
  ...literals: T
): RcType<T[number]>
export function rc_literals<const T extends readonly LiteralType[]>(
  literals: T,
): RcType<T[number]>
export function rc_literals(
  ...args: LiteralType[] | [LiteralType[]]
): RcType<LiteralType> {
  const literals: LiteralType[] =
    Array.isArray(args[0]) ? args[0] : (args as LiteralType[])

  if (literals.length === 0) {
    throw new Error('rc_literal requires at least one literal')
  }

  const type: RcType<LiteralType> = {
    ...defaultProps,
    _parse_(input, ctx) {
      return parseIf(this, input, ctx, isOneOf(literals, input))
    },
    _show_value_in_error_: true,
    _literal_values_: literals,
    _shape_: { kind: 'literal', values: literals },
    _kind_:
      literals.length == 1 ?
        normalizedTypeOf(literals[0], true)
      : literals.map((literal) => normalizedTypeOf(literal, true)).join(' | '),
  }

  literalParsers.add(type._parse_)

  return type
}

/**
 * Get the values of a literal type.
 * @param type - The literal type to get the values of
 * @returns The values of the literal type
 */
export function rc_get_literal_values<T>(type: RcType<T>): T[] {
  if (!type._literal_values_) {
    throw new Error('Type is not a literal type')
  }

  return type._literal_values_
}

/**
 * Validates a string that starts with `prefix`.
 *
 * Infers the template-literal type `` `${prefix}${string}` ``.
 *
 * @example
 * ```typescript
 * const schema = rc_string_starts_with('user_') // RcType<`user_${string}`>
 * schema.parse('user_42') // ok
 * schema.parse('admin_42') // error
 * ```
 */
export function rc_string_starts_with<const P extends string>(
  prefix: P,
): RcType<`${P}${string}`> {
  return {
    ...defaultProps,
    _parse_(input, ctx) {
      return parseIf(
        this,
        input,
        ctx,
        typeof input === 'string' && input.startsWith(prefix),
      )
    },
    _show_value_in_error_: true,
    _shape_: 'string',
    _kind_: `\`${prefix}\${string}\``,
  }
}

/**
 * Validates a string that ends with `suffix`.
 *
 * Infers the template-literal type `` `${string}${suffix}` ``.
 *
 * @example
 * ```typescript
 * const schema = rc_string_ends_with('.png') // RcType<`${string}.png`>
 * schema.parse('avatar.png') // ok
 * schema.parse('avatar.jpg') // error
 * ```
 */
export function rc_string_ends_with<const S extends string>(
  suffix: S,
): RcType<`${string}${S}`> {
  return {
    ...defaultProps,
    _parse_(input, ctx) {
      return parseIf(
        this,
        input,
        ctx,
        typeof input === 'string' && input.endsWith(suffix),
      )
    },
    _show_value_in_error_: true,
    _shape_: 'string',
    _kind_: `\`\${string}${suffix}\``,
  }
}

/**
 * Validates a string that contains `substring`.
 *
 * Infers the template-literal type `` `${string}${substring}${string}` ``.
 *
 * @example
 * ```typescript
 * const schema = rc_string_contains('@') // RcType<`${string}@${string}`>
 * schema.parse('a@b') // ok
 * schema.parse('ab') // error
 * ```
 */
export function rc_string_contains<const S extends string>(
  substring: S,
): RcType<`${string}${S}${string}`> {
  return {
    ...defaultProps,
    _parse_(input, ctx) {
      return parseIf(
        this,
        input,
        ctx,
        typeof input === 'string' && input.includes(substring),
      )
    },
    _show_value_in_error_: true,
    _shape_: 'string',
    _kind_: `\`\${string}${substring}\${string}\``,
  }
}

// Error formatting only: called after all union members have failed.
function collapseUnionPropertyErrors(
  errors: ErrorWithPath[],
  basePath: string,
): ErrorWithPath[] {
  const prefix = `$${basePath}|union `
  const expectedSeparator = "' is not assignable to '"

  // Two-member unions need no grouping table or per-group allocations.
  if (errors.length === 2) {
    const first = errors[0]!
    const second = errors[1]!
    const firstMemberEnd = first.indexOf('|', prefix.length)
    const secondMemberEnd = second.indexOf('|', prefix.length)
    const firstExpected = first.lastIndexOf(expectedSeparator)
    const secondExpected = second.lastIndexOf(expectedSeparator)
    const firstType = first.indexOf(": Type '", firstMemberEnd + 1)
    if (
      !first.startsWith(prefix) ||
      !second.startsWith(prefix) ||
      (first[firstMemberEnd + 1] !== '.' &&
        first[firstMemberEnd + 1] !== '[') ||
      firstType === -1 ||
      firstExpected <= firstType ||
      secondExpected === -1 ||
      !first.endsWith("'") ||
      !second.endsWith("'") ||
      first.slice(prefix.length, firstMemberEnd) ===
        second.slice(prefix.length, secondMemberEnd) ||
      first.slice(firstMemberEnd + 1, firstExpected) !==
        second.slice(secondMemberEnd + 1, secondExpected)
    ) {
      return errors
    }

    const firstKind = first.slice(firstExpected + expectedSeparator.length, -1)
    const secondKind = second.slice(
      secondExpected + expectedSeparator.length,
      -1,
    )
    return [
      `$${basePath}${first.slice(firstMemberEnd + 1, firstExpected)}${expectedSeparator}${firstKind}${firstKind === secondKind ? '' : ` | ${secondKind}`}'` as ErrorWithPath,
    ]
  }

  const groups = new Map<
    string,
    { index: number; member: string; expected: string[] }
  >()
  const result: ErrorWithPath[] = []

  for (const error of errors) {
    const memberEnd = error.indexOf('|', prefix.length)
    const pathStart = memberEnd + 1
    const typeStart = error.indexOf(": Type '", pathStart)
    const expectedStart = error.lastIndexOf(expectedSeparator)
    if (
      !error.startsWith(prefix) ||
      (error[pathStart] !== '.' && error[pathStart] !== '[') ||
      typeStart === -1 ||
      expectedStart <= typeStart ||
      !error.endsWith("'")
    ) {
      result.push(error)
      continue
    }

    const member = error.slice(prefix.length, memberEnd)
    const expected = error.slice(expectedStart + expectedSeparator.length, -1)
    const message = `$${basePath}${error.slice(pathStart, expectedStart + expectedSeparator.length - 1)}`
    const group = groups.get(message)

    if (group && group.member !== member) {
      if (!group.expected.includes(expected)) group.expected.push(expected)
      result[group.index] =
        `${message}'${group.expected.join(' | ')}'` as ErrorWithPath
    } else {
      groups.set(message, {
        index: result.length,
        member,
        expected: [expected],
      })
      result.push(error)
    }
  }

  return result
}

/** Validates union types like `string | number`. */
export function rc_union<T extends RcType<any>[]>(
  ...types: T
): RcType<RcInferType<T[number]>> {
  if (types.length === 0) {
    throw new Error('Unions should have at least one type')
  }

  let kind = ''
  let allIsObject = false
  let canUseCompactErrors = true
  const memberPaths = types.map((_, index) => pathLabel(`|union ${index + 1}|`))
  // Built on the first parse, so unions that are never parsed don't pay for it
  let memberChecks: FastCheck[] | undefined

  for (const type of types) {
    if (kind) {
      kind += ' | '
    }

    kind += type._kind_
    if (type._is_object_ || type._array_item_type_) {
      canUseCompactErrors = false
    }

    if (!allIsObject && type._is_object_) {
      allIsObject = true
    }
  }

  return {
    ...defaultProps,
    _kind_: kind,
    _is_object_: allIsObject,
    _shape_: { kind: 'union', types },
    _parse_(input, ctx) {
      if (
        (this._optional_ && input === undefined) ||
        (this._orNullish_ && (input === null || input === undefined)) ||
        (this._orNull_ && input === null)
      ) {
        return { ok: true, data: input, errors: undefined }
      }

      // Members are tried in order, so a passing fast check is the result only
      // if every member before it can't succeed
      memberChecks ??= types.map(getFastCheck)

      for (let i = 0; i < memberChecks.length; i++) {
        const check = memberChecks[i]
        if (!check) break

        if (passesFastCheck(check, input)) {
          return { ok: true, data: input, errors: undefined }
        }

        if (check.fastKind_ === 0 || check.mayRecover_) break
      }

      const baseLen = ctx.pathLen_
      let memberErrors: (ErrorWithPath[] | number)[] | undefined
      let deeperErrors: ErrorWithPath[] | undefined
      const parentShortCircuit = ctx.objErrShortCircuit_
      const parentKeyIndex = ctx.objErrKeyIndex_
      const warningsLength = ctx.warnings_.length
      const parentDeferredType = ctx.deferredErrorType_
      const parentDeferredPathLen = ctx.deferredErrorPathLen_
      const reportAll = ctx.unionErrorLimit_ === Infinity
      ctx.objErrShortCircuit_ = parentShortCircuit || !reportAll

      for (let i = 0; i < types.length; i++) {
        const type = types[i]!
        setPath(ctx, baseLen, memberPaths[i])
        ctx.deferredErrorType_ = type
        ctx.deferredErrorPathLen_ = baseLen + 1
        ctx.objErrKeyIndex_ = 0

        const result = type._parse_(input, ctx)
        const errorKeyIndex = ctx.objErrKeyIndex_

        ctx.pathLen_ = baseLen
        ctx.objErrKeyIndex_ = parentKeyIndex

        if (result.ok) {
          ctx.objErrShortCircuit_ = parentShortCircuit
          ctx.deferredErrorType_ = parentDeferredType
          ctx.deferredErrorPathLen_ = parentDeferredPathLen
          return result
        }

        if (ctx.warnings_.length !== warningsLength) {
          ctx.warnings_.length = warningsLength
        }
        if (type._is_object_ && errorKeyIndex > 0 && !reportAll) {
          // Preserve useful failures from members that matched earlier keys,
          // even when they occur after the shallow member reporting limit.
          deeperErrors ??= []
          deeperErrors.push(...result.errors)
        } else {
          memberErrors ??= []
          memberErrors.push(
            result.errors === deferredTypeErrors ? i : result.errors,
          )
        }
      }

      ctx.objErrShortCircuit_ = parentShortCircuit
      ctx.deferredErrorType_ = parentDeferredType
      ctx.deferredErrorPathLen_ = parentDeferredPathLen

      const basePath = getPath(ctx)

      // Only inspect error messages after every member has failed. Plain type
      // mismatches keep the compact union message; custom failures stay visible.
      if (
        canUseCompactErrors &&
        !reportAll &&
        types.every((type, index) => {
          const errors = memberErrors![index]!
          return (
            typeof errors === 'number' ||
            (errors.length === 1 &&
              errors[0] ===
                `$${basePath}${memberPaths[index]?.label_}: ${getErrorMsg(type, input)}`)
          )
        })
      ) {
        return parseFailure(this, input, ctx, false)
      }

      const errors = deeperErrors ?? []
      const memberErrorsCount = memberErrors?.length ?? 0
      for (
        let index = 0;
        index < memberErrorsCount && index < ctx.unionErrorLimit_;
        index++
      ) {
        const memberError = memberErrors![index]!
        if (typeof memberError === 'number') {
          errors.push(
            `$${basePath}${memberPaths[memberError]?.label_}: ${getErrorMsg(types[memberError]!, input)}` as ErrorWithPath,
          )
        } else {
          errors.push(...memberError)
        }
      }

      if (memberErrorsCount > ctx.unionErrorLimit_) {
        errors.push(
          getWarningOrErrorWithPath(ctx, 'not matches any other union member'),
        )
      }

      // A parent union must preserve this failure beyond its shallow limit.
      if (deeperErrors) ctx.objErrKeyIndex_ = 1

      return parseFailure(this, input, ctx, {
        errors:
          !reportAll && errors.length > 1 ?
            collapseUnionPropertyErrors(errors, basePath)
          : errors,
        data: undefined,
      })
    },
  }
}

type NotUndefined<T> = Exclude<T, undefined>

/** Generate a schema with valid fallback value for undefined inputs */
/** Provides default value for `undefined` inputs. */
export function rc_default<T>(
  schema: RcType<T>,
  defaultValue: NotUndefined<T> | (() => NotUndefined<T>),
): RcType<NotUndefined<T>> {
  return {
    ...(schema as unknown as RcType<NotUndefined<T>>),
    _optional_: false,
    _orNullish_: false,
    _orNull_: false,
    _parse_(input, ctx) {
      return parse(this, input, ctx, () => {
        if (input === undefined) {
          return getDefaultResult()
        }

        const parseResult = schema._parse_(input, ctx)

        if (parseResult.ok) {
          if (parseResult.data === undefined) {
            return getDefaultResult()
          }

          return { data: parseResult.data as NotUndefined<T>, errors: false }
        } else {
          return { data: undefined, errors: parseResult.errors }
        }
      })
    },
    _kind_: `${schema._kind_}_default`,
  }

  function getDefaultResult(): IsValid<NotUndefined<T>> {
    return {
      data: isFn(defaultValue) ? defaultValue() : defaultValue,
      errors: false,
    }
  }
}

type NotNullish<T> = Exclude<T, null | undefined>

/** Provides default value for `null | undefined` inputs. */
export function rc_nullish_default<T>(
  schema: RcType<T>,
  defaultValue: NotNullish<T> | (() => NotNullish<T>),
): RcType<NotNullish<T>> {
  return {
    ...(schema as unknown as RcType<NotNullish<T>>),
    _optional_: false,
    _orNullish_: false,
    _orNull_: false,
    _parse_(input, ctx) {
      return parse(this, input, ctx, () => {
        if (input === null || input === undefined) {
          return getDefaultResult()
        }

        const parseResult = schema._parse_(input, ctx)

        if (parseResult.ok) {
          if (parseResult.data === null || parseResult.data === undefined) {
            return getDefaultResult()
          }

          return { data: parseResult.data as NotNullish<T>, errors: false }
        } else {
          return { data: undefined, errors: parseResult.errors }
        }
      })
    },
    _kind_: `${schema._kind_}_nullish_default`,
  }

  function getDefaultResult(): IsValid<NotNullish<T>> {
    return {
      data: isFn(defaultValue) ? defaultValue() : defaultValue,
      errors: false,
    }
  }
}

/** returns a fallback in case of wrong inputs without adding a warning */
/** Provides fallback value for invalid inputs without warnings. */
export function rc_safe_fallback<T>(
  schema: RcType<T>,
  fallback: NoInfer<T> | (() => NoInfer<T>),
): RcType<T> {
  return {
    ...(schema as unknown as RcType<T>),
    _parse_(input, ctx) {
      return parse(this, input, ctx, () => {
        const parseResult = schema._parse_(input, ctx)

        if (parseResult.ok) {
          return { data: parseResult.data, errors: false }
        }

        return { data: isFn(fallback) ? fallback() : fallback, errors: false }
      })
    },
  }
}

/** Validates `Record<string, T>`. Supports key validation and loose checking. */
export function rc_record<V>(
  valueType: RcType<V>,
  {
    checkKey,
    looseCheck,
  }: { checkKey?: (key: string) => boolean; looseCheck?: boolean } = {},
): RcType<Record<string, V>> {
  const primitiveParserKind = getPrimitiveParserKind(valueType)

  return {
    ...defaultProps,
    _kind_: `record<string, ${valueType._kind_}>`,
    _is_object_: true,
    _shape_: { kind: 'record', valueType },
    _parse_(inputObj, ctx) {
      return parse<Record<string, V>>(this, inputObj, ctx, () => {
        if (!isObject(inputObj)) return false

        const resultObj: Record<string, V> = {}
        let resultErrors: ErrorWithPath[] | undefined

        const parentLen = ctx.pathLen_

        for (const [key, inputValue] of Object.entries(inputObj)) {
          if (checkKey && !checkKey(key)) {
            setPath(ctx, parentLen, key)
            resultErrors ??= []
            resultErrors.push(
              getWarningOrErrorWithPath(ctx, `Key '${key}' is not allowed`),
            )
            continue
          }

          if (
            primitiveParserKind !== 0 &&
            isPrimitiveParseSuccess(primitiveParserKind, inputValue)
          ) {
            resultObj[key] = inputValue
            continue
          }

          setPath(ctx, parentLen, key)

          const parseResult = valueType._parse_(inputValue, ctx)

          if (parseResult.ok) {
            resultObj[key] = parseResult.data
          }
          //
          else {
            const errors = parseResult.errors
            resultErrors ??= []

            for (const subError of errors) {
              resultErrors.push(subError)
            }

            if (ctx.objErrShortCircuit_) {
              break
            }
          }
        }

        // Restore the record's own path before failing too, otherwise fallback
        // and autofix warnings are reported at the last visited key.
        ctx.pathLen_ = parentLen

        if (resultErrors) {
          if (looseCheck) {
            addWarnings(ctx, resultErrors)
          } else {
            return { errors: resultErrors, data: undefined }
          }
        }

        return { errors: false, data: resultObj }
      })
    },
  }
}

/** instead of returning a general error, rejects invalid keys and returns warnings for these items */
/** Validates `Record<string, T>`. Filters out invalid values instead of rejecting. */
export function rc_loose_record<V>(
  valueType: RcType<V>,
  { checkKey }: { checkKey?: (key: string) => boolean } = {},
): RcType<Record<string, V>> {
  return rc_record(valueType, { checkKey, looseCheck: true })
}

type ArrayItemsOptions = Omit<ArrayOptions<RcType<any>>, 'filter'> & {
  filter?: (
    item: any,
    ctx: ParseResultCtx,
  ) => boolean | { errors: ErrorWithPath[] }
}

function parseArray(
  type: RcType<any[]>,
  input: unknown,
  ctx: ParseResultCtx,
  itemTypes: RcType<any> | readonly RcType<any>[],
  loose: boolean | undefined,
  options: ArrayItemsOptions | undefined,
): InternalParseResult<any[]> {
  if (!Array.isArray(input)) return parseIf(type, input, ctx, false)

  if (input.length === 0 && !options?.minLength) {
    return { ok: true, data: input, errors: undefined }
  }

  const result = checkArrayItems(input, itemTypes, ctx, loose, options)

  return result.errors ?
      parseFailure(type, input, ctx, result)
    : { ok: true, data: result.data, errors: undefined }
}

function checkArrayItems(
  input: any[],
  types: RcType<any> | readonly RcType<any>[],
  ctx: ParseResultCtx,
  _loose = false,
  options?: ArrayItemsOptions,
): { data: any; errors: false } | { data: undefined; errors: ErrorWithPath[] } {
  const parentLen = ctx.pathLen_
  const parentDisableLooseArray = ctx.noLooseArray_
  const useLooseMode = _loose && !ctx.noWarnings_ && !parentDisableLooseArray
  if (parentDisableLooseArray === 'nonRecursive') {
    ctx.noLooseArray_ = false
  }

  try {
    const unique = options?.unique
    const filter = options?.filter
    const uniqueKey = typeof unique === 'string' ? unique : undefined
    const uniqueFn = typeof unique === 'function' ? unique : undefined

    let looseErrors: [err: ErrorWithPath[], path: string][] | undefined
    const arrayResult: any[] = []
    const uniqueValues = unique ? new Set<any>() : undefined

    const isTuple = Array.isArray(types)

    for (let index = 0; index < input.length; index++) {
      const _item = input[index]
      const type: RcType<any> = isTuple ? types[index] : types

      setPath(ctx, parentLen, index)

      if (filter) {
        const filterResult = filter(_item, ctx)

        if (typeof filterResult === 'boolean') {
          if (!filterResult) {
            continue
          }
        } else if ('errors' in filterResult) {
          if (!useLooseMode) {
            return { errors: filterResult.errors, data: undefined }
          } else {
            setPath(ctx, parentLen, index)
            ;(looseErrors ??= []).push([filterResult.errors, getPath(ctx)])
            continue
          }
        }

        setPath(ctx, parentLen, index)
      }

      let parseResult = type._parse_(_item, ctx)

      if (parseResult.ok && uniqueValues) {
        const parsedItem: Record<string, unknown> = parseResult.data
        const uniqueValueToCheck =
          uniqueKey !== undefined ? parsedItem[uniqueKey]
          : uniqueFn ? uniqueFn(parsedItem)
          : parsedItem

        if (uniqueValues.has(uniqueValueToCheck)) {
          setPath(ctx, parentLen, index)

          if (uniqueKey !== undefined) {
            setPath(ctx, parentLen + 1, pathLabel(`.${uniqueKey}`))
          }

          parseResult = {
            ok: false,
            data: undefined,
            errors: [
              getWarningOrErrorWithPath(
                ctx,
                uniqueKey !== undefined ?
                  `Type '${type._obj_shape_?.[uniqueKey]?._kind_}' with value "${uniqueValueToCheck}" is not unique`
                : uniqueFn ?
                  `Type '${type._kind_}' unique fn return with value "${uniqueValueToCheck}" is not unique`
                : `${type._kind_} value is not unique`,
              ),
            ],
          }
        } else {
          uniqueValues.add(uniqueValueToCheck)
        }
      }

      if (parseResult.ok) {
        arrayResult.push(parseResult.data)
      } else if (!useLooseMode) {
        return {
          errors: parseResult.errors,
          data: undefined,
        }
      } else {
        setPath(ctx, parentLen, index)
        ;(looseErrors ??= []).push([parseResult.errors, getPath(ctx)])
      }
    }

    if (looseErrors) {
      const adjustedLooseErrors: ErrorWithPath[] = []

      for (const [errors, path] of looseErrors) {
        for (const err of errors) {
          let itemError = err.slice(path.length + 1)

          if (itemError.startsWith(': ')) {
            itemError = itemError.slice(2)
          }

          if (itemError.startsWith('.') || itemError.startsWith('[')) {
            itemError = `#${itemError}`
          }

          const newError = `$${path}: Rejected, error -> ${itemError}`

          adjustedLooseErrors.push(newError as ErrorWithPath)
        }
      }
      addWarnings(ctx, adjustedLooseErrors)
    }

    ctx.pathLen_ = parentLen

    const minLength = options?.minLength
    const maxLength = options?.maxLength
    if (minLength !== undefined && arrayResult.length < minLength) {
      const error = getWarningOrErrorWithPath(
        ctx,
        `Array length must be at least ${minLength} (got ${arrayResult.length})`,
      )
      if (useLooseMode) {
        ctx.warnings_.push(error)
      } else {
        return { errors: [error], data: undefined }
      }
    }
    if (maxLength !== undefined && arrayResult.length > maxLength) {
      const error = getWarningOrErrorWithPath(
        ctx,
        `Array length must be at most ${maxLength} (got ${arrayResult.length})`,
      )
      if (useLooseMode) {
        ctx.warnings_.push(error)
      } else {
        return { errors: [error], data: undefined }
      }
    }

    return { errors: false, data: arrayResult }
  } finally {
    ctx.pathLen_ = parentLen
    ctx.noLooseArray_ = parentDisableLooseArray
  }
}

function checkArrayItemsFast(
  input: any[],
  type: RcType<any>,
  primitiveParserKind: number,
  ctx: ParseResultCtx,
):
  | { data: any[]; errors: false }
  | { data: undefined; errors: ErrorWithPath[] } {
  const arrayResult = new Array<any>(input.length)
  const parentLen = ctx.pathLen_

  for (let index = 0; index < input.length; index++) {
    const item = input[index]

    if (isPrimitiveParseSuccess(primitiveParserKind, item)) {
      arrayResult[index] = item
      continue
    }

    setPath(ctx, parentLen, index)

    const parseResult = type._parse_(item, ctx)

    if (!parseResult.ok) {
      ctx.pathLen_ = parentLen

      return { errors: parseResult.errors, data: undefined }
    }

    arrayResult[index] = parseResult.data
  }

  ctx.pathLen_ = parentLen

  return { errors: false, data: arrayResult }
}

// Numeric tags keep the hot array/record loops compact and let them skip both
// path construction and a generic parser call for canonical primitive success.
function getPrimitiveParserKind(type: RcType<any>): number {
  const parseFn = type._parse_

  switch (type._shape_) {
    case 'string':
      return parseFn === rc_string._parse_ ? 1 : 0
    case 'number':
      return parseFn === rc_number._parse_ ? 2 : 0
    case 'boolean':
      return parseFn === rc_boolean._parse_ ? 3 : 0
    case 'any':
      return parseFn === rc_any._parse_ ? 4 : 0
    case 'unknown':
      return parseFn === rc_unknown._parse_ ? 4 : 0
    case 'null':
      return parseFn === rc_null._parse_ ? 5 : 0
    case 'undefined':
      return parseFn === rc_undefined._parse_ ? 6 : 0
    case 'date':
      return parseFn === rc_date._parse_ ? 7 : 0
    default:
      return 0
  }
}

function isPrimitiveParseSuccess(kind: number, input: any): boolean {
  switch (kind) {
    case 1:
      return typeof input === 'string'
    case 2:
      return typeof input === 'number' && !Number.isNaN(input)
    case 3:
      return typeof input === 'boolean'
    case 4:
      return true
    case 5:
      return input === null
    case 6:
      return input === undefined
    case 7:
      return input instanceof Date && !Number.isNaN(input.getTime())
    default:
      return false
  }
}

/** Parsers created by `rc_literals`, see `getFastCheck` */
const literalParsers = new WeakSet<RcType<any>['_parse_']>()

// Outside of the `getPrimitiveParserKind` range
const literalParserKind = 100

function isOneOf(values: readonly unknown[], input: unknown): boolean {
  for (let i = 0; i < values.length; i++) {
    if (values[i] === input) return true
  }

  return false
}

/**
 * Canonical primitive and literal parsers can only succeed by returning the
 * input, so object fields and union members of these types are checked inline,
 * skipping the parser call and its result. Failures still go through the parser
 * for fallbacks, autofix and errors.
 * @internal
 */
export type FastCheck = {
  /**
   * `getPrimitiveParserKind` of the type, `literalParserKind` for literals, 0
   * if the type has no fast check
   */
  fastKind_: number
  /** values of a literal type */
  literals_: readonly unknown[]
  undefinedOk_: boolean
  nullOk_: boolean
  /** a failed fast check can still succeed with a fallback or autofix */
  mayRecover_: boolean
}

/** @internal */
export function getFastCheck(type: RcType<any>): FastCheck {
  const literals =
    literalParsers.has(type._parse_) ? type._literal_values_ : undefined
  const kind = literals ? literalParserKind : getPrimitiveParserKind(type)
  const isAnyOrUnknown = kind === 4

  return {
    fastKind_: kind,
    literals_: literals ?? [],
    undefinedOk_:
      kind !== 0 &&
      (isAnyOrUnknown || kind === 6 || type._optional_ || type._orNullish_),
    nullOk_:
      kind !== 0 &&
      (isAnyOrUnknown || kind === 5 || type._orNull_ || type._orNullish_),
    mayRecover_: type._fallback_ !== undefined || type._useAutFix_,
  }
}

/** @internal */
export function passesFastCheck(check: FastCheck, input: unknown): boolean {
  const kind = check.fastKind_

  return (
    kind !== 0 &&
    (input === undefined ? check.undefinedOk_
    : input === null ? check.nullOk_
    : kind === literalParserKind ? isOneOf(check.literals_, input)
    : isPrimitiveParseSuccess(kind, input))
  )
}

type ArrayOptions<T extends RcType<any>> = {
  /** Minimum length of the parsed array, after filtering and loose validation. */
  minLength?: number
  /** Maximum length of the parsed array, after filtering and loose validation. */
  maxLength?: number
  unique?: RcInferType<T> extends Record<string, any> ?
    keyof RcInferType<T> | ((parsedItem: RcInferType<T>) => any)
  : boolean | ((parsedItem: RcInferType<T>) => any)
  filter?: (item: RcInferType<T>) => boolean | { errors: ErrorWithPath[] }
}

/** Validates arrays of type `T[]`. Supports length bounds and unique value checking. */
export function rc_array<T extends RcType<any>>(
  type: T,
  options?: ArrayOptions<T>,
): RcType<RcInferType<T>[]> {
  // A constant, unlike a per parse call or a lazily set variable, lets V8
  // remove the kind switch from the optimized item loop
  const primitiveParserKind = getPrimitiveParserKind(type)

  return {
    ...defaultProps,
    _kind_: `${type._kind_}[]`,
    _array_item_type_: type,
    _parse_(input, ctx) {
      if (!options && Array.isArray(input) && input.length > 0) {
        if (primitiveParserKind !== 0) {
          const result = checkArrayItemsFast(
            input,
            type,
            primitiveParserKind,
            ctx,
          )

          return result.errors ?
              parseFailure(this, input, ctx, result)
            : { ok: true, data: result.data, errors: undefined }
        }
      }

      return parseArray(this, input, ctx, type, false, options)
    },
  }
}

/**
 * Extracts the item type from an array type.
 * @param type - The array type to extract the item type from
 * @returns The item type of the array
 * @example
 * ```typescript
 * const stringArray = rc_array(rc_string)
 * const itemType = rc_get_array_item_type(stringArray) // rc_string
 * ```
 */
export function rc_get_array_item_type<T>(type: RcType<T[]>): RcType<T> {
  if (!type._array_item_type_) {
    throw new Error('Type does not have an item type')
  }

  return type._array_item_type_
}

/**
 * Disables loose array validation for a type.
 * @param type - The type to modify
 * @param options - Configuration options
 * @param options.nonRecursive - If true, only affects the immediate array type
 * @returns The modified type with loose array validation disabled
 * @example
 * ```typescript
 * const strictArray = rc_disable_loose_array(rc_array(rc_string))
 * ```
 */
export function rc_disable_loose_array<T extends RcType<any>>(
  type: T,
  { nonRecursive = false }: { nonRecursive?: boolean } = {},
): T {
  if (nonRecursive && !type._array_item_type_) {
    throw new Error(
      'rc_disable_loose_array: nonRecursive option can only be used with array types',
    )
  }

  return {
    ...type,
    _parse_(input, ctx) {
      const parentDisableLooseArray = ctx.noLooseArray_

      ctx.noLooseArray_ =
        parentDisableLooseArray === true || !nonRecursive ?
          true
        : 'nonRecursive'
      const result = type._parse_.call(this, input, ctx)
      ctx.noLooseArray_ = parentDisableLooseArray

      return result
    },
  }
}

/** instead of returning a general error, rejects invalid array items and returns warnings for these items */
/** Validates arrays of type `T[]`. Filters out invalid elements instead of rejecting the array. */
export function rc_loose_array<T extends RcType<any>>(
  type: T,
  options?: ArrayOptions<T>,
): RcType<RcInferType<T>[]> {
  return {
    ...defaultProps,
    _array_item_type_: type,
    _kind_: `${type._kind_}[]`,
    _parse_(input, ctx) {
      return parseArray(this, input, ctx, type, true, options)
    },
  }
}

/**
 * Creates an array validator with schema-based filtering.
 * @param filterSchema - The schema to validate items before filtering
 * @param filterFn - The function to determine if validated items should be included
 * @param type - The type to validate for included array elements
 * @param options - Configuration options
 * @returns A runcheck type that validates and filters arrays based on the schema
 * @example
 * ```typescript
 * const evenNumbers = rc_array_filter_from_schema(
 *   rc_number,
 *   (n) => n % 2 === 0,
 *   rc_number
 * )
 * const result = evenNumbers.parse([1, 2, 3, 4]) // returns [2, 4]
 * ```
 */
export function rc_array_filter_from_schema<B, T>(
  filterSchema: RcType<B>,
  filterFn: (item: B) => boolean,
  type: RcType<T>,
  options?: Omit<ArrayOptions<RcType<any>>, 'filter'> & {
    loose?: boolean
  },
): RcType<T[]> {
  const checkOptions = {
    ...options,
    filter(item: unknown, ctx: ParseResultCtx) {
      const filterResult = filterSchema._parse_(item, ctx)

      if (!filterResult.ok) {
        return { errors: filterResult.errors }
      }

      return filterFn(filterResult.data)
    },
  }

  return {
    ...defaultProps,
    _array_item_type_: type,
    _kind_: `${type._kind_}[]`,
    _parse_(input, ctx) {
      return parseArray(this, input, ctx, type, options?.loose, checkOptions)
    },
  }
}

type MapTupleToTypes<T extends readonly [...any[]]> = {
  -readonly [K in keyof T]: RcInferType<T[K]>
}

/**
 * Check for a tuple of types
 *
 * TS equivalent example: [string, number, boolean]
 */
/** Validates tuples like `[T, T]` with fixed length. */
export function rc_tuple<const T extends readonly RcType<any>[]>(
  types: T,
): RcType<MapTupleToTypes<T>> {
  return {
    ...defaultProps,
    _kind_: `[${types.map((type) => type._kind_).join(', ')}]`,
    _shape_: { kind: 'tuple', types },
    _parse_(input, ctx) {
      return parse(this, input, ctx, () => {
        if (!Array.isArray(input)) return false

        if (input.length !== types.length) return false

        return checkArrayItems(input, types, ctx)
      })
    },
  }
}

type ParseOptions = {
  /** ignore fallback and autofix */
  noWarnings?: boolean
  /** Maximum shallow union members reported, in addition to deeper object failures. Defaults to 5; Infinity reports all member errors. */
  unionErrorLimit?: number
}

function showWarnings(result: RcOkResult<any>) {
  if (result.warnings && result.warnings.length > 0) {
    console.warn(`Unwrap warnings: ${result.warnings.join('\n')}`)
  }
}

function unwrap(this: RcParseResult<any>) {
  if (this.errors) {
    throw new RcValidationError(this.errors)
  }

  showWarnings(this)

  return this.value
}

function unwrapOr(this: RcParseResult<any>, defaultValue: any) {
  if (this.errors) {
    return defaultValue
  }

  showWarnings(this)

  return this.value
}

function unwrapOrNull(this: RcParseResult<any>) {
  if (this.errors) {
    return null
  }

  showWarnings(this)

  return this.value
}

/**
 * Parse a runcheck type. If valid return the valid input, with warning for autofix
 * and fallback, or the errors if invalid
 */
/**
 * Parses and validates input against a runcheck type schema.
 * @param input - The input value to validate
 * @param type - The runcheck type schema to validate against
 * @param options - Parse options
 * @param options.noWarnings - If true, disables fallback and autofix warnings
 * @returns The parse result containing either the validated value or errors
 * @example
 * ```typescript
 * const result = rc_parse('hello', rc_string)
 * if (result.ok) {
 *   console.log(result.value) // 'hello'
 * } else {
 *   console.log(result.errors) // validation errors
 * }
 * ```
 */
export function rc_parse<S>(
  input: any,
  type: RcType<S>,
  options?: ParseOptions,
): RcParseResult<S> {
  const ctx = createCtx(
    options?.noWarnings ?? false,
    options?.unionErrorLimit ?? 5,
  )

  const parseResult = type._parse_(input, ctx)
  const warnings = ctx.warnings_
  releaseCtx(ctx)

  if (parseResult.ok) {
    return {
      error: false,
      errors: false,
      ok: true,
      data: parseResult.data,
      value: parseResult.data,
      warnings: warnings.length > 0 ? warnings : false,
      unwrap,
      unwrapOr,
      unwrapOrNull,
    }
  }

  return {
    ok: false,
    error: true,
    errors: parseResult.errors,
    unwrap,
    unwrapOr,
    unwrapOrNull,
  }
}

export type RcParser<T> = (input: any) => RcParseResult<T>

/** create a reusable parser for a certain type */
/**
 * Creates a reusable parser function for a runcheck type.
 * @param type - The runcheck type to create a parser for
 * @returns A parser function that can be called with input values
 * @example
 * ```typescript
 * const parseString = rc_parser(rc_string)
 * const result1 = parseString('hello')
 * const result2 = parseString(123)
 * ```
 */
export function rc_parser<S>(type: RcType<S>): RcParser<S> {
  return (input: any) => rc_parse(input, type)
}

/** @deprecated use rc_unwrap_or_null instead */
export function rc_loose_parse<S>(
  input: any,
  type: RcType<S>,
  options?: ParseOptions,
): { data: S | null; errors: string[] | false; warnings: string[] | false } {
  const result = rc_parse(input, type, options)

  if (result.errors) {
    return {
      data: null,
      errors: result.errors,
      warnings: false,
    }
  }

  return { data: result.value, errors: false, warnings: result.warnings }
}

/** @deprecated use rc_parse(...).unwrapOrNull() instead */
export function rc_unwrap_or_null<R>(result: RcParseResult<R>): {
  value: R | null
  errors: string[] | false
  warnings: string[] | false
} {
  return rc_unwrap_or(result, null)
}

/** @deprecated use rc_parse(...).unwrapOr(defaultValue) instead */
export function rc_unwrap_or<R, F = NoInfer<R>>(
  result: RcParseResult<R>,
  fallback: F,
): {
  value: R | F
  errors: string[] | false
  warnings: string[] | false
} {
  if (result.error) {
    return {
      value: fallback,
      errors: result.errors,
      warnings: false,
    }
  }

  return { value: result.value, errors: false, warnings: result.warnings }
}

export class RcValidationError extends Error {
  name = 'RcValidationError'

  constructor(public readonly errors: string[]) {
    super(errors.join('\n'))
  }
}

/** @deprecated use rc_parse(...).unwrap() instead */
export function rc_unwrap<R>(result: RcParseResult<R>): {
  value: R
  warnings: string[] | false
} {
  if (result.errors) {
    throw new RcValidationError(result.errors)
  }

  return result
}

/**
 * Type guard function that checks if input is valid for a given type.
 * @param input - The input value to validate
 * @param type - The runcheck type to validate against
 * @returns True if input is valid, false otherwise (with type narrowing)
 * @example
 * ```typescript
 * if (rc_is_valid(input, rc_string)) {
 *   // input is now typed as string
 *   console.log(input.toUpperCase())
 * }
 * ```
 */
export function rc_is_valid<S>(input: any, type: RcType<S>): input is S {
  const ctx = createCtx(false, 5)
  const isValid = type._parse_(input, ctx).ok
  releaseCtx(ctx)

  return isValid
}

/**
 * Creates a validator function that acts as a type guard.
 * @param type - The runcheck type to create a validator for
 * @returns A validator function that can be used as a type guard
 * @example
 * ```typescript
 * const isString = rc_validator(rc_string)
 * if (isString(input)) {
 *   // input is now typed as string
 *   console.log(input.length)
 * }
 * ```
 */
export function rc_validator<S>(type: RcType<S>) {
  return (input: any): input is S => rc_is_valid(input, type)
}

/**
 * Creates a recursive type definition for self-referencing data structures.
 * @param type - A function that returns the recursive type definition
 * @returns A runcheck type that can handle recursive structures
 * @example
 * ```typescript
 * type TreeNode = {
 *   value: string
 *   children?: TreeNode[]
 * }
 *
 * const TreeNode: RcType<TreeNode> = rc_recursive(() =>
 *   rc_object({
 *     value: rc_string,
 *     children: rc_array(TreeNode).optional(),
 *   })
 * )
 * ```
 */
export function rc_recursive<T extends RcBase<any, any>>(type: () => T): T {
  let recursiveType: { -readonly [K in keyof T]: T[K] } | undefined = undefined

  const shapeMarker: InternalShapeMarker = { kind: 'recursive', getType: type }

  return {
    ...defaultProps,
    _kind_: 'recursive',
    _shape_: shapeMarker,
    _parse_(input, ctx) {
      if (!recursiveType) {
        recursiveType = {
          ...type(),
        }

        if (this._optional_) {
          recursiveType._optional_ = this._optional_
        }

        if (this._orNullish_) {
          recursiveType._orNullish_ = this._orNullish_
        }

        if (this._orNull_) {
          recursiveType._orNull_ = this._orNull_
        }

        if (this._autoFix_) {
          recursiveType._autoFix_ = this._autoFix_
        }

        if (this._fallback_) {
          recursiveType._fallback_ = this._fallback_
        }

        if (this._alternative_key_) {
          recursiveType._alternative_key_ = this._alternative_key_
        }
      }

      return recursiveType._parse_(input, ctx)
    },
  } as T
}

type TransformOptions<T> = {
  /**
   * @deprecated will be removed in the next major version
   *
   * if the input type is invalid, the transform will be ignore
   * schema will be used to validate the input
   */
  outputSchema?: RcType<T>
  /** @deprecated will be removed in the next major version */
  disableStrictOutputSchema?: boolean
}

function validateTransformOutput<T>(
  ctx: ParseResultCtx,
  outputSchema: RcType<T>,
  input: any,
  disableStrictOutputSchema: boolean | undefined,
): InternalParseResult<T> {
  const parentLen = ctx.pathLen_
  const parentObjErrShortCircuit = ctx.objErrShortCircuit_
  const parentStrictObj = ctx.strictObj_
  const parentNoWarnings = ctx.noWarnings_

  ctx.objErrShortCircuit_ = true
  setPath(ctx, parentLen, outputPathLabel)

  if (!disableStrictOutputSchema) {
    ctx.strictObj_ = true
    ctx.noWarnings_ = true
  }

  const result = outputSchema._parse_(input, ctx)

  ctx.strictObj_ = parentStrictObj
  ctx.noWarnings_ = parentNoWarnings
  ctx.pathLen_ = parentLen
  ctx.objErrShortCircuit_ = parentObjErrShortCircuit

  return result
}

/** validate a input or subset of input and transform the valid result */
/**
 * Creates a type that validates input and transforms the result.
 * @param type - The input type to validate against
 * @param transform - Function to transform the validated input
 * @param options - Transform options
 * @param options.outputSchema - Optional schema to validate the transformed output
 * @param options.disableStrictOutputSchema - If true, allows loose validation of output
 * @returns A runcheck type that validates input and applies transformation
 * @example
 * ```typescript
 * const upperCaseString = rc_transform(
 *   rc_string,
 *   (str) => str.toUpperCase()
 * )
 * const result = upperCaseString.parse('hello') // returns 'HELLO'
 * ```
 */
export function rc_transform<Input, Transformed>(
  type: RcType<Input>,
  transform: (input: Input, inputSchema: RcType<Input>) => Transformed,
  {
    outputSchema,
    disableStrictOutputSchema,
  }: TransformOptions<Transformed> = {},
): RcType<Transformed> {
  return {
    ...defaultProps,
    _kind_: `${type._kind_}_transform`,
    _parse_(input, ctx) {
      return parse(this, input, ctx, () => {
        let outputResultErrors: ErrorWithPath[] | null = null

        if (outputSchema) {
          const parseResult = validateTransformOutput(
            ctx,
            outputSchema,
            input,
            disableStrictOutputSchema,
          )

          if (parseResult.ok) {
            return {
              data: parseResult.data,
              errors: false,
            }
          } else {
            outputResultErrors = parseResult.errors
          }
        }

        // TODO: optimize this
        const newType = {
          ...type,
          _kind_: this._kind_,
        }

        const parseResult = newType._parse_(input, ctx)

        if (parseResult.ok) {
          return {
            errors: false,
            data: transform(parseResult.data, type),
          }
        } else {
          return {
            errors: [...(outputResultErrors || []), ...parseResult.errors],
            data: undefined,
          }
        }
      })
    },
  }
}

/** Create transforms which result can be validated with the same schema */
/**
 * Creates a narrowing transformation that refines the input type.
 * @param type - The input type to validate against
 * @param narrow - Function to narrow the validated input to a more specific type
 * @returns A runcheck type that validates and narrows the input
 * @example
 * ```typescript
 * const positiveNumber = rc_narrow(
 *   rc_number,
 *   (n) => n > 0 ? n : 0
 * )
 * ```
 */
export function rc_narrow<Input, Narrowed extends Input>(
  type: RcType<Input>,
  narrow: (input: Input, inputSchema: RcType<Input>) => Narrowed,
): RcType<Narrowed> {
  return rc_transform(type, narrow)
}

/**
 * Marks the inferred type of a schema as `Readonly`, e.g. `readonly T[]` for
 * arrays, `readonly [A, B]` for tuples and `{ readonly a: A }` for objects.
 * Type-only: the parsed value is not frozen and parsing is unchanged.
 * @example
 * ```typescript
 * const sort: RcType<readonly [string, 'asc' | 'desc']> = rc_readonly(
 *   rc_tuple([rc_string, rc_literals('asc', 'desc')]),
 * )
 * ```
 */
export function rc_readonly<T>(schema: RcType<T>): RcType<Readonly<T>>
export function rc_readonly<T>(schema: RcType<T>): RcType<T> {
  return schema
}

/** Allows the transform function to return a error if transformation is invalid */
/**
 * Creates a transformation that can fail with custom error messages.
 * @param type - The input type to validate against
 * @param transform - Function that returns either transformed data or errors
 * @param options - Transform options
 * @param options.outputSchema - Optional schema to validate the transformed output
 * @param options.disableStrictOutputSchema - If true, allows loose validation of output
 * @returns A runcheck type that validates input and applies fallible transformation
 * @example
 * ```typescript
 * const parseJson = rc_unsafe_transform(
 *   rc_string,
 *   (str) => {
 *     try {
 *       return { ok: true, data: JSON.parse(str) }
 *     } catch {
 *       return { ok: false, errors: 'Invalid JSON' }
 *     }
 *   }
 * )
 * ```
 */
export function rc_unsafe_transform<Input, Transformed>(
  type: RcType<Input>,
  transform: (
    input: Input,
    inputSchema: RcType<Input>,
  ) =>
    | { ok: true; data: Transformed }
    | { ok: false; errors: string | string[] },
  {
    outputSchema,
    disableStrictOutputSchema,
  }: TransformOptions<Transformed> = {},
): RcType<Transformed> {
  return {
    ...defaultProps,
    _kind_: `${type._kind_}_transform`,
    _parse_(input, ctx) {
      return parse(this, input, ctx, (): IsValid<Transformed> => {
        let outputResultErrors: ErrorWithPath[] | null = null

        if (outputSchema) {
          const parseResult = validateTransformOutput(
            ctx,
            outputSchema,
            input,
            disableStrictOutputSchema,
          )

          if (parseResult.ok) {
            return {
              errors: false,
              data: parseResult.data,
            }
          } else {
            outputResultErrors = parseResult.errors
          }
        }

        // TODO: optimize this
        const newType = {
          ...type,
          _kind_: this._kind_,
        }

        const parseResult = newType._parse_(input, ctx)

        if (parseResult.ok) {
          const transformResult = transform(parseResult.data, type)

          if (transformResult.ok) {
            return { errors: false, data: transformResult.data }
          } else {
            return {
              errors:
                typeof transformResult.errors === 'string' ?
                  [getWarningOrErrorWithPath(ctx, transformResult.errors)]
                : transformResult.errors.map((error) =>
                    getWarningOrErrorWithPath(ctx, error),
                  ),
              data: undefined,
            }
          }
        }

        return {
          errors: [...(outputResultErrors || []), ...parseResult.errors],
          data: undefined,
        }
      })
    },
  }
}

/** try to fix an invalid input and revalidate the fixed value with the same schema */
/**
 * Creates a type that attempts to fix an invalid input once and revalidates
 * the fixed value against the same schema. If the fixed value is still
 * invalid, the original result is returned. If the fix succeeds, validation
 * passes and the original errors are reported as warnings.
 * @param type - The type to validate against
 * @param tryFix - Function that receives the invalid input and the errors and
 * warnings of the failed parse. Returns `{ fixed: value }` to revalidate the
 * fixed value, or `false` to skip fixing
 * @returns A runcheck type that tries to fix invalid inputs
 * @example
 * ```typescript
 * const schema = rc_try_fix(
 *   rc_object({ name: rc_string, age: rc_number }),
 *   (input) => {
 *     if (typeof input === 'string') {
 *       const parsed: unknown = JSON.parse(input)
 *       return { fixed: parsed }
 *     }
 *     return false
 *   },
 * )
 * ```
 */
export function rc_try_fix<T>(
  type: RcType<T>,
  tryFix: (
    input: unknown,
    failedParse: { errors: string[]; warnings: string[] },
  ) => { fixed: unknown } | false,
): RcType<T> {
  return {
    // spreading the wrapped type keeps its metadata, e.g. _is_object_ which
    // rc_intersection and rc_union rely on to merge and handle object members
    ...type,
    _parse_(input, ctx) {
      return parse(this, input, ctx, (): IsValid<T> => {
        // failed parses can leave child path/short-circuit state in ctx, so
        // it needs to be restored before reusing the ctx in a new parse
        const parentLen = ctx.pathLen_
        const parentObjErrShortCircuit = ctx.objErrShortCircuit_
        const parentObjErrKeyIndex = ctx.objErrKeyIndex_
        const warningsStart = ctx.warnings_.length

        const result = type._parse_(input, ctx)

        if (result.ok) {
          return { errors: false, data: result.data }
        }

        if (ctx.noWarnings_) {
          return { errors: result.errors, data: undefined }
        }

        const attemptWarnings = ctx.warnings_.splice(warningsStart)

        ctx.pathLen_ = parentLen
        ctx.objErrShortCircuit_ = parentObjErrShortCircuit
        ctx.objErrKeyIndex_ = parentObjErrKeyIndex

        const fixResult = tryFix(input, {
          errors: result.errors,
          warnings: attemptWarnings,
        })

        if (fixResult) {
          const fixedParseResult = type._parse_(fixResult.fixed, ctx)

          if (fixedParseResult.ok) {
            const fixedWarnings = ctx.warnings_.splice(warningsStart)

            const dedupedWarnings = new Set<string>()

            for (const error of result.errors) {
              const pathEnd = error.startsWith('$') ? error.indexOf(': ') : -1

              dedupedWarnings.add(
                pathEnd === -1 ?
                  `Fixed error -> ${error}`
                : `${error.slice(0, pathEnd)}: Fixed error -> ${error.slice(
                    pathEnd + 2,
                  )}`,
              )
            }

            for (const warning of fixedWarnings) {
              dedupedWarnings.add(warning)
            }

            for (const warning of dedupedWarnings) {
              ctx.warnings_.push(warning)
            }

            return { errors: false, data: fixedParseResult.data }
          }

          ctx.warnings_.length = warningsStart
          ctx.pathLen_ = parentLen
          ctx.objErrShortCircuit_ = parentObjErrShortCircuit
          ctx.objErrKeyIndex_ = parentObjErrKeyIndex
        }

        for (const warning of attemptWarnings) {
          ctx.warnings_.push(warning)
        }

        return { errors: result.errors, data: undefined }
      })
    },
  }
}

export function normalizedTypeOf(
  input: unknown,
  showValueInError: boolean,
): string {
  const typeOf = typeof input

  const type = ((): string => {
    if (typeOf === 'object') {
      if (Array.isArray(input)) {
        return 'array'
      }

      if (!input) {
        return 'null'
      }
    }

    if (typeof input === 'number' && Number.isNaN(input)) {
      return 'NaN'
    }

    return typeOf
  })()

  return (
      showValueInError &&
        (type === 'string' || type === 'number' || type === 'boolean')
    ) ?
      `${type}(${input})`
    : type
}

type NonArrayObject = {
  [x: string]: any
  [y: number]: never
}

/**
 * Assertion function that throws if the parse result contains errors.
 * @param result - The parse result to assert validity for
 * @throws Error if the result contains validation errors
 * @example
 * ```typescript
 * const result = rc_parse(input, rc_string)
 * rc_assert_is_valid(result)
 * // result is now typed as successful result
 * console.log(result.value)
 * ```
 */
export function rc_assert_is_valid<S>(
  result: RcParseResult<S>,
): asserts result is {
  ok: true
  error: false
  errors: false
  data: S
  value: S
  warnings: string[] | false
  unwrap: () => S
  unwrapOr: (defaultValue: S) => S
  unwrapOrNull: () => S | null
} {
  if (result.errors) {
    throw new Error(`invalid input: ${result.errors.join(', ')}`)
  }
}

/** @internal */
export function isObject(value: any): value is NonArrayObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** @internal */
export function snakeCase(str: string): string {
  return str
    .replace(/\W+/g, ' ')
    .split(/ |\B(?=[A-Z])/)
    .map((word) => word.toLowerCase())
    .join('_')
}

/**
 * Parses a JSON string and validates it against a schema.
 * @param jsonString - The JSON string to parse
 * @param schema - The runcheck type to validate the parsed JSON against
 * @param options - Parse options
 * @returns The parse result containing either the validated JSON value or errors
 * @example
 * ```typescript
 * const userSchema = rc_object({ name: rc_string, age: rc_number })
 * const result = rc_parse_json('{"name":"John","age":30}', userSchema)
 * ```
 */
export function rc_parse_json<T>(
  jsonString: unknown,
  schema: RcType<T>,
  options?: ParseOptions,
): RcParseResult<T> {
  try {
    if (typeof jsonString !== 'string') {
      return {
        ok: false,
        error: true,
        errors: [
          `expected a json string, got ${normalizedTypeOf(jsonString, true)}`,
        ],
        unwrap,
        unwrapOr,
        unwrapOrNull,
      }
    }

    const parsed = JSON.parse(jsonString)

    return rc_parse(parsed, schema, options)
  } catch (err) {
    return {
      ok: false,
      error: true,
      errors: [`json parsing error: ${isObject(err) ? err.message : ''}`],
      unwrap,
      unwrapOr,
      unwrapOrNull,
    }
  }
}

function isFn(value: any): value is (...args: any[]) => any {
  return typeof value === 'function'
}

export type Prettify<T> =
  T extends Record<string, any> ?
    {
      [K in keyof T]: Prettify<T[K]>
    }
  : T

export type RcPrettyInferType<T extends RcType<any>> = Prettify<RcInferType<T>>

/**
 * Type guard function that checks if a value is a runcheck type.
 * @param value - The value to check
 * @returns True if the value is a runcheck type, false otherwise
 * @example
 * ```typescript
 * if (isRcType(someValue)) {
 *   // someValue is now typed as RcType<any>
 *   const result = someValue.parse(input)
 * }
 * ```
 */
export function isRcType(value: any): value is RcType<any> {
  return isObject(value) && '__rc_type' in value
}

/** workaround for the typescript limitation: https://github.com/microsoft/TypeScript/issues/52295 */
/**
 * Workaround for TypeScript limitation with union types.
 * @param type - The type to cast as a union type
 * @returns The type cast as a proper runcheck union type
 * @example
 * ```typescript
 * const unionType = joinAsRcTypeUnion(someComplexUnionType)
 * ```
 */
export function joinAsRcTypeUnion<T>(
  type: T,
): RcType<T extends RcType<infer U> ? U : never> {
  return type as any
}

/**
 * Gets the kind/name of a runcheck schema for debugging purposes.
 * @param schema - The runcheck type to get the kind from
 * @returns The string representation of the schema kind
 * @example
 * ```typescript
 * const kind = getSchemaKind(rc_string) // returns 'string'
 * const kind2 = getSchemaKind(rc_array(rc_number)) // returns 'number[]'
 * ```
 */
export function getSchemaKind(schema: RcType<any>): string {
  return schema._kind_
}

/**
 * Converts a runcheck type or parse result to a Standard Schema V1.
 * @param schemaOrResult - The runcheck type or parse result to convert
 * @param options - Conversion options
 * @param options.errorOnWarnings - If true, treat warnings as errors
 * @param options.onWarnings - Callback function to handle warnings
 * @returns A Standard Schema V1 compatible object
 * @example
 * ```typescript
 * const standardSchema = rc_to_standard(rc_string)
 * const result = standardSchema['~standard'].validate('hello')
 * ```
 */
export function rc_to_standard<T>(
  schemaOrResult: RcType<T> | RcParseResult<T>,
  {
    errorOnWarnings = false,
    onWarnings,
  }: {
    errorOnWarnings?: boolean
    onWarnings?: (warnings: string[]) => void
  } = {},
): StandardSchemaV1<T> {
  return {
    '~standard': {
      validate(value) {
        const result =
          'ok' in schemaOrResult ? schemaOrResult : (
            rc_parse(value, schemaOrResult)
          )

        return parseResultToStandard(result, errorOnWarnings, onWarnings)
      },
      vendor: 'runcheck',
      version: 1,
    },
  }
}

function parseResultToStandard<T>(
  result: RcParseResult<T>,
  errorOnWarnings: boolean,
  onWarnings: ((warnings: string[]) => void) | undefined,
): StandardSchemaV1.Result<T> {
  if (errorOnWarnings && result.ok && result.warnings) {
    return {
      issues: result.warnings.map((warning) => ({
        message: warning,
      })),
    }
  }

  if (result.ok) {
    if (onWarnings && result.warnings) {
      onWarnings(result.warnings)
    }

    return { value: result.value }
  }

  return {
    issues: result.errors.map((error) => ({
      message: error,
    })),
  }
}

/**
 * Converts a Standard Schema V1 to a runcheck type.
 * @param standardSchema - The Standard Schema V1 to convert
 * @param kind - Optional custom kind name for error messages
 * @returns A runcheck type that wraps the standard schema
 * @example
 * ```typescript
 * const rcType = rc_from_standard(someStandardSchema)
 * const result = rcType.parse(input)
 * ```
 */
export function rc_from_standard<T>(
  standardSchema: StandardSchemaV1<any, T>,
  /** use this kind instead of the default one in error messages (standard_schema_${standard.vendor}@${standard.version}) */
  kind?: string,
): RcType<T> {
  const standard = standardSchema['~standard']
  return {
    ...defaultProps,
    _kind_: kind || `standard_schema_${standard.vendor}@${standard.version}`,
    _parse_(input, ctx) {
      return parse(this, input, ctx, () => {
        const result = standard.validate(input)

        if ('value' in result) {
          return { data: result.value, errors: false }
        }

        if ('issues' in result) {
          return {
            data: undefined,
            errors: result.issues.map((issue: { message: string }) =>
              getWarningOrErrorWithPath(ctx, issue.message),
            ),
          }
        }

        return false
      })
    },
  }
}
