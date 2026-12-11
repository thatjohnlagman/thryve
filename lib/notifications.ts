export const NOTIFICATION_TYPES = [
  "prototype-ready",
  "prototype-failed",
  "dashboard-ready",
  "team-announcement",
  "team-project",
  "team-member",
  "team-chat",
  "trend-discovered",
  "support-ticket",
] as const

export type NotificationType = (typeof NOTIFICATION_TYPES)[number]

export type NotificationTargetTab =
  | "prototypes"
  | "trends"
  | "utilities"
  | "ai-chat"
  | "teams"
  | "profile"

export interface AppNotification {
  id: string
  eventKey?: string
  type: NotificationType
  title: string
  description: string
  targetTab?: NotificationTargetTab
  targetId?: string
  createdAt: string
  isRead: boolean
}

export const NOTIFICATIONS_UPDATED_EVENT = "thryve:notifications-updated"

const STORAGE_KEY_PREFIX = "thryve.notifications."
const MAX_NOTIFICATIONS = 100

const VALID_TARGET_TABS: readonly NotificationTargetTab[] = [
  "prototypes",
  "trends",
  "utilities",
  "ai-chat",
  "teams",
  "profile",
]

function getStorageKey(userId?: string | null): string {
  return `${STORAGE_KEY_PREFIX}${userId || "guest"}`
}

export function isValidNotificationType(value: unknown): value is NotificationType {
  return typeof value === "string" && (NOTIFICATION_TYPES as readonly string[]).includes(value)
}

export function getNotificationTargetTab(
  notification: Pick<AppNotification, "type" | "targetTab">,
): NotificationTargetTab {
  if (notification.targetTab && VALID_TARGET_TABS.includes(notification.targetTab)) {
    return notification.targetTab
  }
  switch (notification.type) {
    case "prototype-ready":
    case "prototype-failed":
      return "prototypes"
    case "dashboard-ready":
      return "utilities"
    case "team-announcement":
    case "team-project":
    case "team-member":
    case "team-chat":
      return "teams"
    case "trend-discovered":
      return "trends"
    case "support-ticket":
      return "profile"
  }
}

function isAppNotification(value: unknown): value is AppNotification {
  if (typeof value !== "object" || value === null) return false
  const notification = value as Record<string, unknown>
  return (
    typeof notification.id === "string" &&
    isValidNotificationType(notification.type) &&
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
    window.localStorage.setItem(
      getStorageKey(userId),
      JSON.stringify(notifications.slice(0, MAX_NOTIFICATIONS)),
    )
    window.dispatchEvent(new Event(NOTIFICATIONS_UPDATED_EVENT))
  } catch (error) {
    console.error("[Notifications] Failed to save notifications:", error)
  }
}

function matchesSameNotification(
  existing: AppNotification,
  incoming: Pick<AppNotification, "id" | "eventKey">,
): boolean {
  if (existing.id === incoming.id) return true
  if (incoming.eventKey && existing.eventKey && existing.eventKey === incoming.eventKey) return true
  if (incoming.eventKey && existing.id === incoming.eventKey) return true
  if (existing.eventKey && existing.eventKey === incoming.id) return true
  return false
}

export function addNotification(
  notification: Pick<AppNotification, "id" | "type" | "title" | "description"> &
    Partial<Pick<AppNotification, "eventKey" | "targetTab" | "targetId" | "createdAt" | "isRead">>,
  userId?: string | null,
): AppNotification[] {
  const existing = getNotifications(userId)
  if (existing.some((item) => matchesSameNotification(item, notification))) return existing

  const entry: AppNotification = {
    id: notification.id,
    eventKey: notification.eventKey || notification.id,
    type: notification.type,
    title: notification.title,
    description: notification.description,
    targetTab: getNotificationTargetTab(notification),
    targetId: notification.targetId,
    createdAt: notification.createdAt || new Date().toISOString(),
    isRead: notification.isRead ?? false,
  }

  const next = [entry, ...existing].slice(0, MAX_NOTIFICATIONS)
  saveNotifications(next, userId)
  return next
}

