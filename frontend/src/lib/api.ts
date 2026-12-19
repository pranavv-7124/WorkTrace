// API client. The access token lives only in memory; the refresh token is an HttpOnly
// cookie the browser sends to /api/v1/auth. On a 401 the client refreshes once and retries.
export const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '/api/v1'

export interface FieldError { field: string; message: string }

export class ApiError extends Error {
  status: number
  code: string
  fieldErrors: FieldError[]
  /** Extra details some errors carry, e.g. which sign-in portals fit an account. */
  extra: Record<string, unknown>
  constructor(status: number, code: string, message: string, fieldErrors: FieldError[] = [], extra: Record<string, unknown> = {}) {
    super(message)
    this.status = status
    this.code = code
    this.fieldErrors = fieldErrors
    this.extra = extra
  }
}

let accessToken: string | null = null
let refreshing: Promise<string | null> | null = null
let onSessionLost: (() => void) | null = null

export const setAccessToken = (t: string | null) => { accessToken = t }
export const getAccessToken = () => accessToken
export const setSessionLostHandler = (fn: () => void) => { onSessionLost = fn }

/** Single-flight refresh: concurrent 401s share one refresh call. */
export function refreshSession(): Promise<string | null> {
  refreshing ??= fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' })
    .then(async (r) => (r.ok ? ((await r.json()).data.accessToken as string) : null))
    .catch(() => null)
    .then((t) => { accessToken = t; return t })
    .finally(() => { refreshing = null })
  return refreshing
}

async function toError(res: Response): Promise<ApiError> {
  try {
    const b = await res.json()
    return new ApiError(res.status, b.code ?? `HTTP_${res.status}`, b.detail ?? b.message ?? res.statusText, b.fieldErrors ?? [], { portals: b.portals })
  } catch {
    return new ApiError(res.status, `HTTP_${res.status}`, res.status >= 500 ? 'The server had a problem. Try again in a moment.' : res.statusText)
  }
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}, retry = true): Promise<T> {
  const { json, headers, ...rest } = init
  const res = await fetch(`${API_BASE}${path}`, {
    credentials: 'include',
    ...rest,
    headers: {
      Accept: 'application/json',
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  })
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    const t = await refreshSession()
    if (t) return api<T>(path, init, false)
    onSessionLost?.()
  }
  if (!res.ok) throw await toError(res)
  if (res.status === 204) return undefined as T
  const body = await res.json()
  return (body && typeof body === 'object' && 'data' in body ? body.data : body) as T
}

/** Kept for the public health endpoint. */
export const apiGet = <T,>(path: string) => api<T>(path)

/** Multipart upload with progress (fetch can't report upload progress). Refreshes once on 401. */
export function uploadFile<T>(path: string, file: File, onProgress: (pct: number) => void, retry = true): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_BASE}${path}`)
    xhr.withCredentials = true
    if (accessToken) xhr.setRequestHeader('Authorization', `Bearer ${accessToken}`)
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)) }
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK', 'Upload failed. Check your connection and try again.'))
    xhr.onload = async () => {
      if (xhr.status === 401 && retry && (await refreshSession())) return uploadFile<T>(path, file, onProgress, false).then(resolve, reject)
      let body: { data?: T; code?: string; detail?: string; fieldErrors?: FieldError[] } = {}
      try { body = JSON.parse(xhr.responseText) } catch { /* empty */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(body.data as T)
      else if (xhr.status === 413) reject(new ApiError(413, 'TOO_LARGE', 'Files can be up to 10 MB.'))
      else reject(new ApiError(xhr.status, body.code ?? `HTTP_${xhr.status}`, body.detail ?? 'Upload failed.', body.fieldErrors ?? []))
    }
    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}
