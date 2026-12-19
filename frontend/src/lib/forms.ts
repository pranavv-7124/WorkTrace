import type { FieldValues, Path, UseFormSetError } from 'react-hook-form'
import { ApiError } from './api'

/** Puts server-side field errors next to their inputs; returns a message for anything else. */
export function applyServerErrors<T extends FieldValues>(err: unknown, setError: UseFormSetError<T>): string | null {
  if (err instanceof ApiError) {
    if (err.fieldErrors.length) {
      err.fieldErrors.forEach((f) => setError(f.field as Path<T>, { message: f.message }))
      return null
    }
    return err.message
  }
  return 'Could not reach the server. Check that the API is running.'
}

export const passwordRule = { minLength: 10, hasLetter: /[A-Za-z]/, hasOther: /[0-9\W_]/ }