export function mergeServerNotifications(
  serverItems: AppNotification[],
  userId?: string | null,
  authoritative = false,
): AppNotification[] {
  const local = getNotifications(userId)
  const validServer = serverItems.filter(isAppNotification)

  if (authoritative) {
    const serverKeys = new Set<string>()
    for (const item of validServer) {
      serverKeys.add(item.id)
      if (item.eventKey) serverKeys.add(item.eventKey)
    }

    // Keep only locally created entries not yet persisted on server if they don't collide
    const localOnly = local.filter(
      (item) => !serverKeys.has(item.id) && (!item.eventKey || !serverKeys.has(item.eventKey)),
    )
    const combined = [...validServer, ...localOnly]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, MAX_NOTIFICATIONS)
    saveNotifications(combined, userId)
    return combined
  }

  const combined = [...validServer]
  for (const item of local) {
    if (!combined.some((s) => matchesSameNotification(s, item))) {
      combined.push(item)
    }
  }
  combined.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  const bounded = combined.slice(0, MAX_NOTIFICATIONS)
  saveNotifications(bounded, userId)
  return bounded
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

export function clearReadNotificationsLocally(userId?: string | null): AppNotification[] {
  const current = getNotifications(userId)
  const next = current.filter((item) => !item.isRead)
  saveNotifications(next, userId)
  return next
}

export function getUnreadNotificationCount(userId?: string | null): number {
  return getNotifications(userId).filter((notification) => !notification.isRead).length
}

/** Fetches the authenticated user's notifications from `/api/notifications` and updates local cache. */
export async function syncNotificationsFromServer(
  accessToken?: string | null,
  userId?: string | null,
): Promise<AppNotification[]> {
  if (typeof window === "undefined" || !accessToken) {
    return getNotifications(userId)
  }
  try {
    const res = await fetch("/api/notifications", {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    })
    if (!res.ok) return getNotifications(userId)
    const data = await res.json()
    if (data?.tableMissing) return getNotifications(userId)
    const rows = Array.isArray(data?.notifications) ? (data.notifications as AppNotification[]) : []
    return mergeServerNotifications(rows, userId, true)
  } catch {
    return getNotifications(userId)
  }
}

/** Records a notification locally and persists it to `/api/notifications` when signed in. */
export async function pushNotification(
  notification: Pick<AppNotification, "id" | "type" | "title" | "description"> &
    Partial<Pick<AppNotification, "eventKey" | "targetTab" | "targetId">>,
  options?: { userId?: string | null; accessToken?: string | null },
): Promise<AppNotification[]> {
  const next = addNotification(notification, options?.userId)
  if (typeof window !== "undefined" && options?.accessToken) {
    fetch("/api/notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${options.accessToken}`,
      },
      body: JSON.stringify({
        eventKey: notification.eventKey || notification.id,
        type: notification.type,
        title: notification.title,
        description: notification.description,
        targetTab: getNotificationTargetTab(notification),
        targetId: notification.targetId,
      }),
    }).catch(() => null)
  }
  return next
}

/** Marks a notification read locally and syncs the change to `/api/notifications`. */
export async function markNotificationReadWithSync(
  id: string,
  options?: { userId?: string | null; accessToken?: string | null },
): Promise<AppNotification[]> {
  const next = markNotificationAsRead(id, options?.userId)
  if (typeof window !== "undefined" && options?.accessToken) {
    fetch("/api/notifications", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${options.accessToken}`,
      },
      body: JSON.stringify({ id }),
    }).catch(() => null)
  }
  return next
}

/** Marks all notifications read locally and syncs the change to `/api/notifications`. */
export async function markAllNotificationsReadWithSync(options?: {
  userId?: string | null
  accessToken?: string | null
}): Promise<AppNotification[]> {
  const next = markAllNotificationsAsRead(options?.userId)
  if (typeof window !== "undefined" && options?.accessToken) {
    fetch("/api/notifications", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${options.accessToken}`,
      },
      body: JSON.stringify({ markAll: true }),
    }).catch(() => null)
  }
  return next
}

/** Removes read notifications locally and from `/api/notifications`. */
export async function clearReadNotificationsWithSync(options?: {
  userId?: string | null
  accessToken?: string | null
}): Promise<AppNotification[]> {
  const next = clearReadNotificationsLocally(options?.userId)
  if (typeof window !== "undefined" && options?.accessToken) {
    fetch("/api/notifications?clearRead=true", {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${options.accessToken}`,
      },
    }).catch(() => null)
  }
  return next
}
