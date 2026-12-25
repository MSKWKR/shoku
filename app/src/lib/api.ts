export type ApiErrorKind = 'unauthorized' | 'unreachable' | 'server'

/** Messages never include the code or the underlying fetch error, which can quote headers. */
export class ApiError extends Error {
  readonly kind: ApiErrorKind
  readonly status: number

  constructor(kind: ApiErrorKind, status = 0) {
    super(`${kind} ${status}`)
    this.name = 'ApiError'
    this.kind = kind
    this.status = status
  }
}

/** One call to the server this app came from. */
export async function call<T>(
  code: string,
  path: string,
  init: RequestInit,
  read: (response: Response) => Promise<T>,
  timeoutMs = 20_000,
): Promise<T> {
  // Anything else cannot be sent in a header, and cannot be the server's token.
  if (!/^[\x21-\x7e]+$/.test(code)) throw new ApiError('unauthorized')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const headers = { ...init.headers, Authorization: `Bearer ${code}` }
    const response = await fetch(path, { ...init, headers, signal: controller.signal })
    if (response.status === 401) throw new ApiError('unauthorized', 401)
    if (!response.ok) throw new ApiError('server', response.status)
    return await read(response)
  } catch (error) {
    if (error instanceof ApiError) throw error
    // A page instead of an answer, for example from a hotel's Wi-Fi login.
    if (error instanceof SyntaxError) throw new ApiError('server')
    throw new ApiError('unreachable')
  } finally {
    clearTimeout(timer)
  }
}

export function postJson(code: string, path: string, body: unknown, timeoutMs?: number) {
  return call<unknown>(
    code,
    path,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    (response) => response.json(),
    timeoutMs,
  )
}
