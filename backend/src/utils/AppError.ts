export class AppError extends Error {
  statusCode: number
  /** Stable, machine-readable reason the apps can branch on (e.g. "EMAIL_NOT_VERIFIED"). */
  code?: string
  constructor(message: string, statusCode = 400, code?: string) {
    super(message)
    this.statusCode = statusCode
    this.code = code
    this.name = 'AppError'
  }
}
