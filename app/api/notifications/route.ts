import { type NextRequest, NextResponse } from "next/server"
import { getWorkspacesAdminClient, resolveWorkspaceUser } from "@/lib/workspaces"
import {
  getNotificationTargetTab,
  isValidNotificationType,
  type NotificationTargetTab,
} from "@/lib/notifications"
import {
  type DbNotificationRow,
  createServerNotifications,
  isNotificationsTableMissingError,
  mapDbNotification,
} from "@/lib/server-notifications"

export const dynamic = "force-dynamic"
export const revalidate = 0

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 })

/** Lists the authenticated user's synced notifications (newest first). */
export async function GET(request: NextRequest) {
  try {
    const supabase = getWorkspacesAdminClient()
    if (!supabase) {
      return NextResponse.json({ notifications: [], unreadCount: 0, tableMissing: true })
    }

    const user = await resolveWorkspaceUser(request, supabase)
    if (!user) return unauthorized()

    const { data, error } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50)

    if (error) {
      if (isNotificationsTableMissingError(error)) {
        return NextResponse.json({ notifications: [], unreadCount: 0, tableMissing: true })
      }
      console.error("[Notifications GET] Query error:", error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    const notifications = ((data || []) as DbNotificationRow[]).map(mapDbNotification)
    const unreadCount = notifications.filter((item) => !item.isRead).length

    return NextResponse.json({
      notifications,
      unreadCount,
      tableMissing: false,
    })
  } catch (error) {
    console.error("[Notifications GET] Unexpected error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

/** Creates a persisted notification for the authenticated user (deduped by eventKey). */
export async function POST(request: NextRequest) {
  try {
    const supabase = getWorkspacesAdminClient()
    if (!supabase) {
      return NextResponse.json({ persisted: false, tableMissing: true })
    }

    const user = await resolveWorkspaceUser(request, supabase)
    if (!user) return unauthorized()

    const body = await request.json()
    const { type, title, description, eventKey, targetTab, targetId } = body || {}

    if (!isValidNotificationType(type)) {
      return NextResponse.json({ error: "Invalid notification type" }, { status: 400 })
    }
    if (typeof title !== "string" || !title.trim() || typeof description !== "string" || !description.trim()) {
      return NextResponse.json({ error: "title and description are required" }, { status: 400 })
    }

    const resolvedTab = getNotificationTargetTab({
      type,
      targetTab: typeof targetTab === "string" ? (targetTab as NotificationTargetTab) : undefined,
    })

    const inserted = await createServerNotifications(supabase, [
      {
        userId: user.id,
        type,
        title: title.trim(),
        description: description.trim(),
        eventKey: typeof eventKey === "string" ? eventKey : undefined,
        targetTab: resolvedTab,
        targetId: typeof targetId === "string" ? targetId : undefined,
      },
    ])

    return NextResponse.json(
      {
        persisted: inserted.length > 0,
        notification: inserted[0] ? mapDbNotification(inserted[0]) : null,
      },
      { status: 201 },
    )
  } catch (error) {
    console.error("[Notifications POST] Unexpected error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

/** Marks one notification (`id`) or all notifications (`markAll: true`) as read. */
export async function PATCH(request: NextRequest) {
  try {
    const supabase = getWorkspacesAdminClient()
    if (!supabase) {
      return NextResponse.json({ success: true, tableMissing: true })
    }

    const user = await resolveWorkspaceUser(request, supabase)
    if (!user) return unauthorized()

    const body = await request.json()
    const markAll = Boolean(body?.markAll)
    const id = typeof body?.id === "string" ? body.id.trim() : ""

    if (!markAll && !id) {
      return NextResponse.json({ error: "Notification id or markAll is required" }, { status: 400 })
    }

    let query = supabase.from("notifications").update({ is_read: true }).eq("user_id", user.id)
    if (markAll) {
      query = query.eq("is_read", false)
    } else if (UUID_RE.test(id)) {
      query = query.eq("id", id)
    } else {
      query = query.eq("event_key", id)
    }

    const { error } = await query
    if (error) {
      if (isNotificationsTableMissingError(error)) {
        return NextResponse.json({ success: true, tableMissing: true })
      }
      console.error("[Notifications PATCH] Update error:", error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[Notifications PATCH] Unexpected error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}

/** Clears all read notifications (`clearRead=true`) or deletes one notification by `id`. */
export async function DELETE(request: NextRequest) {
  try {
    const supabase = getWorkspacesAdminClient()
    if (!supabase) {
      return NextResponse.json({ success: true, tableMissing: true })
    }

    const user = await resolveWorkspaceUser(request, supabase)
    if (!user) return unauthorized()

    const { searchParams } = new URL(request.url)
    const clearRead = searchParams.get("clearRead") === "true"
    const id = searchParams.get("id")?.trim() || ""

    if (!clearRead && !id) {
      return NextResponse.json({ error: "id or clearRead=true is required" }, { status: 400 })
    }

    let query = supabase.from("notifications").delete().eq("user_id", user.id)
    if (clearRead) {
      query = query.eq("is_read", true)
    } else if (UUID_RE.test(id)) {
      query = query.eq("id", id)
    } else {
      query = query.eq("event_key", id)
    }

    const { error } = await query
    if (error) {
      if (isNotificationsTableMissingError(error)) {
        return NextResponse.json({ success: true, tableMissing: true })
      }
      console.error("[Notifications DELETE] Delete error:", error)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("[Notifications DELETE] Unexpected error:", error)
    return NextResponse.json({ error: "Internal server error" }, { status: 500 })
  }
}
