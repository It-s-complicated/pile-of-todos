import type { InferOutput } from 'valibot'
import {
  boolean,
  maxLength,
  maxValue,
  minLength,
  minValue,
  nullable,
  number,
  object,
  optional,
  pipe,
  safeInteger,
  string,
} from 'valibot'

export const todoLabelSchema = pipe(
  string(),
  minLength(1, 'Label cannot be empty'),
  maxLength(500, 'Label must be at most 500 characters'),
)

const epochMillisecondsSchema = pipe(
  number(),
  safeInteger('Timestamp must be a safe integer'),
  minValue(0, 'Timestamp cannot be negative'),
  maxValue(253_402_300_799_999, 'Timestamp is out of range'),
)

export const todoSchema = object({
  id: pipe(string(), minLength(1)),
  label: todoLabelSchema,
  /** The ISO week's year and number; both null for the backlog. */
  weekYear: nullable(number()),
  weekNumber: nullable(number()),
  done: boolean(),
  archived: boolean(),
  createdAt: epochMillisecondsSchema,
  updatedAt: epochMillisecondsSchema,
  deviceId: nullable(string()),
  userId: optional(nullable(string()), null),
  deletedAt: optional(nullable(epochMillisecondsSchema), null),
})

export type Todo = InferOutput<typeof todoSchema>

const DEVICE_ID_STORAGE_KEY = 'pile-of-todos-device-id'

let deviceId: string | undefined

/**
 * A random ID per browser, generated once and kept in localStorage. It tags
 * mutations with the device that made them; it is not an identity.
 */
export function getCurrentDeviceId(): string {
  if (deviceId) {
    return deviceId
  }

  try {
    deviceId = localStorage.getItem(DEVICE_ID_STORAGE_KEY) ?? undefined

    if (!deviceId) {
      deviceId = crypto.randomUUID()
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId)
    }
  } catch {
    // Storage can be unavailable (private mode, tests); keep an in-memory ID.
    deviceId ??= crypto.randomUUID()
  }

  return deviceId
}
