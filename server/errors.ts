export class GameError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status = 409) {
    super(message)
    this.code = code
    this.status = status
  }
}

export function ensure(condition: unknown, code: string, message: string, status = 409): asserts condition {
  if (!condition) throw new GameError(code, message, status)
}

export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}
