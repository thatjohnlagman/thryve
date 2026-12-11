export type NotificationType = "prototype-ready"

export interface AppNotification {
  id: string
  type: NotificationType
  title: string
  description: string
  createdAt: string
  isRead: boolean
}

export const NOTIFICATIONS_UPDATED_EVENT = "thryve:notifications-updated"

const STORAGE_KEY_PREFIX = "thryve.notifications."
const MAX_NOTIFICATIONS = 100

function getStorageKey(userId?: string | null): string {
  return `${STORAGE_KEY_PREFIX}${userId || "guest"}`
}

function isAppNotification(value: unknown): value is AppNotification {
  if (typeof value !== "object" || value === null) return false
  const notification = value as Record<string, unknown>
  return (
    typeof notification.id === "string" &&
    notification.type === "prototype-ready" &&
    typeof notification.title === "string" &&
    typeof notification.description === "string" &&
    typeof notification.createdAt === "string" &&
    typeof notification.isRead === "boolean"
  )
}

export function getNotifications(userId?: string | null): AppNotification[] {
  if (typeof window === "undefined") return []
  try {
    const stored = window.localStorage.getItem(getStorageKey(userId))
    if (!stored) return []
    const parsed: unknown = JSON.parse(stored)
    return Array.isArray(parsed) ? parsed.filter(isAppNotification) : []
  } catch (error) {
    console.error("[Notifications] Failed to read notifications:", error)
    return []
  }
}

function saveNotifications(notifications: AppNotification[], userId?: string | null): void {
  if (typeof window === "undefined") return
  try {
    window.localStorage.setItem(getStorageKey(userId), JSON.stringify(notifications))
    window.dispatchEvent(new Event(NOTIFICATIONS_UPDATED_EVENT))
  } catch (error) {
    console.error("[Notifications] Failed to save notifications:", error)
  }
}

export function addNotification(
  notification: Pick<AppNotification, "id" | "type" | "title" | "description">,
  userId?: string | null,
): AppNotification[] {
  const existing = getNotifications(userId)
  if (existing.some((item) => item.id === notification.id)) return existing

  const next = [
    { ...notification, createdAt: new Date().toISOString(), isRead: false },
    ...existing,
  ].slice(0, MAX_NOTIFICATIONS)
  saveNotifications(next, userId)
  return next
}

export function markNotificationAsRead(id: string, userId?: string | null): AppNotification[] {
  const current = getNotifications(userId)
  if (!current.some((item) => item.id === id && !item.isRead)) return current

  const next = current.map((item) => (item.id === id ? { ...item, isRead: true } : item))
  saveNotifications(next, userId)
  return next
}

export function markAllNotificationsAsRead(userId?: string | null): AppNotification[] {
  const current = getNotifications(userId)
  if (!current.some((item) => !item.isRead)) return current

  const next = current.map((item) => ({ ...item, isRead: true }))
  saveNotifications(next, userId)
  return next
}

export function getUnreadNotificationCount(userId?: string | null): number {
  return getNotifications(userId).filter((notification) => !notification.isRead).length
}
