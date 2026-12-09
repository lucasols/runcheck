import {
  ErrorWithPath,
  FAST_BOOLEAN,
  FAST_NULL,
  FAST_NUMBER,
  FAST_PURE,
  FAST_STRING,
  FAST_UNDEFINED,
  PARSE_FAIL,
  RcBase,
  RcInferType,
  RcOptionalKeyType,
  RcType,
  cloneSchema,
  createSchema,
  getWarningOrErrorWithPath,
  hasOwn,
  isNullishAllowed,
  isObject,
  isRcType,
  normalizedTypeOf,
  parseFailure,
  passesFastMask,
  passesFastMaskSlow,
  rc_array,
  rc_loose_array,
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
  const copy = cloneSchema(type)
  copy._alternative_key_ = fallbackKey
  return copy as unknown as RcType<RcInferType<T>>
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

    for (const key in input) {
      if (hasOwn.call(input, key)) {
        objSchema[key] = unwrapToObjSchema(input[key])
      }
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

type ShapeEntry = {
  key: string
  type: RcType<any>
  index_: number
  fastMask_: number
  literals_: readonly unknown[] | undefined
  literalSet_: Set<unknown> | undefined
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

type CompiledShape = {
  entries_: ShapeEntry[]
  hasKeyFallbacks_: boolean
  isPureObject_: boolean
  hasOnlyPureFast_: boolean
  nonPureCount_: number
  /**
   * Order in which the for..in paths expect the input keys. It starts as the
   * schema order and is adapted once to the key order of the first valid input.
   */
  planKeys_: string[]
  planMasks_: number[]
  planEntries_: ShapeEntry[]
  planIsSchemaOrder_: boolean
  planAdapted_: boolean
  /** Raised by inputs the for..in paths can't handle, see `forInMiss` */
  forInMisses_: number
  mixedCalls_: number
  useForIn_: boolean
  /** Too few keys for the for..in paths to pay off on non-strict objects */
  isSmall_: boolean
}

// The for..in paths only pay off on plain objects whose keys follow the plan.
// Each input they can't handle costs a wasted pass before the classic parser
// runs, so schemas that keep receiving such inputs stop using them.
const FOR_IN_MISS_COST = 8
const FOR_IN_MISS_LIMIT = 32
// With fewer keys the classic parser is as fast or faster. Objects with nested
// schemas need more keys to make up for the object spread of their slower path.
const FOR_IN_MIN_KEYS = 4
const FOR_IN_MIN_KEYS_MIXED = 8
// Objects that get 20 or more keys assigned one by one, like the ones this
// parser returns, are in dictionary mode, where for..in and object spread are
// several times slower than reading the schema keys. It also keeps the absent
// keys within a bitmask.
const FOR_IN_MAX_KEYS = 19

function forInMiss(cs: CompiledShape) {
  if ((cs.forInMisses_ += FOR_IN_MISS_COST) >= FOR_IN_MISS_LIMIT) {
    cs.useForIn_ = false
  }
}

type ObjMeta = {
  c_: CompiledShape | undefined
  n_: ObjOptions['normalizeKeysFrom']
}

function compileShape(
  objShape: Record<string, RcType<any>>,
  normalizeKeysFrom: ObjOptions['normalizeKeysFrom'],
): CompiledShape {
  const entries: ShapeEntry[] = []
  const planKeys: string[] = []
  const planMasks: number[] = []
  const useSnakeCase = normalizeKeysFrom === 'snake_case'
  let hasKeyFallbacks = useSnakeCase
  let nonPureCount = 0
  let hasOnlyPureFast = true
  let fastFieldCount = 0
  let idx = 0
  let hasUnsafeKey = false

  for (const key in objShape) {
    const type = objShape[key]!
    const altKey = type._alternative_key_ ?? ''
    if (altKey !== '') hasKeyFallbacks = true
    // Inherited keys are not visited by for..in and index keys are visited
    // first and make it slower for every object schema.
    if (key in Object.prototype || isIndexLikeKey(key)) hasUnsafeKey = true
    const mask = type._fast_mask_
    if ((mask & FAST_PURE) !== 0) {
      fastFieldCount++
      if (type._fallback_ !== undefined || type._useAutFix_) {
        hasOnlyPureFast = false
      }
    } else {
      nonPureCount++
      hasOnlyPureFast = false
    }

    const entry: ShapeEntry = {
      key,
      type,
      index_: idx++,
      fastMask_: mask,
      literals_: type._literal_values_,
      literalSet_: type._literal_set_,
      altKey_: altKey,
      snakeCaseKey_: useSnakeCase ? snakeCase(key) : '',
    }
    entries.push(entry)
    planKeys.push(key)
    planMasks.push(mask)
  }

  const useForIn =
    !hasKeyFallbacks &&
    !hasUnsafeKey &&
    entries.length > 0 &&
    entries.length <= FOR_IN_MAX_KEYS &&
    fastFieldCount * 2 >= entries.length

  return {
    entries_: entries,
    hasKeyFallbacks_: hasKeyFallbacks,
    isPureObject_: nonPureCount === 0,
    hasOnlyPureFast_: hasOnlyPureFast,
    nonPureCount_: nonPureCount,
    planKeys_: planKeys,
    planMasks_: planMasks,
    planEntries_: entries,
    planIsSchemaOrder_: true,
    planAdapted_: false,
    forInMisses_: 0,
    mixedCalls_: 0,
    useForIn_: useForIn,
    isSmall_:
      entries.length <
      (nonPureCount === 0 ? FOR_IN_MIN_KEYS : FOR_IN_MIN_KEYS_MIXED),
  }
}

function isIndexLikeKey(key: string): boolean {
  const firstChar = key.charCodeAt(0)
  return firstChar >= 48 && firstChar <= 57
}

function parseNonObject(
  schema: RcType<any>,
  entries: ShapeEntry[],
  inputObj: unknown,
  ctx: Parameters<RcType<any>['_parse_']>[1],
) {
  ctx.objErrKeyIndex_ = -1

  if (ctx.objErrShortCircuit_ && !schema._detailed_obj_shape_) {
    return parseFailure(schema, inputObj, ctx, undefined)
  }

  if (!schema._detailed_obj_shape_) {
    let detailedObjShapeDescription = `${schema._kind_}{ `
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!
      if (detailedObjShapeDescription.length > 100) {
        detailedObjShapeDescription += ', ...'
        break
      }

      if (i !== 0) {
        detailedObjShapeDescription += ', '
      }

      detailedObjShapeDescription += `${entry.key}: ${entry.type._kind_}`
    }

    detailedObjShapeDescription += ' }'
    schema._detailed_obj_shape_ = detailedObjShapeDescription
  }

  return parseFailure(schema, inputObj, ctx, [
    getWarningOrErrorWithPath(
      ctx,
      `Type '${normalizedTypeOf(inputObj, false)}' is not assignable to '${schema._detailed_obj_shape_}'`,
    ),
  ])
}

/**
 * Runs once per schema, with its first valid input. The for..in paths are
 * only kept if that input is a plain object with nothing but schema keys:
 * schemas fed with class instances or with objects that have more keys than
 * the schema never run them. The plan follows the key order of this input.
 */
function adaptObjectPlan(cs: CompiledShape, inputObj: Record<string, unknown>) {
  cs.planAdapted_ = true
  const entries = cs.entries_

  if (Object.getPrototypeOf(inputObj) !== Object.prototype) {
    cs.useForIn_ = false
    return
  }

  const inputKeys = Object.keys(inputObj)

  if (inputKeys.length > entries.length) {
    cs.useForIn_ = false
    return
  }

  const newEntries: ShapeEntry[] = []
  let newSchemaOrder = true
  let prevIdx = -1

  for (let i = 0; i < inputKeys.length; i++) {
    const k = inputKeys[i]
    let found: ShapeEntry | undefined
    for (let j = 0; j < entries.length; j++) {
      if (entries[j]!.key === k) {
        found = entries[j]
        break
      }
    }
    if (!found) {
      cs.useForIn_ = false
      return
    }
    if (found.index_ < prevIdx) newSchemaOrder = false
    prevIdx = found.index_
    newEntries.push(found)
  }

  if (newEntries.length < entries.length) {
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i]!
      if (newEntries.includes(e)) continue
      // The for..in paths assume absent keys are undefined, which is not the
      // case for non-enumerable ones.
      if (inputObj[e.key] !== undefined) {
        cs.useForIn_ = false
        return
      }
      newEntries.push(e)
    }
  }

  // Keys absent from this input are skipped by the for..in paths
  if (newSchemaOrder) return

  if (!cs.isPureObject_) {
    if (cs.nonPureCount_ > 1) {
      cs.useForIn_ = false
      return
    }
    // Verify that the single non-pure field and all fields after it are in
    // strictly increasing schema order so errors/warnings after it stay ordered.
    let seenNonPure = false
    let tailIdx = -1
    for (let i = 0; i < newEntries.length; i++) {
      const e = newEntries[i]!
      if (!seenNonPure) {
        if ((e.fastMask_ & FAST_PURE) === 0) {
          seenNonPure = true
          tailIdx = e.index_
        }
      } else {
        if (e.index_ < tailIdx) {
          cs.useForIn_ = false
          return
        }
        tailIdx = e.index_
      }
    }
  }

  const newKeys: string[] = []
  const newMasks: number[] = []
  for (let i = 0; i < newEntries.length; i++) {
    newKeys.push(newEntries[i]!.key)
    newMasks.push(newEntries[i]!.fastMask_)
  }

  cs.planKeys_ = newKeys
  cs.planMasks_ = newMasks
  cs.planEntries_ = newEntries
  cs.planIsSchemaOrder_ = false
}

