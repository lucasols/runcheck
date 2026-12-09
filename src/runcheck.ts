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
  errors_: ErrorWithPath[] | undefined
  objErrShortCircuit_: boolean
  objErrKeyIndex_: number
  strictObj_: boolean
  noWarnings_: boolean
  noLooseArray_: boolean | 'nonRecursive'
  unionErrorLimit_: number
  deferredErrorType_: RcType<any> | undefined
  deferredErrorPathLen_: number
}

/** @internal Sentinel returned by `_parse_` on failure; errors are stored in `ctx.errors_`. */
export const PARSE_FAIL: any = Symbol()

/** @internal */
export const FAST_STRING = 1 << 0
/** @internal */
export const FAST_NUMBER = 1 << 1
/** @internal */
export const FAST_BOOLEAN = 1 << 2
/** @internal */
export const FAST_NULL = 1 << 3
/** @internal */
export const FAST_UNDEFINED = 1 << 4
/** @internal */
export const FAST_ANY = 1 << 5
/** @internal */
export const FAST_DATE = 1 << 6
/** @internal */
export const FAST_LITERAL = 1 << 7
/** @internal */
export const FAST_PURE = 1 << 8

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
    errors_: undefined,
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
  readonly _parse_: (input: unknown, ctx: ParseResultCtx) => T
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
  readonly _literal_set_: Set<unknown> | undefined
  /** @internal */
  readonly _shape_: InternalShapeMarker | undefined
  /** @internal */
  readonly _fast_mask_: number
  /** @internal */
  readonly _obj_meta_: any
}

const getUndefined = () => undefined

function withFallback(this: RcType<any>, fallback: any): RcType<any> {
  const copy = cloneSchema(this)
  copy._fallback_ = fallback === undefined ? getUndefined : fallback
  return copy as unknown as RcType<any>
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

/** @internal */
export function isNullishAllowed(type: RcType<any>, input: unknown): boolean {
  return (
    (input === undefined && (type._optional_ || type._orNullish_)) ||
    (input === null && (type._orNull_ || type._orNullish_))
  )
}

function parseIf<T>(
  type: RcType<T>,
  input: unknown,
  ctx: ParseResultCtx,
  isValid: boolean,
): T {
  if (isValid) return input as T
  if (input === undefined && (type._optional_ || type._orNullish_)) {
    return input as T
  }
  if (input === null && (type._orNull_ || type._orNullish_)) {
    return input as T
  }

  return parseFailure(type, input, ctx, undefined)
}

// Keep fallback, autofix and diagnostic work out of the common success path.
/** @internal */
export function parseFailure<T>(
  type: RcType<T>,
  input: unknown,
  ctx: ParseResultCtx,
  errors: ErrorWithPath[] | undefined,
): T {
  if (!ctx.noWarnings_) {
    const fb = type._fallback_

    if (fb !== undefined) {
      addWarning(
        ctx,
        `Fallback used, errors -> ${getResultErrors(errors, ctx, type, input)}`,
      )

      return isFn(fb) ? fb(input) : fb
    }

    if (type._useAutFix_ && type._autoFix_) {
      const autofixed = type._autoFix_(input)

      if (autofixed) {
        if (!autofixed.safeFix) {
          addWarning(
            ctx,
            `Autofixed from error -> ${getResultErrors(
              errors,
              ctx,
              type,
              input,
            )}`,
          )
        }

        if (autofixed.errors) {
          const formattedErrors: ErrorWithPath[] = []
          for (const error of autofixed.errors) {
            formattedErrors.push(getWarningOrErrorWithPath(ctx, error))
          }

          ctx.errors_ = formattedErrors
          return PARSE_FAIL
        }

        return autofixed.fixed
      }
    }
  }

  ctx.errors_ =
    errors ??
    (ctx.deferredErrorType_ === type &&
    ctx.deferredErrorPathLen_ === ctx.pathLen_ ?
      deferredTypeErrors
    : [getWarningOrErrorWithPath(ctx, getErrorMsg(type, input))])

  return PARSE_FAIL
}

function getResultErrors(
  errors: ErrorWithPath[] | undefined,
  ctx: ParseResultCtx,
  type: RcType<any>,
  input: unknown,
) {
  if (!errors) return getErrorMsg(type, input)

  const path = getPath(ctx)
  return errors.map((err) => err.replace(path, '')).join('; ')
}

function withAutofix(
  this: RcType<any>,
  customAutofix: (input: unknown) => any,
): RcType<any> {
  const copy = cloneSchema(this)
  copy._useAutFix_ = true
  copy._autoFix_ = customAutofix
  return copy as unknown as RcType<any>
}

function where(
  this: RcType<any>,
  predicate: (input: any) => boolean | { error: string },
): RcType<any> {
  // Keep the original parser while reading later modifiers from the derived schema.
  // eslint-disable-next-line @typescript-eslint/no-this-alias
  const schema = this
  const copy = cloneSchema(schema)
  copy._fast_mask_ =
    (schema._optional_ || schema._orNullish_ ? FAST_UNDEFINED : 0) |
    (schema._orNull_ || schema._orNullish_ ? FAST_NULL : 0)
  copy._parse_ = function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input

    const result = schema._parse_(input, ctx)
    if (result === PARSE_FAIL) {
      return parseFailure(this, input, ctx, ctx.errors_)
    }

    const predicateResult = predicate(result)
    if (predicateResult === true) return result

    return parseFailure(this, input, ctx, [
      getWarningOrErrorWithPath(
        ctx,
        `Predicate failed${
          predicateResult === false ?
            ` for type '${this._kind_}'`
          : `: ${predicateResult.error}`
        }`,
      ),
    ])
  }
  return copy as unknown as RcType<any>
}

function optional(this: RcType<any>): RcType<any> {
  const copy = cloneSchema(this)
  copy._optional_ = true
  copy._kind_ = `undefined | ${this._kind_}`
  copy._fast_mask_ |= FAST_UNDEFINED
  return copy as unknown as RcType<any>
}

function getErrorMsg(type: RcType<any>, input: unknown): string {
  return `Type '${normalizedTypeOf(
    input,
    !!type._show_value_in_error_,
  )}' is not assignable to '${type._kind_}'`
}

function orNull(this: RcType<any>): RcType<any> {
  const copy = cloneSchema(this)
  copy._orNull_ = true
  copy._kind_ = `null | ${this._kind_}`
  copy._fast_mask_ |= FAST_NULL
  return copy as unknown as RcType<any>
}

function orNullish(this: RcType<any>): RcType<any> {
  const copy = cloneSchema(this)
  copy._orNullish_ = true
  copy._kind_ = `null | undefined | ${this._kind_}`
  copy._fast_mask_ |= FAST_NULL | FAST_UNDEFINED
  return copy as unknown as RcType<any>
}

/** @internal */
export class RcSchema {
  __rc_type: any = undefined
  _parse_: (input: unknown, ctx: ParseResultCtx) => any
  _kind_: string
  _fallback_: any = undefined
  _optional_ = false
  _orNullish_ = false
  _orNull_ = false
  _useAutFix_ = false
  _is_extend_obj_ = false
  _is_strict_obj_ = false
  _is_object_ = false
  _array_item_type_: RcType<any> | undefined = undefined
  _show_value_in_error_ = false
  _alternative_key_: string | undefined = undefined
  _detailed_obj_shape_: string | undefined = undefined
  _obj_shape_: Record<string, RcType<any>> | undefined = undefined
  _autoFix_: ((input: unknown) => AutoFixResult<any>) | undefined = undefined
  _literal_values_: any[] | undefined = undefined
  _literal_set_: Set<unknown> | undefined = undefined
  _shape_: InternalShapeMarker | undefined = undefined
  _fast_mask_ = 0
  _obj_meta_: any = undefined

