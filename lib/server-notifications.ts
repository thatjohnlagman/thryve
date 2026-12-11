import type { SupabaseClient } from "@supabase/supabase-js"
import {
  type AppNotification,
  type NotificationTargetTab,
  type NotificationType,
  getNotificationTargetTab,
} from "@/lib/notifications"
import { sanitizeString } from "@/lib/security"

export interface ServerNotificationInput {
  userId: string
  eventKey?: string
  type: NotificationType
  title: string
  description: string
  targetTab?: NotificationTargetTab
  targetId?: string
}

export interface DbNotificationRow {
  id: string
  user_id: string
  event_key?: string | null
  type: NotificationType
  title: string
  description: string
  target_tab?: NotificationTargetTab | null
  target_id?: string | null
  is_read: boolean
  created_at: string
}

/** Converts a database `notifications` row into the UI `AppNotification` shape. */
export function mapDbNotification(row: DbNotificationRow): AppNotification {
  return {
    id: row.id,
    eventKey: row.event_key || undefined,
    type: row.type,
    title: row.title,
    description: row.description,
    targetTab: getNotificationTargetTab({
      type: row.type,
      targetTab: row.target_tab || undefined,
    }),
    targetId: row.target_id || undefined,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
  }
}

/** True when Supabase indicates the `notifications` table migration has not been applied yet. */
export function isNotificationsTableMissingError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === "42P01" || Boolean(error.message?.includes("notifications")) && Boolean(error.message?.includes("does not exist"))
}

/**
 * Safely inserts server-side notifications for one or more users.
 * Swallows duplicate `event_key` conflicts (`23505`) and missing-table states so callers never fail.
 */
export async function createServerNotifications(
  supabase: SupabaseClient | null | undefined,
  entries: ServerNotificationInput[],
): Promise<DbNotificationRow[]> {
  if (!supabase || entries.length === 0) return []

  const inserted: DbNotificationRow[] = []
  for (const entry of entries) {
    if (!entry.userId) continue
    try {
      const cleanTitle = sanitizeString(entry.title, { maxLength: 160 })
      const cleanDescription = sanitizeString(entry.description, { maxLength: 600 })
      if (!cleanTitle || !cleanDescription) continue

      const payload: Record<string, unknown> = {
        user_id: entry.userId,
        type: entry.type,
        title: cleanTitle,
        description: cleanDescription,
        target_tab: getNotificationTargetTab(entry),
        is_read: false,
      }
      if (entry.eventKey) payload.event_key = sanitizeString(entry.eventKey, { maxLength: 160 })
      if (entry.targetId) payload.target_id = sanitizeString(entry.targetId, { maxLength: 120 })

      const { data, error } = await supabase.from("notifications").insert(payload).select().single()
      if (error) {
        // Ignore duplicate event_key (23505) or unmigrated table errors silently
        if (error.code === "23505" || isNotificationsTableMissingError(error)) {
          continue
        }
        console.warn("[ServerNotifications] Insert warning:", error.message)
        continue
      }
      if (data) inserted.push(data as DbNotificationRow)
    } catch (err) {
      console.warn("[ServerNotifications] Unexpected insert error:", err)
    }
  }
  return inserted
}

/** Emits a notification to every active member of a team except the user who performed the action. */
export async function notifyTeamMembers(
  supabase: SupabaseClient | null | undefined,
  params: {
    teamId: string
    actorUserId: string
    eventKeyPrefix: string
    type: NotificationType
    title: string
    description: string
    targetId?: string
  },
): Promise<void> {
  if (!supabase || !params.teamId) return
  try {
    const { data: members, error } = await supabase
      .from("team_members")
      .select("user_id")
      .eq("team_id", params.teamId)
      .eq("is_active", true)

    if (error || !Array.isArray(members)) return

    const recipientIds = Array.from(
      new Set(
        members
          .map((m: { user_id?: string | null }) => m.user_id)
          .filter((uid): uid is string => Boolean(uid) && uid !== params.actorUserId),
      ),
    )

    if (recipientIds.length === 0) return

    await createServerNotifications(
      supabase,
      recipientIds.map((uid) => ({
        userId: uid,
        eventKey: params.eventKeyPrefix,
        type: params.type,
        title: params.title,
        description: params.description,
        targetTab: "teams",
        targetId: params.targetId || params.teamId,
      })),
    )
  } catch (err) {
    console.warn("[ServerNotifications] notifyTeamMembers warning:", err)
  }
}