function parseObjectClassic(
  schema: RcType<any>,
  cs: CompiledShape,
  inputObj: Record<string, unknown>,
  ctx: Parameters<RcType<any>['_parse_']>[1],
  isStrict: boolean,
  tryAdapt: boolean,
  startIdx = 0,
  initResult?: Record<string, unknown>,
  initErrors?: ErrorWithPath[],
) {
  const entries = cs.entries_
  const entriesLen = entries.length
  const parentLen = ctx.pathLen_

  const excessKeys =
    isStrict && startIdx === 0 ?
      new Set<string>(Object.keys(inputObj))
    : undefined

  if (excessKeys && excessKeys.size > entriesLen) {
    ctx.objErrKeyIndex_ = -1
    const errors: ErrorWithPath[] = []

    if (ctx.objErrShortCircuit_) {
      return parseFailure(schema, inputObj, ctx, [
        getWarningOrErrorWithPath(
          ctx,
          `Expected strict object with ${entriesLen} keys but got ${excessKeys.size}`,
        ),
      ])
    }

    for (let i = 0; i < entriesLen; i++) {
      const key = entries[i]!.key
      if (!excessKeys.has(key)) {
        errors.push(getWarningOrErrorWithPath(ctx, `Key '${key}' is missing`))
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

    return parseFailure(schema, inputObj, ctx, errors)
  }

  const resultObj: Record<string, unknown> = initResult ?? {}
  let resultErrors: ErrorWithPath[] | undefined = initErrors
  const hasKeyFallbacks = cs.hasKeyFallbacks_

  for (let i = startIdx; i < entriesLen; i++) {
    const shapeEntry = entries[i]!
    const key = shapeEntry.key

    let input = inputObj[key]

    if (hasKeyFallbacks) {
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
    } else if (excessKeys) {
      excessKeys.delete(key)
    }

    const m = shapeEntry.fastMask_
    if (
      m !== 0 &&
      (input === undefined ? (m & FAST_UNDEFINED) !== 0
      : input === null ? (m & FAST_NULL) !== 0
      : (m & FAST_STRING) !== 0 && typeof input === 'string' ? true
      : (
        (m & FAST_NUMBER) !== 0 &&
        typeof input === 'number' &&
        !Number.isNaN(input)
      ) ?
        true
      : (m & FAST_BOOLEAN) !== 0 && typeof input === 'boolean' ? true
      : (m & 224) !== 0 &&
        passesFastMaskSlow(
          m,
          shapeEntry.literals_,
          shapeEntry.literalSet_,
          input,
        ))
    ) {
      resultObj[key] = input
      continue
    }

    ctx.pathSegs_[parentLen] = key
    ctx.pathLen_ = parentLen + 1

    const parsed = shapeEntry.type._parse_(input, ctx)

    if (parsed !== PARSE_FAIL) {
      resultObj[key] = parsed
    } else {
      const subErrors = ctx.errors_!
      resultErrors ??= []
      for (let j = 0; j < subErrors.length; j++) {
        resultErrors.push(subErrors[j]!)
      }

      if (ctx.objErrShortCircuit_) {
        ctx.objErrKeyIndex_ = i
        break
      }
    }
  }

  if (excessKeys && excessKeys.size > 0) {
    ctx.pathLen_ = parentLen
    for (const key of excessKeys) {
      ;(resultErrors ??= []).push(
        getWarningOrErrorWithPath(
          ctx,
          `Key '${key}' is not defined in the object shape`,
        ),
      )
    }
  }

  // Restore the object's own path before failing too, otherwise fallback
  // and autofix warnings are reported at the last visited key.
  ctx.pathLen_ = parentLen

  if (resultErrors) {
    return parseFailure(schema, inputObj, ctx, resultErrors)
  }

  if (tryAdapt && !cs.planAdapted_) {
    adaptObjectPlan(cs, inputObj)
  }

  if (schema._is_extend_obj_) {
    return {
      ...inputObj,
      ...resultObj,
    }
  }

  return resultObj
}

function finishMixedDiverged(
  schema: RcType<any>,
  cs: CompiledShape,
  inputObj: Record<string, unknown>,
  ctx: Parameters<RcType<any>['_parse_']>[1],
  parentLen: number,
  doneCount: number,
  res: Record<string, unknown> | undefined,
  resultErrors: ErrorWithPath[] | undefined,
) {
  ctx.pathLen_ = parentLen
  const entries = cs.entries_
  const pEntries = cs.planEntries_
  const src = res ?? inputObj

  if (cs.planIsSchemaOrder_) {
    const resultObj: Record<string, unknown> = {}
    const doneEndSchemaIdx =
      doneCount > 0 ? pEntries[doneCount - 1]!.index_ : -1

    for (let i = 0; i <= doneEndSchemaIdx; i++) {
      const key = entries[i]!.key
      resultObj[key] = hasOwn.call(src, key) ? src[key] : undefined
    }

    return parseObjectClassic(
      schema,
      cs,
      inputObj,
      ctx,
      false,
      false,
      doneEndSchemaIdx + 1,
      resultObj,
      resultErrors,
    )
  }

  // Out-of-order 1-non-pure-field plan diverged after the non-pure field ran:
  // mark already-validated plan entries and validate only remaining entries in schema order.
  const doneSet = new Set<string>()
  for (let i = 0; i < doneCount; i++) {
    doneSet.add(pEntries[i]!.key)
  }

  const resultObj: Record<string, unknown> = {}
  let errs = resultErrors
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!
    const key = entry.key
    if (doneSet.has(key)) {
      resultObj[key] = src[key]
      continue
    }
    const input = inputObj[key]
    const m = entry.fastMask_
    if (
      m !== 0 &&
      passesFastMask(m, entry.literals_, entry.literalSet_, input)
    ) {
      resultObj[key] = input
      continue
    }
    ctx.pathSegs_[parentLen] = key
    ctx.pathLen_ = parentLen + 1
    const parsed = entry.type._parse_(input, ctx)
    if (parsed !== PARSE_FAIL) {
      resultObj[key] = parsed
    } else {
      const subErrors = ctx.errors_!
      errs ??= []
      for (let j = 0; j < subErrors.length; j++) {
        errs.push(subErrors[j]!)
      }
    }
  }
  ctx.pathLen_ = parentLen
  if (errs) return parseFailure(schema, inputObj, ctx, errs)
  return schema._is_extend_obj_ ? { ...inputObj, ...resultObj } : resultObj
}

function parseObjectMixed(
  schema: RcType<any>,
  cs: CompiledShape,
  inputObj: Record<string, unknown>,
  ctx: Parameters<RcType<any>['_parse_']>[1],
) {
  const pKeys = cs.planKeys_
  const pMasks = cs.planMasks_
  const pEntries = cs.planEntries_
  const pLen = pKeys.length
  const parentLen = ctx.pathLen_
  let idx = 0
  // bitmask of the plan keys that are absent from the input
  let missing = 0
  let ranSlow = false
  let diverged = false
  let res: Record<string, unknown> | undefined
  let resultErrors: ErrorWithPath[] | undefined

  for (const k in inputObj) {
    if (idx >= pLen || k !== pKeys[idx]) {
      // absent optional keys are skipped, anything else is not in the plan
      while (
        idx < pLen &&
        pKeys[idx] !== k &&
        (pMasks[idx]! & FAST_UNDEFINED) !== 0
      ) {
        missing |= 1 << idx
        idx++
      }
      if (idx >= pLen || pKeys[idx] !== k) {
        diverged = true
        break
      }
    }

    const v = inputObj[k]
    const m = pMasks[idx]!
    if (
      m !== 0 &&
      (v === undefined ? (m & FAST_UNDEFINED) !== 0
      : v === null ? (m & FAST_NULL) !== 0
      : (m & FAST_STRING) !== 0 && typeof v === 'string' ? true
      : (m & FAST_NUMBER) !== 0 && typeof v === 'number' && !Number.isNaN(v) ?
        true
      : (m & FAST_BOOLEAN) !== 0 && typeof v === 'boolean' ? true
      : (m & 224) !== 0 &&
        passesFastMaskSlow(
          m,
          pEntries[idx]!.literals_,
          pEntries[idx]!.literalSet_,
          v,
        ))
    ) {
      idx++
      continue
    }

    const entry = pEntries[idx]!
    // On an out-of-order plan, if a pure field fails fast-check before the
    // single non-pure field ran, bail to classic for exact schema-order errors.
    if (!cs.planIsSchemaOrder_ && (m & FAST_PURE) !== 0 && !ranSlow) {
      forInMiss(cs)
      return parseObjectClassic(schema, cs, inputObj, ctx, false, false)
    }

    idx++
    ranSlow = true
    ctx.pathSegs_[parentLen] = k
    ctx.pathLen_ = parentLen + 1
    const parsed = entry.type._parse_(v, ctx)

    if (parsed === PARSE_FAIL) {
      const subErrors = ctx.errors_!
      if (ctx.objErrShortCircuit_) {
        ctx.objErrKeyIndex_ = entry.index_
        ctx.pathLen_ = parentLen
        forInMiss(cs)
        return parseFailure(schema, inputObj, ctx, subErrors)
      }
      resultErrors ??= []
      for (let j = 0; j < subErrors.length; j++) {
        resultErrors.push(subErrors[j]!)
      }
    } else if (parsed !== v) {
      res ??= { ...inputObj }
      res[k] = parsed
    }
  }

  if (!diverged) {
    // the remaining plan keys are absent from the input
    while (idx < pLen) {
      if ((pMasks[idx]! & FAST_UNDEFINED) === 0) {
        diverged = true
        break
      }
      missing |= 1 << idx
      idx++
    }
  }

  if (diverged) {
    forInMiss(cs)
    if (!ranSlow) {
      return parseObjectClassic(schema, cs, inputObj, ctx, false, false)
    }
    return finishMixedDiverged(
      schema,
      cs,
      inputObj,
      ctx,
      parentLen,
      idx,
      res,
      resultErrors,
    )
  }

  ctx.pathLen_ = parentLen
  if (resultErrors) {
    forInMiss(cs)
    return parseFailure(schema, inputObj, ctx, resultErrors)
  }

  if (cs.forInMisses_ > 0) cs.forInMisses_--

  const out = res ?? { ...inputObj }
  for (let i = 0; missing !== 0; i++, missing >>>= 1) {
    if ((missing & 1) !== 0) out[pKeys[i]!] = undefined
  }
  return out
}

function parseObject(
  this: RcType<any>,
  inputObj: unknown,
  ctx: Parameters<RcType<any>['_parse_']>[1],
) {
  const meta = this._obj_meta_ as ObjMeta
  const cs = (meta.c_ ??= compileShape(this._obj_shape_!, meta.n_))

  if (!isObject(inputObj)) {
    if (isNullishAllowed(this, inputObj)) return inputObj
    return parseNonObject(this, cs.entries_, inputObj, ctx)
  }

  const isStrict = this._is_strict_obj_ || ctx.strictObj_

  if (cs.useForIn_) {
    if (!cs.planAdapted_) {
      return parseObjectClassic(this, cs, inputObj, ctx, isStrict, true)
    }

    if (cs.isPureObject_) {
      if (isStrict ? cs.hasOnlyPureFast_ : !cs.isSmall_) {
        if (Object.getPrototypeOf(inputObj) === Object.prototype) {
          const pKeys = cs.planKeys_
          const pMasks = cs.planMasks_
          const pEntries = cs.planEntries_
          const pLen = pKeys.length
          let idx = 0
          // bitmask of the plan keys that are absent from the input
          let missing = 0
          for (const k in inputObj) {
            if (idx >= pLen || k !== pKeys[idx]) {
              // absent optional keys are skipped, anything else is not in the plan
              while (
                idx < pLen &&
                pKeys[idx] !== k &&
                (pMasks[idx]! & FAST_UNDEFINED) !== 0
              ) {
                missing |= 1 << idx
                idx++
              }
              if (idx >= pLen || pKeys[idx] !== k) {
                idx = -1
                break
              }
            }

            const v = inputObj[k]
            const m = pMasks[idx]!
            if (
              v === undefined ? (m & FAST_UNDEFINED) !== 0
              : v === null ? (m & FAST_NULL) !== 0
              : (m & FAST_STRING) !== 0 && typeof v === 'string' ? true
              : (
                (m & FAST_NUMBER) !== 0 &&
                typeof v === 'number' &&
                !Number.isNaN(v)
              ) ?
                true
              : (m & FAST_BOOLEAN) !== 0 && typeof v === 'boolean' ? true
              : (m & 224) !== 0 &&
                passesFastMaskSlow(
                  m,
                  pEntries[idx]!.literals_,
                  pEntries[idx]!.literalSet_,
                  v,
                )
            ) {
              idx++
              continue
            }

            idx = -1
            break
          }

          // the remaining plan keys are absent from the input
          while (idx !== -1 && idx < pLen) {
            if ((pMasks[idx]! & FAST_UNDEFINED) === 0) {
              idx = -1
            } else {
              missing |= 1 << idx
              idx++
            }
          }

          if (idx === pLen) {
            if (cs.forInMisses_ > 0) cs.forInMisses_--
            const res = { ...inputObj }
            for (let i = 0; missing !== 0; i++, missing >>>= 1) {
              if ((missing & 1) !== 0) res[pKeys[i]!] = undefined
            }
            return res
          }
        }

        forInMiss(cs)
      }
    } else if (!isStrict && !cs.isSmall_) {
      if (cs.mixedCalls_ >= 1024) {
        if (
          cs.planIsSchemaOrder_ ||
          (cs.nonPureCount_ === 1 && !ctx.objErrShortCircuit_)
        ) {
          if (Object.getPrototypeOf(inputObj) === Object.prototype) {
            return parseObjectMixed(this, cs, inputObj, ctx)
          }
          forInMiss(cs)
        }
      } else {
        cs.mixedCalls_++
      }
    }
  }

  return parseObjectClassic(this, cs, inputObj, ctx, isStrict, false)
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

  for (const key in shape) {
    if (hasOwn.call(shape, key)) {
      const value = shape[key]
      objShape[key] = isRcType(value) ? value : unwrapToObjSchema(value)
    }
  }

  const schema = createSchema(
    parseObject,
    extendsObj ? 'extends_object' : 'object',
  )

  schema._obj_shape_ = objShape
  schema._obj_meta_ = { c_: undefined, n_: normalizeKeysFrom } satisfies ObjMeta
  schema._detailed_obj_shape_ = ''
  schema._is_object_ = true
  schema._is_extend_obj_ = !!extendsObj

  return schema as unknown as RcObjTypeReturn<T>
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

    const copy = cloneSchema(shapeOrSchema)
    copy._kind_ = 'extends_object'
    copy._is_extend_obj_ = true
    return copy as unknown as RcType<Record<string, any>>
  }

  // Otherwise, treat it as a shape and create a new object
  return rc_object(shapeOrSchema as any, { ...options, extends: true })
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
  const copy = cloneSchema(rc_object(shape, options))
  copy._kind_ = 'strict_obj'
  copy._is_strict_obj_ = true
  return copy as unknown as RcObjTypeReturn<T>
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

    const copy = cloneSchema(type)
    copy._kind_ = 'strict_obj'
    copy._is_strict_obj_ = true
    return copy as unknown as T
  }

  const copy = cloneSchema(type)
  copy._fast_mask_ =
    (type._optional_ || type._orNullish_ ? FAST_UNDEFINED : 0) |
    (type._orNull_ || type._orNullish_ ? FAST_NULL : 0)
  copy._parse_ = function (this: RcType<any>, input, ctx) {
    if (isNullishAllowed(this, input)) return input
    const parentStrictObj = ctx.strictObj_
    ctx.strictObj_ = true
    const result = type._parse_(input, ctx)
    ctx.strictObj_ = parentStrictObj
    return result
  }
  return copy as unknown as T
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