  constructor(
    parseFn: (input: unknown, ctx: ParseResultCtx) => any,
    kind: string,
  ) {
    this._parse_ = parseFn
    this._kind_ = kind
  }
}

Object.assign(RcSchema.prototype, {
  withFallback,
  where,
  optional,
  optionalKey: optional,
  orNullish,
  withAutofix,
  orNull,
  default: defaultMethod,
  nullishDefault: nullishDefaultMethod,
  or: orMethod,
  parse: parseMethod,
  parseJson: parseJsonMethod,
})

/** @internal */
export function createSchema(
  parseFn: (input: unknown, ctx: ParseResultCtx) => any,
  kind: string,
): RcSchema {
  return new RcSchema(parseFn, kind)
}

/** @internal */
export function cloneSchema(src: RcBase<any, any>): RcSchema {
  const copy = new RcSchema(src._parse_, src._kind_)
  copy._fallback_ = src._fallback_
  copy._optional_ = src._optional_
  copy._orNullish_ = src._orNullish_
  copy._orNull_ = src._orNull_
  copy._useAutFix_ = src._useAutFix_
  copy._is_extend_obj_ = src._is_extend_obj_
  copy._is_strict_obj_ = src._is_strict_obj_
  copy._is_object_ = src._is_object_
  copy._array_item_type_ = src._array_item_type_
  copy._show_value_in_error_ = src._show_value_in_error_
  copy._alternative_key_ = src._alternative_key_
  copy._detailed_obj_shape_ = src._detailed_obj_shape_
  copy._obj_shape_ = src._obj_shape_
  copy._autoFix_ = src._autoFix_
  copy._literal_values_ = src._literal_values_
  copy._literal_set_ = src._literal_set_
  copy._shape_ = src._shape_
  copy._fast_mask_ = src._fast_mask_
  copy._obj_meta_ = src._obj_meta_
  return copy
}

function createPrimitiveSchema<T>(
  parseFn: (this: RcType<T>, input: unknown, ctx: ParseResultCtx) => T,
  kind: string,
  shape: InternalShapeMarker,
  fastMask: number,
): RcType<T> {
  const s = new RcSchema(parseFn, kind)
  s._shape_ = shape
  s._fast_mask_ = fastMask
  return s as unknown as RcType<T>
}

/** Equivalent to ts type: `undefined`. */
export const rc_undefined: RcType<undefined> = createPrimitiveSchema(
  function (input, ctx) {
    if (input === undefined) return input
    return parseIf(this, input, ctx, false)
  },
  'undefined',
  'undefined',
  FAST_UNDEFINED | FAST_PURE,
)

/** Equivalent to ts type: `null`. */
export const rc_null: RcType<null> = createPrimitiveSchema(
  function (input, ctx) {
    if (input === null) return input
    return parseIf(this, input, ctx, false)
  },
  'null',
  'null',
  FAST_NULL | FAST_PURE,
)

/** Equivalent to ts type: `any`. */
export const rc_any: RcType<any> = createPrimitiveSchema(
  function (input) {
    return input
  },
  'any',
  'any',
  FAST_ANY | FAST_NULL | FAST_UNDEFINED | FAST_PURE,
)

/** Equivalent to ts type: `unknown`. */
export const rc_unknown: RcType<unknown> = createPrimitiveSchema(
  function (input) {
    return input
  },
  'unknown',
  'unknown',
  FAST_ANY | FAST_NULL | FAST_UNDEFINED | FAST_PURE,
)

/** Equivalent to ts type: `boolean`. */
export const rc_boolean: RcType<boolean> = createPrimitiveSchema(
  function (input, ctx) {
    if (typeof input === 'boolean') return input
    return parseIf(this, input, ctx, false)
  },
  'boolean',
  'boolean',
  FAST_BOOLEAN | FAST_PURE,
)

/** Equivalent to ts type: `string`. */
export const rc_string: RcType<string> = createPrimitiveSchema(
  function (input, ctx) {
    if (typeof input === 'string') return input
    return parseIf(this, input, ctx, false)
  },
  'string',
  'string',
  FAST_STRING | FAST_PURE,
)

/** Equivalent to ts type: `number`. Excludes `NaN`. */
export const rc_number: RcType<number> = createPrimitiveSchema(
  function (input, ctx) {
    if (typeof input === 'number' && !Number.isNaN(input)) return input
    return parseIf(this, input, ctx, false)
  },
  'number',
  'number',
  FAST_NUMBER | FAST_PURE,
)

/**
 * Equivalent to ts type: `number`. Excludes `NaN`. Coerces finite numeric
 * `string` inputs without warnings, unlike autofix.
 */
export const rc_coerce_number: RcType<number> = createPrimitiveSchema(
  function (input, ctx) {
    if (typeof input === 'number') {
      if (!Number.isNaN(input)) return input
      return parseFailure(this, input, ctx, undefined)
    }
    if (isNullishAllowed(this, input)) return input as any
    if (typeof input === 'string' && input.trim() !== '') {
      const coerced = Number(input)
      if (Number.isFinite(coerced)) return coerced
    }
    return parseFailure(this, input, ctx, undefined)
  },
  'number_or_numeric_string',
  { kind: 'coerce', target: 'number' },
  FAST_NUMBER,
)

/**
 * Equivalent to ts type: `string`. Coerces `number` inputs (excluding `NaN`)
 * without warnings, unlike autofix.
 */
export const rc_coerce_string: RcType<string> = createPrimitiveSchema(
  function (input, ctx) {
    if (typeof input === 'string') return input
    if (typeof input === 'number' && !Number.isNaN(input)) return String(input)
    if (isNullishAllowed(this, input)) return input as any
    return parseFailure(this, input, ctx, undefined)
  },
  'string_or_number',
  { kind: 'coerce', target: 'string' },
  FAST_STRING,
)

/**
 * Equivalent to ts type: `boolean`. Coerces `0 | 1 | 'true' | 'false'` inputs
 * without warnings, unlike autofix.
 */
export const rc_coerce_boolean: RcType<boolean> = createPrimitiveSchema(
  function (input, ctx) {
    if (typeof input === 'boolean') return input
    if (input === 0 || input === 1) return input === 1
    if (input === 'true' || input === 'false') return input === 'true'
    if (isNullishAllowed(this, input)) return input as any
    return parseFailure(this, input, ctx, undefined)
  },
  'boolean_or_boolean_like',
  { kind: 'coerce', target: 'boolean' },
  FAST_BOOLEAN,
)

/**
 * Equivalent to ts type: `Date`. Coerces date `string` or epoch `number`
 * inputs (following `new Date()` parsing rules) without warnings, unlike
 * autofix. Excludes invalid dates.
 */
export const rc_coerce_date: RcType<Date> = createPrimitiveSchema(
  function (input, ctx) {
    if (input instanceof Date) {
      if (!Number.isNaN(input.getTime())) return input
      return parseFailure(this, input, ctx, undefined)
    }
    if (isNullishAllowed(this, input)) return input as any
    if (
      (typeof input === 'string' && input.trim() !== '') ||
      typeof input === 'number'
    ) {
      const coerced = new Date(input)
      if (!Number.isNaN(coerced.getTime())) return coerced
    }
    return parseFailure(this, input, ctx, undefined)
  },
  'date_or_date_like',
  { kind: 'coerce', target: 'date' },
  FAST_DATE,
)

