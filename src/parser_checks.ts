import type { RcType } from './runcheck'

// Outside the getPrimitiveParserKind range.
export const literalParserKind = 100

export function acceptsNullish<T>(
  type: RcType<T>,
  input: unknown,
): input is T & (null | undefined) {
  return input === undefined ?
      type._optional_ || type._orNullish_
    : input === null && (type._orNull_ || type._orNullish_)
}

export function isOneOf(values: readonly unknown[], input: unknown): boolean {
  for (let i = 0; i < values.length; i++) {
    if (values[i] === input) return true
  }

  return false
}
