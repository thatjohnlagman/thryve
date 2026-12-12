export const APP_TIME_ZONE = "Asia/Manila"
export const APP_LOCALE = "en-US"

function toValidDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined || value === "") return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatWithOptions(
  value: Date | string | number | null | undefined,
  options: Intl.DateTimeFormatOptions,
  fallback = "",
): string {
  const date = toValidDate(value)
  if (!date) return fallback
  return new Intl.DateTimeFormat(APP_LOCALE, {
    ...options,
    timeZone: APP_TIME_ZONE,
  }).format(date)
}

/** Formats time in Asia/Manila, e.g. `10:39 AM`. */
export function formatTimePH(value: Date | string | number | null | undefined, fallback = ""): string {
  return formatWithOptions(
    value,
    { hour: "2-digit", minute: "2-digit", hour12: true },
    fallback,
  )
}

/** Formats compact date + time in Asia/Manila, e.g. `Dec 12, 10:39 AM`. */
export function formatDateTimePH(value: Date | string | number | null | undefined, fallback = ""): string {
  return formatWithOptions(
    value,
    { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: true },
    fallback,
  )
}

/** Formats full readable date + time with PHT suffix in Asia/Manila, e.g. `Dec 12, 2026, 10:39 AM PHT`. */
export function formatFullDateTimePH(value: Date | string | number | null | undefined, fallback = ""): string {
  const formatted = formatWithOptions(
    value,
    {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    },
    fallback,
  )
  return formatted && formatted !== fallback ? `${formatted} PHT` : formatted
}

/** Formats date in Asia/Manila, e.g. `Dec 12, 2026`. */
export function formatDatePH(value: Date | string | number | null | undefined, fallback = ""): string {
  return formatWithOptions(
    value,
    { month: "short", day: "numeric", year: "numeric" },
    fallback,
  )
}

/** Formats short month/day in Asia/Manila, e.g. `Dec 12`. */
export function formatShortDatePH(value: Date | string | number | null | undefined, fallback = ""): string {
  return formatWithOptions(
    value,
    { month: "short", day: "numeric" },
    fallback,
  )
}

/** Formats full weekday date in Asia/Manila, e.g. `Saturday, December 12, 2026`. */
export function formatFullDatePH(value: Date | string | number | null | undefined, fallback = ""): string {
  return formatWithOptions(
    value,
    { weekday: "long", year: "numeric", month: "long", day: "numeric" },
    fallback,
  )
}

/** Returns `YYYY-MM-DD` calendar date key in Asia/Manila. */
export function getManilaDateKey(value: Date | string | number | null | undefined = new Date()): string {
  const date = toValidDate(value)
  if (!date) return ""
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
}