/** Equivalent to ts type: `Date`. Excludes invalid dates. */
export const rc_date: RcType<Date> = createPrimitiveSchema(
  function (input, ctx) {
    if (
      typeof input === 'object' &&
      input instanceof Date &&
      !Number.isNaN(input.getTime())
    ) {
      return input
    }
    return parseIf(this, input, ctx, false)
  },
  'date',
  'date',
  FAST_DATE | FAST_PURE,
)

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
  return new RcSchema(
    function (this: RcType<any>, input, ctx) {
      return parseIf(this, input, ctx, input instanceof classToCheck)
    },
    `instanceof_${classToCheck.name || 'AnonymousClass'}`,
  ) as unknown as RcType<InstanceType<T>>
}

type LiteralType = string | number | boolean

function parseLiteral(
  this: RcType<LiteralType>,
  input: unknown,
  ctx: ParseResultCtx,
): LiteralType {
  const set = this._literal_set_
  const valid =
    set !== undefined ? set.has(input) : isOneOf(this._literal_values_!, input)
  return parseIf(this, input, ctx, valid)
}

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

  let kind: string
  if (literals.length === 1) {
    const lit = literals[0]
    kind = `${typeof lit}(${lit})`
  } else {
    kind = ''
    for (let i = 0; i < literals.length; i++) {
      const lit = literals[i]
      if (i !== 0) kind += ' | '
      kind += `${typeof lit}(${lit})`
    }
  }

  const type = new RcSchema(parseLiteral, kind)
  type._show_value_in_error_ = true
  type._literal_values_ = literals
  type._literal_set_ = literals.length >= 6 ? new Set(literals) : undefined
  type._shape_ = { kind: 'literal', values: literals }
  type._fast_mask_ = FAST_LITERAL | FAST_PURE

  return type as unknown as RcType<LiteralType>
}

/**
 * Get the values of a literal type.
 * @param type - The literal type to get the values of
 * @returns The values of the literal type
 */
export function rc_get_literal_values<T>(type: RcType<T>): T[] {
  if (
    !type._literal_values_ ||
    typeof type._shape_ !== 'object' ||
    type._shape_.kind !== 'literal'
  ) {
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
  const s = new RcSchema(
    function (this: RcType<any>, input, ctx) {
      return parseIf(
        this,
        input,
        ctx,
        typeof input === 'string' && input.startsWith(prefix),
      )
    },
    `\`${prefix}\${string}\``,
  )
  s._show_value_in_error_ = true
  s._shape_ = 'string'
  return s as unknown as RcType<`${P}${string}`>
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
  const s = new RcSchema(
    function (this: RcType<any>, input, ctx) {
      return parseIf(
        this,
        input,
        ctx,
        typeof input === 'string' && input.endsWith(suffix),
      )
    },
    `\`\${string}${suffix}\``,
  )
  s._show_value_in_error_ = true
  s._shape_ = 'string'
  return s as unknown as RcType<`${string}${S}`>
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
  const s = new RcSchema(
    function (this: RcType<any>, input, ctx) {
      return parseIf(
        this,
        input,
        ctx,
        typeof input === 'string' && input.includes(substring),
      )
    },
    `\`\${string}${substring}\${string}\``,
  )
  s._show_value_in_error_ = true
  s._shape_ = 'string'
  return s as unknown as RcType<`${string}${S}${string}`>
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

const unionMemberPaths: PathLabel[] = []

function getUnionMemberPath(index: number): PathLabel {
  let label = unionMemberPaths[index]
  if (!label) {
    label = pathLabel(`|union ${index + 1}|`)
    unionMemberPaths[index] = label
  }
  return label
}

function finalizeUnionFailure(
  schema: RcType<any>,
  types: readonly RcType<any>[],
  input: unknown,
  ctx: ParseResultCtx,
  canUseCompactErrors: boolean,
  reportAll: boolean,
  memberErrors: (ErrorWithPath[] | number)[] | undefined,
  deeperErrors: ErrorWithPath[] | undefined,
) {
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
            `$${basePath}${getUnionMemberPath(index).label_}: ${getErrorMsg(type, input)}`)
      )
    })
  ) {
    return parseFailure(schema, input, ctx, undefined)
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
        `$${basePath}${getUnionMemberPath(memberError).label_}: ${getErrorMsg(types[memberError]!, input)}` as ErrorWithPath,
      )
    } else {
      for (let j = 0; j < memberError.length; j++) {
        errors.push(memberError[j]!)
      }
    }
  }

  if (memberErrorsCount > ctx.unionErrorLimit_) {
    errors.push(
      getWarningOrErrorWithPath(ctx, 'not matches any other union member'),
    )
  }

  // A parent union must preserve this failure beyond its shallow limit.
  if (deeperErrors) ctx.objErrKeyIndex_ = 1

  return parseFailure(
    schema,
    input,
    ctx,
    !reportAll && errors.length > 1 ?
      collapseUnionPropertyErrors(errors, basePath)
    : errors,
  )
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
  let fastMask = 0
  let unionLiterals: unknown[] | undefined
  let unionLiteralSet: Set<unknown> | undefined
  let firstSlowIndex = 0
  let stillPurePrefix = true

  for (let i = 0; i < types.length; i++) {
    const type = types[i]!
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

    if (stillPurePrefix) {
      const m = type._fast_mask_
      if (m !== 0) {
        fastMask |= m & ~FAST_PURE
        if ((m & FAST_LITERAL) !== 0 && type._literal_values_) {
          if (!unionLiterals) {
            unionLiterals = type._literal_values_
            unionLiteralSet = type._literal_set_
          } else {
            unionLiterals = [...unionLiterals, ...type._literal_values_]
            unionLiteralSet =
              unionLiterals.length >= 6 ? new Set(unionLiterals) : undefined
          }
        }
      }
      if (
        (m & FAST_PURE) !== 0 &&
        type._fallback_ === undefined &&
        !type._useAutFix_
      ) {
        firstSlowIndex = i + 1
      } else {
        stillPurePrefix = false
      }
    }
  }

  const isAllPure = stillPurePrefix
  if (isAllPure) {
    fastMask |= FAST_PURE
  }

  const schema = new RcSchema(function (this: RcType<any>, input, ctx) {
    const m = this._fast_mask_
    if (
      m !== 0 &&
      passesFastMask(m, this._literal_values_, this._literal_set_, input)
    ) {
      return input
    }

    const reportAll = ctx.unionErrorLimit_ === Infinity

    if (isAllPure && !reportAll && canUseCompactErrors) {
      return parseFailure(this, input, ctx, undefined)
    }

    const startIdx = reportAll ? 0 : firstSlowIndex
    const baseLen = ctx.pathLen_
    let memberErrors: (ErrorWithPath[] | number)[] | undefined
    let deeperErrors: ErrorWithPath[] | undefined
    const parentShortCircuit = ctx.objErrShortCircuit_
    const parentKeyIndex = ctx.objErrKeyIndex_
    const warningsLength = ctx.warnings_.length
    const parentDeferredType = ctx.deferredErrorType_
    const parentDeferredPathLen = ctx.deferredErrorPathLen_
    ctx.objErrShortCircuit_ = parentShortCircuit || !reportAll

    for (let i = startIdx; i < types.length; i++) {
      const type = types[i]!
      ctx.pathSegs_[baseLen] = getUnionMemberPath(i)
      ctx.pathLen_ = baseLen + 1
      ctx.deferredErrorType_ = type
      ctx.deferredErrorPathLen_ = baseLen + 1
      ctx.objErrKeyIndex_ = 0

      const parsed = type._parse_(input, ctx)
      const errorKeyIndex = ctx.objErrKeyIndex_

      ctx.pathLen_ = baseLen
      ctx.objErrKeyIndex_ = parentKeyIndex

      if (parsed !== PARSE_FAIL) {
        ctx.objErrShortCircuit_ = parentShortCircuit
        ctx.deferredErrorType_ = parentDeferredType
        ctx.deferredErrorPathLen_ = parentDeferredPathLen
        return parsed
      }

      if (ctx.warnings_.length !== warningsLength) {
        ctx.warnings_.length = warningsLength
      }
      if (type._is_object_ && errorKeyIndex > 0 && !reportAll) {
        deeperErrors ??= []
        const subErrors = ctx.errors_!
        for (let j = 0; j < subErrors.length; j++) {
          deeperErrors.push(subErrors[j]!)
        }
      } else {
        if (!memberErrors) {
          memberErrors = []
          for (let k = 0; k < startIdx; k++) {
            memberErrors.push(k)
          }
        }
        memberErrors.push(
          ctx.errors_ === deferredTypeErrors ? i : ctx.errors_!,
        )
      }
    }

    ctx.objErrShortCircuit_ = parentShortCircuit
    ctx.deferredErrorType_ = parentDeferredType
    ctx.deferredErrorPathLen_ = parentDeferredPathLen

    if (startIdx > 0 && !memberErrors) {
      memberErrors = []
      for (let k = 0; k < startIdx; k++) {
        memberErrors.push(k)
      }
    }

    return finalizeUnionFailure(
      this,
      types,
      input,
      ctx,
      canUseCompactErrors,
      reportAll,
      memberErrors,
      deeperErrors,
    )
  }, kind)

  schema._is_object_ = allIsObject
  schema._shape_ = { kind: 'union', types }
  schema._fast_mask_ = fastMask
  schema._literal_values_ = unionLiterals
  schema._literal_set_ = unionLiteralSet

  return schema as unknown as RcType<RcInferType<T[number]>>
}

