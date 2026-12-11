"use client"

import { useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Bell,
  CheckCheck,
  FolderKanban,
  Megaphone,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Ticket,
  Trash2,
  TrendingUp,
  UserPlus,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import {
  type AppNotification,
  type NotificationTargetTab,
  type NotificationType,
  clearReadNotificationsWithSync,
  getNotifications,
  getNotificationTargetTab,
  markAllNotificationsReadWithSync,
  markNotificationReadWithSync,
  NOTIFICATIONS_UPDATED_EVENT,
  syncNotificationsFromServer,
} from "@/lib/notifications"
import { isBrowserOnline } from "@/lib/offline-cache"

interface NotificationsScreenProps {
  userId: string | null
  accessToken?: string | null
  onBack: () => void
  onNavigate?: (tab: NotificationTargetTab, targetId?: string) => void
}

type NotificationFilter = "all" | "unread"

const TARGET_LABEL: Record<NotificationTargetTab, string> = {
  prototypes: "Open Prototypes",
  utilities: "Open Analysis",
  teams: "Open Workspaces",
  trends: "Open Trends",
  "ai-chat": "Open Chat Yve",
  profile: "Open Profile",
}

function getNotificationVisual(type: NotificationType) {
  switch (type) {
    case "prototype-failed":
      return { Icon: AlertTriangle, badgeClass: "bg-amber-100 text-amber-700" }
    case "dashboard-ready":
      return { Icon: BarChart3, badgeClass: "bg-blue-100 text-blue-700" }
    case "team-announcement":
      return { Icon: Megaphone, badgeClass: "bg-purple-100 text-purple-700" }
    case "team-project":
      return { Icon: FolderKanban, badgeClass: "bg-emerald-100 text-emerald-700" }
    case "team-member":
      return { Icon: UserPlus, badgeClass: "bg-indigo-100 text-indigo-700" }
    case "team-chat":
      return { Icon: MessageSquare, badgeClass: "bg-sky-100 text-sky-700" }
    case "trend-discovered":
      return { Icon: TrendingUp, badgeClass: "bg-orange-100 text-orange-700" }
    case "support-ticket":
      return { Icon: Ticket, badgeClass: "bg-rose-100 text-rose-700" }
    case "prototype-ready":
    default:
      return { Icon: Sparkles, badgeClass: "bg-red-100 text-red-700" }
  }
}

function formatRelativeTime(value: string): string {
  const timestamp = new Date(value).getTime()
  if (!Number.isFinite(timestamp)) return "Recently"

  const elapsedMinutes = Math.floor(Math.max(0, Date.now() - timestamp) / 60_000)
  if (elapsedMinutes < 1) return "Just now"
  if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`

  const elapsedHours = Math.floor(elapsedMinutes / 60)
  if (elapsedHours < 24) return `${elapsedHours}h ago`

  const elapsedDays = Math.floor(elapsedHours / 24)
  if (elapsedDays < 30) return `${elapsedDays}d ago`
  return `${Math.floor(elapsedDays / 30)}mo ago`
}

export function NotificationsScreen({
  userId,
  accessToken,
  onBack,
  onNavigate,
}: NotificationsScreenProps) {
  const [notifications, setNotifications] = useState<AppNotification[]>([])
  const [filter, setFilter] = useState<NotificationFilter>("all")
  const [syncing, setSyncing] = useState(false)

  useEffect(() => {
    const refreshNotifications = () => setNotifications(getNotifications(userId))
    refreshNotifications()
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, refreshNotifications)
    window.addEventListener("storage", refreshNotifications)

    return () => {
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, refreshNotifications)
      window.removeEventListener("storage", refreshNotifications)
    }
  }, [userId])

  useEffect(() => {
    if (!accessToken || !isBrowserOnline()) return
    setSyncing(true)
    syncNotificationsFromServer(accessToken, userId)
      .then(setNotifications)
      .finally(() => setSyncing(false))
  }, [accessToken, userId])

  const unreadCount = notifications.filter((notification) => !notification.isRead).length
  const readCount = notifications.length - unreadCount
  const visibleNotifications = useMemo(
    () => notifications.filter((notification) => filter === "all" || !notification.isRead),
    [filter, notifications],
  )

  const handleRefresh = async () => {
    if (!accessToken || !isBrowserOnline()) {
      setNotifications(getNotifications(userId))
      return
    }
    setSyncing(true)
    try {
      const next = await syncNotificationsFromServer(accessToken, userId)
      setNotifications(next)
    } finally {
      setSyncing(false)
    }
  }

  const handleNotificationClick = async (notification: AppNotification) => {
    const next = await markNotificationReadWithSync(notification.id, { userId, accessToken })
    setNotifications(next)
    if (onNavigate) {
      onNavigate(getNotificationTargetTab(notification), notification.targetId)
    }
  }

  const handleMarkAllRead = async () => {
    const next = await markAllNotificationsReadWithSync({ userId, accessToken })
    setNotifications(next)
  }

  const handleClearRead = async () => {
    const next = await clearReadNotificationsWithSync({ userId, accessToken })
    setNotifications(next)
  }

  return (
    <div className="min-h-screen bg-white pb-28 lg:pb-10">
      <div className="px-4 pt-16 lg:pt-4 lg:pl-8 xl:pl-12">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={onBack}
              aria-label="Back to previous screen"
              className="shrink-0 rounded-full"
            >
              <ArrowLeft className="h-5 w-5" />
            </Button>
            <div>
              <p className="text-sm font-medium text-gray-500">Activity</p>
              <h1 className="text-2xl font-bold text-gray-900 lg:text-3xl">Notifications</h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={handleRefresh}
              disabled={syncing}
              aria-label="Refresh notifications"
              title="Refresh notifications"
              className="h-9 w-9 rounded-full"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            </Button>
            {readCount > 0 && (
              <Button
                variant="ghost"
                onClick={handleClearRead}
                className="shrink-0 px-2.5 text-xs text-gray-600 hover:text-red-600 sm:text-sm"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Clear read
              </Button>
            )}
            <Button
              variant="outline"
              onClick={handleMarkAllRead}
              disabled={unreadCount === 0}
              className="shrink-0 px-3 text-xs sm:text-sm"
            >
              <CheckCheck className="h-4 w-4" />
              Mark all as read
            </Button>
          </div>
        </div>

        <div className="mb-4 flex border-b border-gray-200" role="tablist" aria-label="Notification filter">
          {(["all", "unread"] as const).map((tab) => {
            const selected = filter === tab
            const label = tab === "all" ? "All" : "Unread"
            const count = tab === "all" ? notifications.length : unreadCount
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setFilter(tab)}
                className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors ${
                  selected
                    ? "border-red-600 text-red-600"
                    : "border-transparent text-gray-500 hover:text-gray-800"
                }`}
              >
                {label}
                <span className="ml-1.5 text-xs">{count}</span>
              </button>
            )
          })}
        </div>

        {visibleNotifications.length > 0 ? (
          <div className="space-y-3">
            {visibleNotifications.map((notification) => {
              const { Icon, badgeClass } = getNotificationVisual(notification.type)
              const targetTab = getNotificationTargetTab(notification)
              return (
                <Card
                  key={notification.id}
                  className={`overflow-hidden transition-colors ${
                    notification.isRead
                      ? "border-gray-200 bg-white hover:bg-gray-50/70"
                      : "border-red-200 bg-red-50/60 hover:bg-red-50"
                  }`}
                >
                  <CardContent className="p-0">
                    <button
                      type="button"
                      onClick={() => handleNotificationClick(notification)}
                      aria-label={`Open notification: ${notification.title}`}
                      className="flex w-full cursor-pointer items-start gap-3 p-4 text-left"
                    >
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${badgeClass}`}>
                        <Icon className="h-5 w-5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-start justify-between gap-3">
                          <span className={`text-sm text-gray-900 ${notification.isRead ? "font-semibold" : "font-bold"}`}>
                            {notification.title}
                          </span>
                          <span className="flex shrink-0 items-center gap-2">
                            <span className="text-xs text-gray-500">
                              {formatRelativeTime(notification.createdAt)}
                            </span>
                            {!notification.isRead && (
                              <span
                                className="h-2.5 w-2.5 rounded-full bg-red-600"
                                aria-label="Unread"
                                title="Unread"
                              />
                            )}
                          </span>
                        </span>
                        <span className="mt-1 block text-sm leading-relaxed text-gray-600">
                          {notification.description}
                        </span>
                        {onNavigate && (
                          <span className="mt-1.5 inline-block text-xs font-medium text-[#7A1216]">
                            {TARGET_LABEL[targetTab]} →
                          </span>
                        )}
                      </span>
                    </button>
                  </CardContent>
                </Card>
              )
            })}
          </div>
        ) : (
          <div className="flex min-h-64 flex-col items-center justify-center rounded-2xl border border-dashed border-gray-300 bg-gray-50 px-6 text-center">
            <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-white text-gray-400 shadow-sm">
              <Bell className="h-6 w-6" />
            </span>
            <h2 className="font-semibold text-gray-900">
              {filter === "unread" && notifications.length > 0 ? "You're all caught up" : "No notifications yet"}
            </h2>
            <p className="mt-1 max-w-sm text-sm text-gray-500">
              {filter === "unread" && notifications.length > 0
                ? "You have no unread notifications."
                : "Updates about your prototypes, analytics dashboards, and team workspaces will appear here."}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
