import { afterEach, describe, expect, it, vi } from "vitest"
import {
  addNotification,
  getNotifications,
  getUnreadNotificationCount,
  markAllNotificationsAsRead,
  markNotificationAsRead,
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
})