type NotUndefined<T> = Exclude<T, undefined>

/** Generate a schema with valid fallback value for undefined inputs */
/** Provides default value for `undefined` inputs. */
export function rc_default<T>(
  schema: RcType<T>,
  defaultValue: NotUndefined<T> | (() => NotUndefined<T>),
): RcType<NotUndefined<T>> {
  const isDefaultFn = typeof defaultValue === 'function'
  const copy = cloneSchema(schema)
  copy._optional_ = false
  copy._orNullish_ = false
  copy._orNull_ = false
  copy._fast_mask_ =
    schema._fast_mask_ & ~(FAST_UNDEFINED | FAST_ANY | FAST_PURE)
  copy._kind_ = `${schema._kind_}_default`
  copy._parse_ = function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input
    if (input === undefined) {
      return isDefaultFn ? (defaultValue as () => NotUndefined<T>)() : defaultValue
    }

    const parsed = schema._parse_(input, ctx)
    if (parsed !== PARSE_FAIL) {
      if (parsed === undefined) {
        return isDefaultFn ? (defaultValue as () => NotUndefined<T>)() : defaultValue
      }
      return parsed
    }

    return parseFailure(this, input, ctx, ctx.errors_)
  }

  return copy as unknown as RcType<NotUndefined<T>>
}

type NotNullish<T> = Exclude<T, null | undefined>

/** Provides default value for `null | undefined` inputs. */
export function rc_nullish_default<T>(
  schema: RcType<T>,
  defaultValue: NotNullish<T> | (() => NotNullish<T>),
): RcType<NotNullish<T>> {
  const isDefaultFn = typeof defaultValue === 'function'
  const copy = cloneSchema(schema)
  copy._optional_ = false
  copy._orNullish_ = false
  copy._orNull_ = false
  copy._fast_mask_ =
    schema._fast_mask_ & ~(FAST_UNDEFINED | FAST_NULL | FAST_ANY | FAST_PURE)
  copy._kind_ = `${schema._kind_}_nullish_default`
  copy._parse_ = function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input
    if (input === null || input === undefined) {
      return isDefaultFn ? (defaultValue as () => NotNullish<T>)() : defaultValue
    }

    const parsed = schema._parse_(input, ctx)
    if (parsed !== PARSE_FAIL) {
      if (parsed === null || parsed === undefined) {
        return isDefaultFn ? (defaultValue as () => NotNullish<T>)() : defaultValue
      }
      return parsed
    }

    return parseFailure(this, input, ctx, ctx.errors_)
  }

  return copy as unknown as RcType<NotNullish<T>>
}

/** returns a fallback in case of wrong inputs without adding a warning */
/** Provides fallback value for invalid inputs without warnings. */
export function rc_safe_fallback<T>(
  schema: RcType<T>,
  fallback: NoInfer<T> | (() => NoInfer<T>),
): RcType<T> {
  const isFallbackFn = typeof fallback === 'function'
  const copy = cloneSchema(schema)
  copy._fast_mask_ = schema._fast_mask_ & ~FAST_PURE
  copy._parse_ = function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input
    const parsed = schema._parse_(input, ctx)
    if (parsed !== PARSE_FAIL) return parsed
    return isFallbackFn ? (fallback as () => T)() : fallback
  }

  return copy as unknown as RcType<T>
}

/** @internal */
export const hasOwn = Object.prototype.hasOwnProperty

