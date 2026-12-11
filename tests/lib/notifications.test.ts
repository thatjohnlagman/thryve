import { afterEach, describe, expect, it, vi } from "vitest"
import {
  addNotification,
  clearReadNotificationsLocally,
  getNotifications,
  getNotificationTargetTab,
  getUnreadNotificationCount,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  mergeServerNotifications,
} from "@/lib/notifications"

function createMockStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      return store.get(key) ?? null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(key)
    },
    setItem(key: string, value: string) {
      store.set(key, value)
    },
  }
}

describe("notifications", () => {
  const storage = createMockStorage()

  afterEach(() => {
    storage.clear()
    vi.unstubAllGlobals()
  })

  it("persists unread notifications and avoids duplicate events", () => {
    vi.stubGlobal("window", { localStorage: storage, dispatchEvent: vi.fn() })

    const notification = {
      id: "prototype-ready-p1",
      type: "prototype-ready" as const,
      title: "Prototype Ready",
      description: "A prototype is ready to preview.",
    }

    addNotification(notification, "user-1")
    addNotification(notification, "user-1")

    expect(getNotifications("user-1")).toHaveLength(1)
    expect(getUnreadNotificationCount("user-1")).toBe(1)
  })

  it("marks individual and all notifications as read", () => {
    vi.stubGlobal("window", { localStorage: storage, dispatchEvent: vi.fn() })
    addNotification(
      {
        id: "prototype-ready-p1",
        type: "prototype-ready",
        title: "Prototype Ready",
        description: "A prototype is ready to preview.",
      },
      "user-1",
    )
    addNotification(
      {
        id: "prototype-ready-p2",
        type: "prototype-ready",
        title: "Prototype Ready",
        description: "Another prototype is ready to preview.",
      },
      "user-1",
    )

    markNotificationAsRead("prototype-ready-p1", "user-1")
    expect(getUnreadNotificationCount("user-1")).toBe(1)

    markAllNotificationsAsRead("user-1")
    expect(getUnreadNotificationCount("user-1")).toBe(0)
  })

  it("keeps notifications scoped to each user", () => {
    vi.stubGlobal("window", { localStorage: storage, dispatchEvent: vi.fn() })
    addNotification(
      {
        id: "prototype-ready-p1",
        type: "prototype-ready",
        title: "Prototype Ready",
        description: "A prototype is ready to preview.",
      },
      "user-1",
    )

    expect(getNotifications("user-2")).toEqual([])
  })

  it("maps notification types to target navigation tabs and merges server items cleanly", () => {
    vi.stubGlobal("window", { localStorage: storage, dispatchEvent: vi.fn() })

    expect(getNotificationTargetTab({ type: "prototype-ready" })).toBe("prototypes")
    expect(getNotificationTargetTab({ type: "dashboard-ready" })).toBe("utilities")
    expect(getNotificationTargetTab({ type: "team-announcement" })).toBe("teams")
    expect(getNotificationTargetTab({ type: "trend-discovered" })).toBe("trends")
    expect(getNotificationTargetTab({ type: "support-ticket" })).toBe("profile")

    addNotification(
      {
        id: "local-1",
        eventKey: "dashboard-ready-u1",
        type: "dashboard-ready",
        title: "Analytics Dashboard Ready",
        description: "Local copy",
      },
      "user-1",
    )

    const merged = mergeServerNotifications(
      [
        {
          id: "server-uuid-1",
          eventKey: "dashboard-ready-u1",
          type: "dashboard-ready",
          title: "Analytics Dashboard Ready",
          description: "Synced from server",
          targetTab: "utilities",
          createdAt: "2026-12-11T12:00:00Z",
          isRead: true,
        },
        {
          id: "server-uuid-2",
          eventKey: "team-announcement-a1",
          type: "team-announcement",
          title: "Announcement: Demo",
          description: "Teammate posted an update.",
          targetTab: "teams",
          createdAt: "2026-12-11T13:00:00Z",
          isRead: false,
        },
      ],
      "user-1",
      true,
    )

    expect(merged).toHaveLength(2)
    expect(merged[0].title).toBe("Announcement: Demo")
    expect(getUnreadNotificationCount("user-1")).toBe(1)

    const remaining = clearReadNotificationsLocally("user-1")
    expect(remaining).toHaveLength(1)
    expect(remaining[0].id).toBe("server-uuid-2")
  })
})