/** Validates `Record<string, T>`. Supports key validation and loose checking. */
export function rc_record<V>(
  valueType: RcType<V>,
  {
    checkKey,
    looseCheck,
  }: { checkKey?: (key: string) => boolean; looseCheck?: boolean } = {},
): RcType<Record<string, V>> {
  const valFastMask = valueType._fast_mask_
  const valLiterals = valueType._literal_values_
  const valLiteralSet = valueType._literal_set_
  const isAnyValue = (valFastMask & FAST_ANY) !== 0
  const isPureFastValue = (valFastMask & FAST_PURE) !== 0

  const schema = new RcSchema(function (this: RcType<any>, inputObj, ctx) {
    if (!isObject(inputObj)) {
      if (isNullishAllowed(this, inputObj)) return inputObj
      return parseFailure(this, inputObj, ctx, undefined)
    }

    const proto = Object.getPrototypeOf(inputObj)
    const isPlain = proto === Object.prototype || proto === null

    if (isPlain && !checkKey && isAnyValue) {
      return { ...inputObj }
    }

    const parentLen = ctx.pathLen_
    let resultErrors: ErrorWithPath[] | undefined

    if (isPureFastValue && isPlain) {
      let resultObj: Record<string, V> | undefined
      for (const key in inputObj) {
        if (checkKey && !checkKey(key)) {
          ctx.pathSegs_[parentLen] = key
          ctx.pathLen_ = parentLen + 1
          ;(resultErrors ??= []).push(
            getWarningOrErrorWithPath(ctx, `Key '${key}' is not allowed`),
          )
          if (looseCheck) {
            resultObj ??= { ...inputObj }
            delete resultObj[key]
          }
          continue
        }

        const inputValue = inputObj[key]
        if (passesFastMask(valFastMask, valLiterals, valLiteralSet, inputValue)) {
          continue
        }

        ctx.pathSegs_[parentLen] = key
        ctx.pathLen_ = parentLen + 1
        const parsed = valueType._parse_(inputValue, ctx)
        if (parsed !== PARSE_FAIL) {
          if (parsed !== inputValue) {
            resultObj ??= { ...inputObj }
            resultObj[key] = parsed
          }
        } else {
          const subErrors = ctx.errors_!
          resultErrors ??= []
          for (let j = 0; j < subErrors.length; j++) {
            resultErrors.push(subErrors[j]!)
          }
          if (looseCheck) {
            resultObj ??= { ...inputObj }
            delete resultObj[key]
          } else if (ctx.objErrShortCircuit_) {
            break
          }
        }
      }

      ctx.pathLen_ = parentLen
      if (resultErrors) {
        if (looseCheck) {
          addWarnings(ctx, resultErrors)
        } else {
          return parseFailure(this, inputObj, ctx, resultErrors)
        }
      }
      return resultObj ?? { ...inputObj }
    }

    const resultObj: Record<string, V> = {}
    const keys = isPlain ? undefined : Object.keys(inputObj)
    const keyCount = keys ? keys.length : 0

    if (keys) {
      for (let i = 0; i < keyCount; i++) {
        const key = keys[i]!
        if (checkKey && !checkKey(key)) {
          ctx.pathSegs_[parentLen] = key
          ctx.pathLen_ = parentLen + 1
          ;(resultErrors ??= []).push(
            getWarningOrErrorWithPath(ctx, `Key '${key}' is not allowed`),
          )
          continue
        }

        const inputValue = inputObj[key]
        ctx.pathSegs_[parentLen] = key
        ctx.pathLen_ = parentLen + 1
        const parsed = valueType._parse_(inputValue, ctx)
        if (parsed !== PARSE_FAIL) {
          resultObj[key] = parsed
        } else {
          const subErrors = ctx.errors_!
          resultErrors ??= []
          for (let j = 0; j < subErrors.length; j++) {
            resultErrors.push(subErrors[j]!)
          }
          if (!looseCheck && ctx.objErrShortCircuit_) break
        }
      }
    } else {
      for (const key in inputObj) {
        if (checkKey && !checkKey(key)) {
          ctx.pathSegs_[parentLen] = key
          ctx.pathLen_ = parentLen + 1
          ;(resultErrors ??= []).push(
            getWarningOrErrorWithPath(ctx, `Key '${key}' is not allowed`),
          )
          continue
        }

        const inputValue = inputObj[key]
        if (
          valFastMask !== 0 &&
          passesFastMask(valFastMask, valLiterals, valLiteralSet, inputValue)
        ) {
          resultObj[key] = inputValue
          continue
        }

        ctx.pathSegs_[parentLen] = key
        ctx.pathLen_ = parentLen + 1
        const parsed = valueType._parse_(inputValue, ctx)
        if (parsed !== PARSE_FAIL) {
          resultObj[key] = parsed
        } else {
          const subErrors = ctx.errors_!
          resultErrors ??= []
          for (let j = 0; j < subErrors.length; j++) {
            resultErrors.push(subErrors[j]!)
          }
          if (!looseCheck && ctx.objErrShortCircuit_) break
        }
      }
    }

    ctx.pathLen_ = parentLen

    if (resultErrors) {
      if (looseCheck) {
        addWarnings(ctx, resultErrors)
      } else {
        return parseFailure(this, inputObj, ctx, resultErrors)
      }
    }

    return resultObj
  }, `record<string, ${valueType._kind_}>`)

  schema._is_object_ = true
  schema._shape_ = { kind: 'record', valueType }

  return schema as unknown as RcType<Record<string, V>>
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

function flushLooseArrayErrors(
  ctx: ParseResultCtx,
  looseErrors: [err: ErrorWithPath[], path: string][],
) {
  const adjustedLooseErrors: ErrorWithPath[] = []

  for (let i = 0; i < looseErrors.length; i++) {
    const [errors, path] = looseErrors[i]!
    for (let j = 0; j < errors.length; j++) {
      let itemError = errors[j]!.slice(path.length + 1)

      if (itemError.startsWith(': ')) {
        itemError = itemError.slice(2)
      }

      if (itemError.startsWith('.') || itemError.startsWith('[')) {
        itemError = `#${itemError}`
      }

      adjustedLooseErrors.push(
        `$${path}: Rejected, error -> ${itemError}` as ErrorWithPath,
      )
    }
  }
  addWarnings(ctx, adjustedLooseErrors)
}

function makeUniqueError(
  ctx: ParseResultCtx,
  parentLen: number,
  index: number,
  type: RcType<any>,
  uniqueKey: string | undefined,
  uniqueFn: ((parsedItem: any) => any) | undefined,
  uniqueValueToCheck: unknown,
): ErrorWithPath[] {
  ctx.pathSegs_[parentLen] = index
  ctx.pathLen_ = parentLen + 1

  if (uniqueKey !== undefined) {
    ctx.pathSegs_[parentLen + 1] = pathLabel(`.${uniqueKey}`)
    ctx.pathLen_ = parentLen + 2
  }

  return [
    getWarningOrErrorWithPath(
      ctx,
      uniqueKey !== undefined ?
        `Type '${type._obj_shape_?.[uniqueKey]?._kind_}' with value "${uniqueValueToCheck}" is not unique`
      : uniqueFn ?
        `Type '${type._kind_}' unique fn return with value "${uniqueValueToCheck}" is not unique`
      : `${type._kind_} value is not unique`,
    ),
  ]
}

function checkArrayLengthBounds(
  schema: RcType<any[]>,
  input: unknown[],
  arrayResult: any[],
  writeIdx: number,
  ctx: ParseResultCtx,
  useLooseMode: boolean,
  minLength: number | undefined,
  maxLength: number | undefined,
) {
  if (minLength !== undefined && writeIdx < minLength) {
    const error = getWarningOrErrorWithPath(
      ctx,
      `Array length must be at least ${minLength} (got ${writeIdx})`,
    )
    if (useLooseMode) {
      ctx.warnings_.push(error)
    } else {
      return parseFailure(schema, input, ctx, [error])
    }
  }
  if (maxLength !== undefined && writeIdx > maxLength) {
    const error = getWarningOrErrorWithPath(
      ctx,
      `Array length must be at most ${maxLength} (got ${writeIdx})`,
    )
    if (useLooseMode) {
      ctx.warnings_.push(error)
    } else {
      return parseFailure(schema, input, ctx, [error])
    }
  }
  return arrayResult
}

function createArraySchema<T extends RcType<any>>(
  type: T,
  loose: boolean,
  options: ArrayItemsOptions | undefined,
): RcType<RcInferType<T>[]> {
  const itemFastMask = type._fast_mask_
  const itemLiterals = type._literal_values_
  const itemLiteralSet = type._literal_set_
  const unique = options?.unique
  const hasUnique = unique !== undefined && unique !== false
  const uniqueKey = typeof unique === 'string' ? unique : undefined
  const uniqueFn = typeof unique === 'function' ? unique : undefined
  const filter = options?.filter
  const minLength = options?.minLength
  const maxLength = options?.maxLength
  const hasLengthBounds = minLength !== undefined || maxLength !== undefined
  const isSimple = !hasUnique && !filter && !hasLengthBounds

  let parseFn: (this: RcType<any[]>, input: unknown, ctx: ParseResultCtx) => any

  if (!loose && isSimple) {
    if (itemFastMask === (FAST_STRING | FAST_PURE)) {
      parseFn = function (this: RcType<any[]>, input, ctx) {
        if (!Array.isArray(input)) return parseIf(this, input, ctx, false)
        const len = input.length
        if (len === 0) return input
        const arrayResult = new Array<any>(len)
        const parentLen = ctx.pathLen_
        for (let i = 0; i < len; i++) {
          const item = input[i]
          if (typeof item === 'string') {
            arrayResult[i] = item
            continue
          }
          ctx.pathSegs_[parentLen] = i
          ctx.pathLen_ = parentLen + 1
          const parsed = type._parse_(item, ctx)
          if (parsed === PARSE_FAIL) {
            ctx.pathLen_ = parentLen
            return parseFailure(this, input, ctx, ctx.errors_)
          }
          arrayResult[i] = parsed
        }
        ctx.pathLen_ = parentLen
        return arrayResult
      }
    } else if (itemFastMask === (FAST_NUMBER | FAST_PURE)) {
      parseFn = function (this: RcType<any[]>, input, ctx) {
        if (!Array.isArray(input)) return parseIf(this, input, ctx, false)
        const len = input.length
        if (len === 0) return input
        const arrayResult = new Array<any>(len)
        const parentLen = ctx.pathLen_
        for (let i = 0; i < len; i++) {
          const item = input[i]
          if (typeof item === 'number' && !Number.isNaN(item)) {
            arrayResult[i] = item
            continue
          }
          ctx.pathSegs_[parentLen] = i
          ctx.pathLen_ = parentLen + 1
          const parsed = type._parse_(item, ctx)
          if (parsed === PARSE_FAIL) {
            ctx.pathLen_ = parentLen
            return parseFailure(this, input, ctx, ctx.errors_)
          }
          arrayResult[i] = parsed
        }
        ctx.pathLen_ = parentLen
        return arrayResult
      }
    } else if (itemFastMask !== 0) {
      parseFn = function (this: RcType<any[]>, input, ctx) {
        if (!Array.isArray(input)) return parseIf(this, input, ctx, false)
        const len = input.length
        if (len === 0) return input
        const arrayResult = new Array<any>(len)
        const parentLen = ctx.pathLen_
        const parentDisableLooseArray = ctx.noLooseArray_
        if (parentDisableLooseArray === 'nonRecursive') {
          ctx.noLooseArray_ = false
        }
        for (let i = 0; i < len; i++) {
          const item = input[i]
          if (passesFastMask(itemFastMask, itemLiterals, itemLiteralSet, item)) {
            arrayResult[i] = item
            continue
          }
          ctx.pathSegs_[parentLen] = i
          ctx.pathLen_ = parentLen + 1
          const parsed = type._parse_(item, ctx)
          if (parsed === PARSE_FAIL) {
            ctx.pathLen_ = parentLen
            ctx.noLooseArray_ = parentDisableLooseArray
            return parseFailure(this, input, ctx, ctx.errors_)
          }
          arrayResult[i] = parsed
        }
        ctx.pathLen_ = parentLen
        ctx.noLooseArray_ = parentDisableLooseArray
        return arrayResult
      }
    } else {
      parseFn = function (this: RcType<any[]>, input, ctx) {
        if (!Array.isArray(input)) return parseIf(this, input, ctx, false)
        const len = input.length
        if (len === 0) return input
        const arrayResult = new Array<any>(len)
        const parentLen = ctx.pathLen_
        const parentDisableLooseArray = ctx.noLooseArray_
        if (parentDisableLooseArray === 'nonRecursive') {
          ctx.noLooseArray_ = false
        }
        for (let i = 0; i < len; i++) {
          ctx.pathSegs_[parentLen] = i
          ctx.pathLen_ = parentLen + 1
          const parsed = type._parse_(input[i], ctx)
          if (parsed === PARSE_FAIL) {
            ctx.pathLen_ = parentLen
            ctx.noLooseArray_ = parentDisableLooseArray
            return parseFailure(this, input, ctx, ctx.errors_)
          }
          arrayResult[i] = parsed
        }
        ctx.pathLen_ = parentLen
        ctx.noLooseArray_ = parentDisableLooseArray
        return arrayResult
      }
    }
  } else if (isSimple) {
    // Simple loose array (no unique, filter, or length bounds)
    parseFn = function (this: RcType<any[]>, input, ctx) {
      if (!Array.isArray(input)) return parseIf(this, input, ctx, false)
      const len = input.length
      if (len === 0) return input

      const parentLen = ctx.pathLen_
      const parentDisableLooseArray = ctx.noLooseArray_
      const useLooseMode = !ctx.noWarnings_ && !parentDisableLooseArray
      if (parentDisableLooseArray === 'nonRecursive') {
        ctx.noLooseArray_ = false
      }

      const arrayResult = new Array<any>(len)
      let writeIdx = 0
      let looseErrors: [err: ErrorWithPath[], path: string][] | undefined

      for (let i = 0; i < len; i++) {
        const item = input[i]
        if (
          itemFastMask !== 0 &&
          passesFastMask(itemFastMask, itemLiterals, itemLiteralSet, item)
        ) {
          arrayResult[writeIdx++] = item
          continue
        }

        ctx.pathSegs_[parentLen] = i
        ctx.pathLen_ = parentLen + 1
        const parsed = type._parse_(item, ctx)

        if (parsed !== PARSE_FAIL) {
          arrayResult[writeIdx++] = parsed
        } else if (!useLooseMode) {
          ctx.pathLen_ = parentLen
          ctx.noLooseArray_ = parentDisableLooseArray
          return parseFailure(this, input, ctx, ctx.errors_)
        } else {
          ctx.pathSegs_[parentLen] = i
          ctx.pathLen_ = parentLen + 1
          ;(looseErrors ??= []).push([ctx.errors_!, getPath(ctx)])
        }
      }

      if (writeIdx !== len) {
        arrayResult.length = writeIdx
      }

      if (looseErrors) {
        flushLooseArrayErrors(ctx, looseErrors)
      }

      ctx.pathLen_ = parentLen
      ctx.noLooseArray_ = parentDisableLooseArray
      return arrayResult
    }
  } else {
    parseFn = function (this: RcType<any[]>, input, ctx) {
      if (!Array.isArray(input)) return parseIf(this, input, ctx, false)
      const len = input.length
      if (len === 0 && !minLength) return input

      const parentLen = ctx.pathLen_
      const parentDisableLooseArray = ctx.noLooseArray_
      const useLooseMode = loose && !ctx.noWarnings_ && !parentDisableLooseArray
      if (parentDisableLooseArray === 'nonRecursive') {
        ctx.noLooseArray_ = false
      }

      const arrayResult = new Array<any>(len)
      let writeIdx = 0
      let looseErrors: [err: ErrorWithPath[], path: string][] | undefined
      const uniqueValues = hasUnique ? new Set<any>() : undefined

      for (let i = 0; i < len; i++) {
        const item = input[i]

        if (filter) {
          ctx.pathSegs_[parentLen] = i
          ctx.pathLen_ = parentLen + 1
          const filterResult = filter(item, ctx)

          if (typeof filterResult === 'boolean') {
            if (!filterResult) continue
          } else {
            if (!useLooseMode) {
              ctx.pathLen_ = parentLen
              ctx.noLooseArray_ = parentDisableLooseArray
              return parseFailure(this, input, ctx, filterResult.errors)
            }
            ctx.pathSegs_[parentLen] = i
            ctx.pathLen_ = parentLen + 1
            ;(looseErrors ??= []).push([filterResult.errors, getPath(ctx)])
            continue
          }
        }

        let parsed: any
        if (
          itemFastMask !== 0 &&
          passesFastMask(itemFastMask, itemLiterals, itemLiteralSet, item)
        ) {
          parsed = item
        } else {
          ctx.pathSegs_[parentLen] = i
          ctx.pathLen_ = parentLen + 1
          parsed = type._parse_(item, ctx)
        }

        if (parsed !== PARSE_FAIL && uniqueValues !== undefined) {
          const uniqueValueToCheck =
            uniqueKey !== undefined ?
              (parsed as Record<string, unknown>)[uniqueKey]
            : uniqueFn ? uniqueFn(parsed)
            : parsed

          if (uniqueValues.has(uniqueValueToCheck)) {
            ctx.errors_ = makeUniqueError(
              ctx,
              parentLen,
              i,
              type,
              uniqueKey,
              uniqueFn,
              uniqueValueToCheck,
            )
            parsed = PARSE_FAIL
          } else {
            uniqueValues.add(uniqueValueToCheck)
          }
        }

        if (parsed !== PARSE_FAIL) {
          arrayResult[writeIdx++] = parsed
        } else if (!useLooseMode) {
          ctx.pathLen_ = parentLen
          ctx.noLooseArray_ = parentDisableLooseArray
          return parseFailure(this, input, ctx, ctx.errors_)
        } else {
          ctx.pathSegs_[parentLen] = i
          ctx.pathLen_ = parentLen + 1
          ;(looseErrors ??= []).push([ctx.errors_!, getPath(ctx)])
        }
      }

      if (writeIdx !== len) {
        arrayResult.length = writeIdx
      }

      if (looseErrors) {
        flushLooseArrayErrors(ctx, looseErrors)
      }

      ctx.pathLen_ = parentLen
      ctx.noLooseArray_ = parentDisableLooseArray

      if (hasLengthBounds) {
        return checkArrayLengthBounds(
          this,
          input,
          arrayResult,
          writeIdx,
          ctx,
          useLooseMode,
          minLength,
          maxLength,
        )
      }

      return arrayResult
    }
  }

  const schema = new RcSchema(parseFn, `${type._kind_}[]`)
  schema._array_item_type_ = type

  return schema as unknown as RcType<RcInferType<T>[]>
}

function isOneOf(values: readonly unknown[], input: unknown): boolean {
  for (let i = 0; i < values.length; i++) {
    if (values[i] === input) return true
  }

  return false
}

/** @internal */
export function passesFastMaskSlow(
  mask: number,
  literals: readonly unknown[] | undefined,
  literalSet: Set<unknown> | undefined,
  input: unknown,
): boolean {
  if ((mask & FAST_ANY) !== 0) return true
  if ((mask & FAST_LITERAL) !== 0) {
    if (literalSet !== undefined) {
      if (literalSet.has(input)) return true
    } else if (literals !== undefined && isOneOf(literals, input)) {
      return true
    }
  }
  if (
    (mask & FAST_DATE) !== 0 &&
    input instanceof Date &&
    !Number.isNaN(input.getTime())
  ) {
    return true
  }
  return false
}

/** @internal */
export function passesFastMask(
  mask: number,
  literals: readonly unknown[] | undefined,
  literalSet: Set<unknown> | undefined,
  input: unknown,
): boolean {
  if (input === undefined) return (mask & FAST_UNDEFINED) !== 0
  if (input === null) return (mask & FAST_NULL) !== 0
  if ((mask & FAST_STRING) !== 0 && typeof input === 'string') return true
  if (
    (mask & FAST_NUMBER) !== 0 &&
    typeof input === 'number' &&
    !Number.isNaN(input)
  ) {
    return true
  }
  if ((mask & FAST_BOOLEAN) !== 0 && typeof input === 'boolean') return true
  return (
    (mask & 224) !== 0 &&
    passesFastMaskSlow(mask, literals, literalSet, input)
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
  return createArraySchema(type, false, options)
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

  const copy = cloneSchema(type)
  copy._fast_mask_ =
    (type._optional_ || type._orNullish_ ? FAST_UNDEFINED : 0) |
    (type._orNull_ || type._orNullish_ ? FAST_NULL : 0)
  copy._parse_ = function (this: RcType<any>, input, ctx) {
    const parentDisableLooseArray = ctx.noLooseArray_

    ctx.noLooseArray_ =
      parentDisableLooseArray === true || !nonRecursive ?
        true
      : 'nonRecursive'
    const result = type._parse_.call(this, input, ctx)
    ctx.noLooseArray_ = parentDisableLooseArray

    return result
  }

  return copy as unknown as T
}

/** instead of returning a general error, rejects invalid array items and returns warnings for these items */
/** Validates arrays of type `T[]`. Filters out invalid elements instead of rejecting the array. */
export function rc_loose_array<T extends RcType<any>>(
  type: T,
  options?: ArrayOptions<T>,
): RcType<RcInferType<T>[]> {
  return createArraySchema(type, true, options)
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
  const filterFastMask = filterSchema._fast_mask_
  const filterLiterals = filterSchema._literal_values_
  const filterLiteralSet = filterSchema._literal_set_
  const checkOptions: ArrayItemsOptions = {
    ...options,
    filter(item: unknown, ctx: ParseResultCtx) {
      if (
        filterFastMask !== 0 &&
        passesFastMask(filterFastMask, filterLiterals, filterLiteralSet, item)
      ) {
        return filterFn(item as B)
      }

      const parsed = filterSchema._parse_(item, ctx)
      if (parsed === PARSE_FAIL) {
        return { errors: ctx.errors_! }
      }

      return filterFn(parsed)
    },
  }

  return createArraySchema(type, !!options?.loose, checkOptions)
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
  const len = types.length
  const schema = new RcSchema(function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input
    if (!Array.isArray(input) || input.length !== len) {
      return parseFailure(this, input, ctx, undefined)
    }

    if (len === 0) return []

    const parentLen = ctx.pathLen_
    const parentDisableLooseArray = ctx.noLooseArray_
    if (parentDisableLooseArray === 'nonRecursive') {
      ctx.noLooseArray_ = false
    }

    const result = new Array<any>(len)
    for (let i = 0; i < len; i++) {
      const itemType = types[i]!
      const item = input[i]
      const m = itemType._fast_mask_
      if (
        m !== 0 &&
        passesFastMask(m, itemType._literal_values_, itemType._literal_set_, item)
      ) {
        result[i] = item
        continue
      }

      ctx.pathSegs_[parentLen] = i
      ctx.pathLen_ = parentLen + 1
      const parsed = itemType._parse_(item, ctx)
      if (parsed === PARSE_FAIL) {
        ctx.pathLen_ = parentLen
        ctx.noLooseArray_ = parentDisableLooseArray
        return parseFailure(this, input, ctx, ctx.errors_)
      }
      result[i] = parsed
    }

    ctx.pathLen_ = parentLen
    ctx.noLooseArray_ = parentDisableLooseArray
    return result
  }, `[${types.map((type) => type._kind_).join(', ')}]`)

  schema._shape_ = { kind: 'tuple', types }

  return schema as unknown as RcType<MapTupleToTypes<T>>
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
  const m = type._fast_mask_
  if (
    m !== 0 &&
    (input === undefined ? (m & FAST_UNDEFINED) !== 0
    : input === null ? (m & FAST_NULL) !== 0
    : (m & FAST_STRING) !== 0 && typeof input === 'string' ? true
    : (m & FAST_NUMBER) !== 0 && typeof input === 'number' && !Number.isNaN(input) ?
      true
    : (m & FAST_BOOLEAN) !== 0 && typeof input === 'boolean' ? true
    : false)
  ) {
    return {
      error: false,
      errors: false,
      ok: true,
      data: input,
      value: input,
      warnings: false,
      unwrap,
      unwrapOr,
      unwrapOrNull,
    }
  }

  const ctx =
    options === undefined ?
      createCtx(false, 5)
    : createCtx(options.noWarnings ?? false, options.unionErrorLimit ?? 5)

  const parsed = type._parse_(input, ctx)
  const warnings = ctx.warnings_

  if (parsed !== PARSE_FAIL) {
    releaseCtx(ctx)
    return {
      error: false,
      errors: false,
      ok: true,
      data: parsed,
      value: parsed,
      warnings: warnings.length > 0 ? warnings : false,
      unwrap,
      unwrapOr,
      unwrapOrNull,
    }
  }

  const errors = ctx.errors_!
  ctx.errors_ = undefined
  releaseCtx(ctx)

  return {
    ok: false,
    error: true,
    errors,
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
  const isValid = type._parse_(input, ctx) !== PARSE_FAIL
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
  let recursiveType: RcSchema | undefined = undefined

  const shapeMarker: InternalShapeMarker = { kind: 'recursive', getType: type }

  const schema = new RcSchema(function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input

    if (!recursiveType) {
      recursiveType = cloneSchema(type())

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
        recursiveType._useAutFix_ = this._useAutFix_
      }

      if (this._fallback_ !== undefined) {
        recursiveType._fallback_ = this._fallback_
      }

      if (this._alternative_key_) {
        recursiveType._alternative_key_ = this._alternative_key_
      }
    }

    return recursiveType._parse_(input, ctx)
  }, 'recursive')

  schema._shape_ = shapeMarker

  return schema as unknown as T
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
): T {
  const parentLen = ctx.pathLen_
  const parentObjErrShortCircuit = ctx.objErrShortCircuit_
  const parentStrictObj = ctx.strictObj_
  const parentNoWarnings = ctx.noWarnings_

  ctx.objErrShortCircuit_ = true
  ctx.pathSegs_[parentLen] = outputPathLabel
  ctx.pathLen_ = parentLen + 1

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
  const baseKind = `${type._kind_}_transform`
  let cachedInnerType: RcSchema | undefined

  const schema = new RcSchema(function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input

    let outputResultErrors: ErrorWithPath[] | undefined

    if (outputSchema) {
      const outputParsed = validateTransformOutput(
        ctx,
        outputSchema,
        input,
        disableStrictOutputSchema,
      )

      if (outputParsed !== PARSE_FAIL) {
        return outputParsed
      }
      outputResultErrors = ctx.errors_
    }

    if (!cachedInnerType || cachedInnerType._kind_ !== this._kind_) {
      cachedInnerType = cloneSchema(type)
      cachedInnerType._kind_ = this._kind_
    }

    const parsed = cachedInnerType._parse_(input, ctx) as Input

    if (parsed !== PARSE_FAIL) {
      return transform(parsed, type)
    }

    return parseFailure(
      this,
      input,
      ctx,
      outputResultErrors ? [...outputResultErrors, ...ctx.errors_!] : ctx.errors_,
    )
  }, baseKind)

  return schema as unknown as RcType<Transformed>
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
  const baseKind = `${type._kind_}_transform`
  let cachedInnerType: RcSchema | undefined

  const schema = new RcSchema(function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input

    let outputResultErrors: ErrorWithPath[] | undefined

    if (outputSchema) {
      const outputParsed = validateTransformOutput(
        ctx,
        outputSchema,
        input,
        disableStrictOutputSchema,
      )

      if (outputParsed !== PARSE_FAIL) {
        return outputParsed
      }
      outputResultErrors = ctx.errors_
    }

    if (!cachedInnerType || cachedInnerType._kind_ !== this._kind_) {
      cachedInnerType = cloneSchema(type)
      cachedInnerType._kind_ = this._kind_
    }

    const parsed = cachedInnerType._parse_(input, ctx) as Input

    if (parsed !== PARSE_FAIL) {
      const transformResult = transform(parsed, type)

      if (transformResult.ok) {
        return transformResult.data
      }

      return parseFailure(
        this,
        input,
        ctx,
        typeof transformResult.errors === 'string' ?
          [getWarningOrErrorWithPath(ctx, transformResult.errors)]
        : transformResult.errors.map((error) =>
            getWarningOrErrorWithPath(ctx, error),
          ),
      )
    }

    return parseFailure(
      this,
      input,
      ctx,
      outputResultErrors ? [...outputResultErrors, ...ctx.errors_!] : ctx.errors_,
    )
  }, baseKind)

  return schema as unknown as RcType<Transformed>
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
  const copy = cloneSchema(type)
  copy._fast_mask_ = type._fast_mask_ & ~FAST_PURE
  copy._parse_ = function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input

    // failed parses can leave child path/short-circuit state in ctx, so
    // it needs to be restored before reusing the ctx in a new parse
    const parentLen = ctx.pathLen_
    const parentObjErrShortCircuit = ctx.objErrShortCircuit_
    const parentObjErrKeyIndex = ctx.objErrKeyIndex_
    const warningsStart = ctx.warnings_.length

    const parsed = type._parse_(input, ctx)

    if (parsed !== PARSE_FAIL) {
      return parsed
    }

    const firstErrors = ctx.errors_!

    if (ctx.noWarnings_) {
      return parseFailure(this, input, ctx, firstErrors)
    }

    const attemptWarnings = ctx.warnings_.splice(warningsStart)

    ctx.pathLen_ = parentLen
    ctx.objErrShortCircuit_ = parentObjErrShortCircuit
    ctx.objErrKeyIndex_ = parentObjErrKeyIndex

    const fixResult = tryFix(input, {
      errors: firstErrors,
      warnings: attemptWarnings,
    })

    if (fixResult) {
      const fixedParsed = type._parse_(fixResult.fixed, ctx)

      if (fixedParsed !== PARSE_FAIL) {
        const fixedWarnings = ctx.warnings_.splice(warningsStart)

        const dedupedWarnings = new Set<string>()

        for (const error of firstErrors) {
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

        return fixedParsed
      }

      ctx.warnings_.length = warningsStart
      ctx.pathLen_ = parentLen
      ctx.objErrShortCircuit_ = parentObjErrShortCircuit
      ctx.objErrKeyIndex_ = parentObjErrKeyIndex
    }

    for (const warning of attemptWarnings) {
      ctx.warnings_.push(warning)
    }

    return parseFailure(this, input, ctx, firstErrors)
  }

  return copy as unknown as RcType<T>
}

export function normalizedTypeOf(
  input: unknown,
  showValueInError: boolean,
): string {
  const typeOf = typeof input
  let type: string = typeOf

  if (typeOf === 'object') {
    if (input === null) {
      type = 'null'
    } else if (Array.isArray(input)) {
      type = 'array'
    }
  } else if (typeOf === 'number' && Number.isNaN(input)) {
    type = 'NaN'
  }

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
  return value instanceof RcSchema || (isObject(value) && '__rc_type' in value)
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
  return new RcSchema(
    function (this: RcType<any>, input, ctx) {
      if (isNullishAllowed(this, input)) return input

      const result = standard.validate(input)

      if ('value' in result) {
        return result.value
      }

      if ('issues' in result) {
        return parseFailure(
          this,
          input,
          ctx,
          result.issues.map((issue: { message: string }) =>
            getWarningOrErrorWithPath(ctx, issue.message),
          ),
        )
      }

      return parseFailure(this, input, ctx, undefined)
    },
    kind || `standard_schema_${standard.vendor}@${standard.version}`,
  ) as unknown as RcType<T>
}
