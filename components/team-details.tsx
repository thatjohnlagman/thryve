"use client"

import { useState, useEffect, useRef } from "react"
import {
  ArrowLeft,
  MoreVertical,
  Pin,
  PinOff,
  Menu,
  Eye,
  Users,
  MessageCircle,
  Plus,
  Send,
  Wifi,
  WifiOff,
  Edit2,
  Trash2,
  UserMinus,
  RefreshCw,
} from "lucide-react"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { WebBrowserModal } from "@/components/web-browser-modal"
import { createClient } from "@/lib/supabase"
import { formatTimePH } from "@/lib/datetime"
import { getCachedTeamDetails, saveCachedTeamDetails } from "@/lib/offline-cache"

interface CachedTeamDetailsBundle {
  announcements: any[]
  projects: any[]
  members: any[]
  messages: any[]
  currentUserId: string | null
  teamCreatedBy: string | null
  isLeader: boolean
}

interface TeamDetailsProps {
  team: any
  onBack: () => void
}

export function TeamDetails({ team, onBack }: TeamDetailsProps) {
  const [showMembersSheet, setShowMembersSheet] = useState(false)
  const [showChatSheet, setShowChatSheet] = useState(false)
  const [webBrowserUrl, setWebBrowserUrl] = useState<string | null>(null)
  const [chatMessage, setChatMessage] = useState("")
  const [showAddAnnouncement, setShowAddAnnouncement] = useState(false)
  const [newAnnouncementTitle, setNewAnnouncementTitle] = useState("")
  const [newAnnouncementDescription, setNewAnnouncementDescription] = useState("")
  const [showAllProjects, setShowAllProjects] = useState(false)
  const [showCreateProject, setShowCreateProject] = useState(false)
  const [showEditProject, setShowEditProject] = useState(false)
  const [newProject, setNewProject] = useState({
    title: "",
    issue: "",
    reason: "",
    category: "General",
    priority: "Medium",
    url: "",
  })
  const [editProject, setEditProject] = useState({
    id: "",
    title: "",
    issue: "",
    reason: "",
    category: "General",
    priority: "Medium",
    url: "",
  })

  const initialCached = getCachedTeamDetails<CachedTeamDetailsBundle>(team?.id)

  const [announcements, setAnnouncements] = useState<any[]>(() => initialCached?.announcements || [])
  const [chatMessages, setChatMessages] = useState<any[]>(() => initialCached?.messages || [])
  const [pinnedProjects, setPinnedProjects] = useState<any[]>(() =>
    (initialCached?.projects || []).filter((p: any) => p.is_pinned),
  )
  const [allProjects, setAllProjects] = useState<any[]>(() => initialCached?.projects || [])
  const [members, setMembers] = useState<any[]>(() => initialCached?.members || [])
  const [currentUserId, setCurrentUserId] = useState<string | null>(() => initialCached?.currentUserId || null)
  const [teamCreatedBy, setTeamCreatedBy] = useState<string | null>(() => initialCached?.teamCreatedBy || null)
  const [isLeader, setIsLeader] = useState(() => Boolean(initialCached?.isLeader))
  const [loading, setLoading] = useState(() => !initialCached)
  const [isLive, setIsLive] = useState(false)
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [showHeaderMenu, setShowHeaderMenu] = useState(false)
  const [workspaceName, setWorkspaceName] = useState(team?.name || "Workspace")
  const [showRenameModal, setShowRenameModal] = useState(false)
  const [renameInput, setRenameInput] = useState(team?.name || "")
  const [confirmDeleteWorkspace, setConfirmDeleteWorkspace] = useState(false)
  const [projectToDelete, setProjectToDelete] = useState<{ id: string; title: string } | null>(null)
  const [projectToTogglePin, setProjectToTogglePin] = useState<{ id: string; title: string; isPinned: boolean } | null>(null)
  const [memberToRemove, setMemberToRemove] = useState<{ id: string; name: string } | null>(null)
  const [attachableItems, setAttachableItems] = useState<{ label: string; title: string; description: string; category: string; url: string }[]>([])

  const subscriptionRef = useRef<any>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)
  const chatScrollRef = useRef<HTMLDivElement>(null)
  const pullStartYRef = useRef<number | null>(null)
  const [pullDistance, setPullDistance] = useState(0)
  const [isRefreshingChat, setIsRefreshingChat] = useState(false)

  const CHAT_PULL_THRESHOLD = 64
  const CHAT_PULL_MAX = 96

  useEffect(() => {
    if (team?.id) {
      const cached = getCachedTeamDetails<CachedTeamDetailsBundle>(team.id)
      if (cached) {
        setAnnouncements(cached.announcements || [])
        setAllProjects(cached.projects || [])
        setPinnedProjects((cached.projects || []).filter((p: any) => p.is_pinned))
        setMembers(cached.members || [])
        setChatMessages(cached.messages || [])
        setCurrentUserId(cached.currentUserId || null)
        setTeamCreatedBy(cached.teamCreatedBy || null)
        setIsLeader(Boolean(cached.isLeader))
        setLoading(false)
      }
      fetchTeamData(Boolean(cached))
      setupRealtimeSubscription()
    }

    return () => {
      if (subscriptionRef.current) {
        subscriptionRef.current.unsubscribe()
      }
    }
  }, [team?.id])

  useEffect(() => {
    if (showChatSheet && chatEndRef.current) {
      chatEndRef.current.scrollIntoView({ behavior: "smooth" })
    }
  }, [chatMessages, showChatSheet])

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    try {
      const supabaseClient = createClient()
      const {
        data: { session },
      } = await supabaseClient.auth.getSession()
      if (session?.access_token) {
        return { Authorization: `Bearer ${session.access_token}` }
      }
    } catch {
      // Guest fallback
    }
    return {}
  }

  const setupRealtimeSubscription = async () => {
    try {
      const supabaseClient = createClient()
      const channel = supabaseClient
        .channel(`team-realtime-${team.id}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "team_chat_messages",
          },
          async (payload) => {
            if (payload.new.team_id !== team.id) return
            await fetchTeamData(true)
          },
        )
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "team_announcements",
            filter: `team_id=eq.${team.id}`,
          },
          async () => {
            await fetchTeamData(true)
          },
        )
        .subscribe((status) => {
          setIsLive(status === "SUBSCRIBED")
        })

      subscriptionRef.current = channel
    } catch (error) {
      console.error("Error setting up real-time subscription:", error)
      setIsLive(false)
    }
  }

  const fetchTeamData = async (silent = false) => {
    if (!silent) setLoading(true)
    try {
      const headers = await getAuthHeaders()
      const res = await fetch(`/api/workspaces?teamId=${encodeURIComponent(team.id)}`, {
        headers,
        cache: "no-store",
      })
      if (!res.ok) return
      const data = await res.json()
      const nextAnnouncements = Array.isArray(data.announcements) ? data.announcements : announcements
      const nextProjects = Array.isArray(data.projects) ? data.projects : allProjects
      const nextMembers = Array.isArray(data.members) ? data.members : members
      const nextMessages = Array.isArray(data.messages) ? data.messages : chatMessages
      const nextUserId = "currentUserId" in data ? data.currentUserId || null : currentUserId
      const nextCreatedBy = "teamCreatedBy" in data ? data.teamCreatedBy || null : teamCreatedBy
      const nextIsLeader = typeof data.isLeader === "boolean" ? data.isLeader : isLeader

      if (Array.isArray(data.announcements)) setAnnouncements(data.announcements)
      if (Array.isArray(data.projects)) {
        setAllProjects(data.projects)
        setPinnedProjects(data.projects.filter((p: any) => p.is_pinned))
      }
      if (Array.isArray(data.members)) setMembers(data.members)
      if (Array.isArray(data.messages)) setChatMessages(data.messages)
      if ("currentUserId" in data) setCurrentUserId(data.currentUserId || null)
      if ("teamCreatedBy" in data) setTeamCreatedBy(data.teamCreatedBy || null)
      if (typeof data.isLeader === "boolean") setIsLeader(data.isLeader)

      saveCachedTeamDetails<CachedTeamDetailsBundle>(team.id, {
        announcements: nextAnnouncements,
        projects: nextProjects,
        members: nextMembers,
        messages: nextMessages,
        currentUserId: nextUserId,
        teamCreatedBy: nextCreatedBy,
        isLeader: nextIsLeader,
      })
    } catch (error) {
      console.error("Error fetching team data:", error)
    } finally {
      if (!silent) setLoading(false)
    }
  }

  const fetchMessages = async () => {
    setMessagesLoading(true)
    try {
      await fetchTeamData(true)
    } finally {
      setMessagesLoading(false)
    }
  }

  const handleManualChatRefresh = async () => {
    if (isRefreshingChat) return
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setPullDistance(0)
      toast.info("You're offline. Showing cached messages.")
      return
    }
    setIsRefreshingChat(true)
    try {
      await fetchTeamData(true)
    } finally {
      setIsRefreshingChat(false)
      setPullDistance(0)
    }
  }

  const handleChatTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isRefreshingChat || e.touches.length !== 1) return
    const container = chatScrollRef.current
    if (!container || container.scrollTop > 0) {
      pullStartYRef.current = null
      return
    }
    pullStartYRef.current = e.touches[0].clientY
  }

  const handleChatTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pullStartYRef.current === null || isRefreshingChat || e.touches.length !== 1) return
    const container = chatScrollRef.current
    if (!container || container.scrollTop > 0) {
      pullStartYRef.current = null
      setPullDistance(0)
      return
    }
    const delta = e.touches[0].clientY - pullStartYRef.current
    if (delta > 0) {
      setPullDistance(Math.min(CHAT_PULL_MAX, delta * 0.55))
    } else if (pullDistance > 0) {
      setPullDistance(0)
    }
  }

  const handleChatTouchEnd = () => {
    if (pullStartYRef.current === null) return
    pullStartYRef.current = null
    if (pullDistance >= CHAT_PULL_THRESHOLD) {
      handleManualChatRefresh()
    } else {
      setPullDistance(0)
    }
  }

  const handleSendMessage = async () => {
    if (!chatMessage.trim()) return

    const tempMessage = {
      id: `temp-${Date.now()}`,
      user: "You",
      message: chatMessage.trim(),
      timestamp: formatTimePH(new Date()),
      isUser: true,
      created_at: new Date().toISOString(),
    }

    setChatMessages((prev) => [...prev, tempMessage])
    const messageToSend = chatMessage
    setChatMessage("")

    try {
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "sendMessage",
          teamId: team.id,
          message: messageToSend,
        }),
      })

      const data = await res.json()
      if (!res.ok || !data.success || !data.message) {
        throw new Error(data.error || "Failed to send message")
      }

      setChatMessages((prev) => prev.map((m) => (m.id === tempMessage.id ? data.message : m)))
    } catch (error) {
      console.error("Error sending message:", error)
      setChatMessages((prev) => prev.filter((msg) => msg.id !== tempMessage.id))
      setChatMessage(messageToSend)
    }
  }

  const handleAddAnnouncement = async () => {
    if (!newAnnouncementTitle.trim() || !newAnnouncementDescription.trim()) return

    try {
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "addAnnouncement",
          teamId: team.id,
          title: newAnnouncementTitle.trim(),
          description: newAnnouncementDescription.trim(),
        }),
      })

      const data = await res.json()
      if (!res.ok || !data.success || !data.announcement) {
        throw new Error(data.error || "Failed to add announcement")
      }

      setAnnouncements((prev) => [data.announcement, ...prev])
      setNewAnnouncementTitle("")
      setNewAnnouncementDescription("")
      setShowAddAnnouncement(false)
    } catch (error) {
      console.error("Error adding announcement:", error)
    }
  }

  const handleCreateProject = async () => {
    if (!newProject.title.trim()) return

    try {
      setLoading(true)
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "createProject",
          teamId: team.id,
          title: newProject.title.trim(),
          issue: newProject.issue.trim(),
          reason: newProject.reason.trim(),
          category: newProject.category || "General",
          priority: newProject.priority || "Medium",
          url: newProject.url.trim(),
        }),
      })

      const data = await res.json()
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to create project")
      }

      setNewProject({
        title: "",
        issue: "",
        reason: "",
        category: "General",
        priority: "Medium",
        url: "",
      })
      setShowCreateProject(false)
      await fetchTeamData(true)
    } catch (error) {
      console.error("Error creating project:", error)
    } finally {
      setLoading(false)
    }
  }

  const openEditProject = (project: any) => {
    setEditProject({
      id: project.id,
      title: project.title || "",
      issue: project.issue || "",
      reason: project.reason || "",
      category: project.category || "General",
      priority: project.priority || "Medium",
      url: project.url || "",
    })
    setShowEditProject(true)
  }

  const handleUpdateProject = async () => {
    if (!editProject.id || !editProject.title.trim()) return
    try {
      setLoading(true)
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "updateProject",
          teamId: team.id,
          projectId: editProject.id,
          title: editProject.title.trim(),
          issue: editProject.issue.trim(),
          reason: editProject.reason.trim(),
          category: editProject.category,
          priority: editProject.priority,
          url: editProject.url.trim(),
        }),
      })
      if (res.ok) {
        await fetchTeamData(true)
        setShowEditProject(false)
      }
    } catch (e) {
      console.error("Error updating project", e)
    } finally {
      setLoading(false)
    }
  }

  const handleTogglePin = async (projectId: string, currentPinStatus: boolean) => {
    try {
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "togglePin",
          teamId: team.id,
          projectId,
          currentPinStatus,
        }),
      })
      if (res.ok) {
        await fetchTeamData(true)
        toast.success(currentPinStatus ? "Project unpinned" : "Project pinned")
      } else {
        toast.error("Failed to update pin status")
      }
    } catch (error) {
      console.error("Error toggling pin status:", error)
      toast.error("Failed to update pin status")
    }
  }

  const handleDeleteProject = async (projectId: string) => {
    try {
      setLoading(true)
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "deleteProject",
          teamId: team.id,
          projectId,
        }),
      })
      if (res.ok) {
        await fetchTeamData(true)
      }
    } catch (error) {
      console.error("Error deleting project:", error)
    } finally {
      setLoading(false)
    }
  }

  const handleLeaveWorkspace = async () => {
    try {
      setLoading(true)
      const headers = await getAuthHeaders()
      await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "leaveTeam",
          teamId: team.id,
        }),
      })
      toast.success("Left workspace")
      onBack()
    } catch (error) {
      console.error("Error leaving workspace:", error)
      toast.error("Failed to leave workspace")
    } finally {
      setLoading(false)
    }
  }

  const handleRenameWorkspace = async () => {
    if (!renameInput.trim()) return
    try {
      setLoading(true)
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "renameTeam",
          teamId: team.id,
          name: renameInput.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to rename")
      setWorkspaceName(renameInput.trim())
      setShowRenameModal(false)
      toast.success("Workspace renamed")
    } catch (err: any) {
      toast.error(err?.message || "Failed to rename workspace")
    } finally {
      setLoading(false)
    }
  }

  const handleDeleteWorkspace = async () => {
    try {
      setLoading(true)
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "deleteTeam",
          teamId: team.id,
        }),
      })
      if (!res.ok) throw new Error("Failed to delete workspace")
      toast.success("Workspace deleted")
      onBack()
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete workspace")
    } finally {
      setLoading(false)
      setConfirmDeleteWorkspace(false)
    }
  }

  const handleRemoveMember = async (memberId: string, memberName: string) => {
    try {
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          action: "removeMember",
          teamId: team.id,
          memberId,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || "Failed to remove member")
      setMembers((prev) => prev.filter((m) => m.id !== memberId))
      toast.success(`Removed ${memberName}`)
    } catch (err: any) {
      toast.error(err?.message || "Failed to remove member")
    }
  }

  useEffect(() => {
    if (!showCreateProject && !showEditProject) return
    const loadAttachableItems = async () => {
      try {
        const headers = await getAuthHeaders()
        const [protoRes, utilRes] = await Promise.all([
          fetch("/api/prototypes/generate", { headers, cache: "no-store" }),
          fetch("/api/utilities", { headers, cache: "no-store" }),
        ])
        const items: { label: string; title: string; description: string; category: string; url: string }[] = []
        if (protoRes.ok) {
          const pj = await protoRes.json()
          for (const p of pj.prototypes || []) {
            if (p.status === "Ready") {
              items.push({
                label: `[Prototype] ${p.title}`,
                title: p.title,
                description: p.description || "Interactive Prototype",
                category: "Development",
                url: p.v0_url || `/api/prototypes/preview/${p.id}`,
              })
            }
          }
        }
        if (utilRes.ok) {
          const uj = await utilRes.json()
          for (const u of uj.utilities || []) {
            if (u.status === "ready") {
              items.push({
                label: `[Dashboard] ${u.file_name}`,
                title: `${u.file_name} Dashboard`,
                description: `Analytics dashboard for ${u.file_name}`,
                category: "Research",
                url: u.dashboard_url || `/api/utilities/dashboard/${u.id}`,
              })
            }
          }
        }
        setAttachableItems(items)
      } catch {
        // Non-critical convenience picker
      }
    }
    loadAttachableItems()
  }, [showCreateProject, showEditProject])

  const pinnedProject = pinnedProjects.length > 0 ? pinnedProjects[0] : null

  return (
    <>
      <div className="min-h-screen bg-white relative z-10">
        <div className="flex items-center justify-between gap-2 p-4 pr-28 lg:pr-4 border-b border-gray-200 bg-white relative z-20">
          <Button variant="ghost" size="sm" onClick={onBack} className="p-2 shrink-0">
            <ArrowLeft size={20} />
          </Button>
          <h2 className="min-w-0 flex-1 truncate text-center text-lg lg:text-3xl font-semibold lg:font-bold">
            {workspaceName}
          </h2>
          <div className="relative shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setShowHeaderMenu((prev) => !prev)}
              className="p-2"
              aria-label="Workspace options"
            >
              <MoreVertical size={20} />
            </Button>
            {showHeaderMenu && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setShowHeaderMenu(false)} />
                <div className="absolute right-0 top-full mt-1 w-48 bg-white rounded-xl shadow-lg border border-gray-200 py-1.5 z-30">
                  <button
                    onClick={() => {
                      setShowHeaderMenu(false)
                      setShowInviteModal(true)
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    Invite Members
                  </button>
                  <button
                    onClick={() => {
                      setShowHeaderMenu(false)
                      setShowAllProjects(true)
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    All Projects
                  </button>
                  <button
                    onClick={() => {
                      setShowHeaderMenu(false)
                      setShowMembersSheet(true)
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    Workspace Members
                  </button>
                  <button
                    onClick={() => {
                      setShowHeaderMenu(false)
                      setRenameInput(workspaceName)
                      setShowRenameModal(true)
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
                  >
                    Rename Workspace
                  </button>
                  <button
                    onClick={() => {
                      setShowHeaderMenu(false)
                      handleLeaveWorkspace()
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-orange-600 hover:bg-orange-50 border-t border-gray-100 mt-1 pt-2"
                  >
                    Leave Workspace
                  </button>
                  <button
                    onClick={() => {
                      setShowHeaderMenu(false)
                      setConfirmDeleteWorkspace(true)
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-red-600 hover:bg-red-50"
                  >
                    Delete Workspace
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        <div className="overflow-y-auto pb-24 relative z-10" style={{ height: "calc(100vh - 73px)" }}>
          <div className="p-4 space-y-6">
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <h3 className="text-2xl lg:text-3xl font-bold text-red-600">Pinned Project</h3>
                  <Pin size={20} className="text-red-600" />
                </div>
                <Button variant="outline" size="sm" onClick={() => setShowAllProjects(true)} className="text-sm">
                  <Menu size={16} className="mr-1" />
                  All Projects
                </Button>
              </div>

              {pinnedProject ? (
                <Card className="shadow-lg hover:shadow-xl transition-shadow duration-200 border-0 bg-white relative lg:mx-0 lg:w-full lg:pb-4 lg:min-h-[560px]">
                  <CardHeader className="pb-3">
                    <div className="flex items-start justify-between">
                      <CardTitle className="text-xl lg:text-3xl font-bold text-gray-900 pr-8 flex-1">{pinnedProject.title}</CardTitle>
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setProjectToTogglePin({
                              id: pinnedProject.id,
                              title: pinnedProject.title,
                              isPinned: true,
                            })
                          }
                          className="text-red-600 hover:text-red-700 hover:bg-red-50"
                          title="Unpin"
                        >
                          <PinOff size={16} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openEditProject(pinnedProject)}
                          className="text-red-600 hover:text-red-700 hover:bg-red-50"
                          title="Edit Project"
                        >
                          <MoreVertical size={16} />
                        </Button>
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="pt-0 space-y-4">
                    {pinnedProject.url && (
                      <div className="border border-gray-200 rounded-lg overflow-hidden relative lg:max-h-[420px]">
                        <div className="aspect-video relative lg:aspect-auto lg:h-[400px]">
                          <iframe
                            src={pinnedProject.url}
                            className="w-full h-full border-0"
                            title="Prototype Preview"
                            sandbox="allow-scripts allow-same-origin"
                          />
                          <div className="absolute inset-0 flex items-center justify-center">
                            <Button
                              size="icon"
                              onClick={() => setWebBrowserUrl(pinnedProject.url)}
                              className="w-12 h-12 bg-black/70 hover:bg-black/80 text-white rounded-full"
                            >
                              <Eye size={16} />
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}

                    <div className="space-y-3">
            {pinnedProject.issue && (
                        <>
              <p className="text-sm lg:text-lg text-gray-700 font-medium">Issue:</p>
              <p className="text-sm lg:text-lg text-gray-600">{pinnedProject.issue}</p>
                        </>
                      )}

            {pinnedProject.reason && (
                        <>
              <p className="text-sm lg:text-lg text-gray-700 font-medium">Reason:</p>
              <p className="text-sm lg:text-lg text-gray-600">{pinnedProject.reason}</p>
                        </>
                      )}
                    </div>

                    {pinnedProject.url && (
                      <Button
                        onClick={() => setWebBrowserUrl(pinnedProject.url)}
            className="w-full bg-red-600 hover:bg-red-700 text-white lg:text-lg"
                      >
                        <Eye className="w-4 h-4 mr-2" />
                        View Details
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ) : (
                <Card className="shadow-lg border-2 border-dashed border-gray-300 bg-gray-50">
                  <CardContent className="p-8 text-center">
                    <Pin size={48} className="text-gray-400 mx-auto mb-4" />
                    <h4 className="text-lg font-medium text-gray-600 mb-2">No Pinned Project</h4>
                    <p className="text-sm text-gray-500 mb-4">Pin a project to showcase your team's work</p>
                    <div className="space-y-2">
                      <Button
                        onClick={() => setShowAllProjects(true)}
                        className="bg-red-600 hover:bg-red-700 text-white w-full"
                      >
                        View All Projects
                      </Button>
                      <Button onClick={() => setShowCreateProject(true)} variant="outline" className="w-full">
                        Create New Project
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <Card
                className="cursor-pointer hover:shadow-md transition-all duration-200 border-2 border-gray-200 bg-white hover:bg-red-50 hover:border-red-300"
                onClick={() => setShowMembersSheet(true)}
              >
                <CardContent className="p-4 text-center">
                  <div className="w-12 h-12 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-2 group-hover:bg-red-50">
                    <Users size={20} className="text-gray-600 stroke-red-500 hover:text-red-600" />
                  </div>
                  <h4 className="font-medium text-gray-900 lg:text-xl">View Members</h4>
                  <p className="text-sm lg:text-lg text-gray-600">
                    {loading && members.length === 0
                      ? team?.member_count
                        ? `${team.member_count} members`
                        : "Loading..."
                      : `${members.length} members`}
                  </p>
                </CardContent>
              </Card>

              <Card
                className="cursor-pointer hover:shadow-md transition-all duration-200 border-2 border-gray-200 bg-white hover:bg-red-50 hover:border-red-300"
                onClick={() => setShowChatSheet(true)}
              >
                <CardContent className="p-4 text-center">
                  <div className="w-12 h-12 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-2 group-hover:bg-red-50">
                    <MessageCircle size={20} className="text-gray-600 stroke-red-500 hover:text-red-600" />
                  </div>
                  <h4 className="font-medium text-gray-900 lg:text-xl">View Chat</h4>
                  <p className="text-sm lg:text-lg text-gray-600">
                    {loading && chatMessages.length === 0 ? "Loading..." : `${chatMessages.length} messages`}
                  </p>
                </CardContent>
              </Card>
            </div>

            <div>
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-xl lg:text-3xl font-bold text-gray-900">Announcement/Progress</h3>
                <Button
                  size="sm"
                  variant="outline"
                  className="text-sm bg-transparent border-gray-300"
                  onClick={() => setShowAddAnnouncement(true)}
                >
                  <Plus size={16} className="mr-1" />
                  Add New
                </Button>
              </div>

              <div className="relative">
                {announcements.length > 0 ? (
                  announcements.map((announcement, index) => (
                    <div key={announcement.id} className="relative">
                      <Card
                        className="border border-[#E8E8E8] mb-6 relative z-10 shadow-sm hover:shadow-md transition-all duration-200"
                        style={{ backgroundColor: "rgba(237, 221, 221, 0.5)" }}
                      >
                        <CardContent className="p-6">
                          <div className="flex items-start gap-4 mb-4">
                            <div className="w-12 h-12 bg-white rounded-full flex items-center justify-center font-bold text-sm border-2 border-white shadow-md flex-shrink-0">
                              {announcement.user?.avatar || "U"}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-start justify-between">
                                <div>
                                  <h4 className="font-semibold text-gray-900 mb-1 lg:text-xl">{announcement.title}</h4>
                                  <p className="font-medium text-sm lg:text-lg text-gray-800">
                                    {announcement.user?.name || "Unknown User"}
                                  </p>
                                </div>
                                <span className="text-xs lg:text-sm text-gray-600 ml-2">{announcement.timestamp}</span>
                              </div>
                            </div>
                          </div>
                          <div className="w-full">
                            <p className="text-sm lg:text-lg text-gray-700 leading-relaxed">{announcement.description}</p>
                          </div>
                        </CardContent>
                      </Card>
                    </div>
                  ))
                ) : (
                  <Card className="border-2 border-dashed border-gray-300 bg-gray-50">
                    <CardContent className="p-8 text-center">
                      <MessageCircle size={48} className="text-gray-400 mx-auto mb-4" />
                      <h4 className="text-lg font-medium text-gray-600 mb-2">No Announcements Yet</h4>
                      <p className="text-sm text-gray-500">Be the first to share an update with your team</p>
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {showMembersSheet && (
        <div className="fixed inset-0 z-50 flex flex-col lg:items-center lg:justify-center lg:p-6 lg:bg-black/40">
          {/* Mobile full-screen */}
          <div className="flex flex-col flex-1 bg-white lg:relative lg:flex-none lg:rounded-xl lg:shadow-xl lg:max-w-lg lg:w-full lg:max-h-[80vh]">
            <div className="flex items-center justify-between p-4 border-b border-gray-200 rounded-t-xl">
              <Button variant="ghost" size="sm" onClick={() => setShowMembersSheet(false)} className="p-2">
                <ArrowLeft size={20} />
              </Button>
              <h2 className="text-lg font-semibold">Workspace Members</h2>
              <Button
                size="sm"
                className="bg-red-600 text-white hover:bg-red-700"
                onClick={() => setShowInviteModal(true)}
                data-invite-button
              >
                Invite
              </Button>
            </div>
            <div className="flex-1 p-4 space-y-4 overflow-y-auto">
              {members.map((member) => (
                <div
                  key={member.id}
                  className="flex items-center justify-between gap-4 p-3 hover:bg-gray-50 rounded-lg transition-colors"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center font-semibold text-blue-700 flex-shrink-0">
                      {member.avatar}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h4 className="font-medium text-gray-900 truncate">{member.name}</h4>
                        {member.isCreator && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-50 text-red-700 border border-red-200 whitespace-nowrap shrink-0">
                            Group Creator
                          </span>
                        )}
                      </div>
                      {!member.isCreator && <p className="text-sm text-gray-600">{member.role}</p>}
                    </div>
                  </div>
                  {isLeader &&
                    members.length > 1 &&
                    member.user_id !== currentUserId &&
                    (!teamCreatedBy || member.user_id !== teamCreatedBy) && (
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setMemberToRemove({ id: member.id, name: member.name })}
                      title={`Remove ${member.name}`}
                      className="text-gray-400 hover:text-red-600 hover:bg-red-50 flex-shrink-0"
                    >
                      <UserMinus size={16} />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {showChatSheet && (
        <div className="fixed inset-0 lg:left-64 xl:left-72 bg-white z-50 flex flex-col">
          <div className="flex items-center justify-between p-4 border-b border-gray-200">
            <Button variant="ghost" size="sm" onClick={() => setShowChatSheet(false)} className="p-2">
              <ArrowLeft size={20} />
            </Button>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold">Workspace Chat</h2>
              <div
                className={`flex items-center gap-1 px-2 py-1 rounded-full text-xs ${
                  isLive ? "bg-green-100 text-green-700" : "bg-gray-100 text-gray-500"
                }`}
              >
                {isLive ? <Wifi size={12} /> : <WifiOff size={12} />}
                {isLive ? "Live" : "Offline"}
              </div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleManualChatRefresh}
              disabled={isRefreshingChat}
              aria-label="Refresh chat messages"
              title="Refresh messages"
              className="p-2"
            >
              <RefreshCw size={18} className={isRefreshingChat ? "animate-spin text-[#be0e0e]" : "text-gray-600"} />
            </Button>
          </div>

          <div
            ref={chatScrollRef}
            onTouchStart={handleChatTouchStart}
            onTouchMove={handleChatTouchMove}
            onTouchEnd={handleChatTouchEnd}
            onTouchCancel={handleChatTouchEnd}
            className="flex-1 p-4 space-y-3 overflow-y-auto overscroll-y-contain"
          >
            {(pullDistance > 0 || isRefreshingChat) && (
              <div
                className="flex items-center justify-center gap-2 overflow-hidden text-xs text-gray-500 select-none transition-[height] duration-150"
                style={{ height: isRefreshingChat ? 40 : pullDistance }}
              >
                <RefreshCw
                  size={14}
                  className={
                    isRefreshingChat
                      ? "animate-spin text-[#be0e0e]"
                      : pullDistance >= CHAT_PULL_THRESHOLD
                        ? "text-[#be0e0e] transition-transform rotate-180"
                        : "text-gray-400 transition-transform"
                  }
                />
                <span className={pullDistance >= CHAT_PULL_THRESHOLD || isRefreshingChat ? "font-medium text-[#be0e0e]" : ""}>
                  {isRefreshingChat
                    ? "Refreshing messages..."
                    : pullDistance >= CHAT_PULL_THRESHOLD
                      ? "Release to refresh"
                      : "Pull down to refresh"}
                </span>
              </div>
            )}
            {messagesLoading ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-red-600 mx-auto mb-4" />
                  <p className="text-sm lg:text-base text-gray-500">Loading messages...</p>
                </div>
              </div>
            ) : chatMessages.length > 0 ? (
              <>
                {chatMessages.map((message) => (
                  <div key={message.id} className={`flex ${message.isUser ? "justify-end" : "justify-start"}`}>
                    <div
                      className={`max-w-xs lg:max-w-md px-4 py-2 rounded-2xl ${
                        message.isUser ? "bg-[#be0e0e] text-white" : "bg-gray-100 text-gray-900"
                      }`}
                    >
                      {!message.isUser && (
                        <p className="text-xs lg:text-sm font-medium mb-1 opacity-75">{message.user}</p>
                      )}
                      <p className="text-sm lg:text-base leading-relaxed">{message.message}</p>
                      <p className={`text-xs lg:text-sm mt-1 ${message.isUser ? "text-red-100" : "text-gray-500"}`}>
                        {message.timestamp}
                      </p>
                    </div>
                  </div>
                ))}
                <div ref={chatEndRef} />
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center">
                  <MessageCircle size={48} className="text-gray-400 mx-auto mb-4" />
                  <h4 className="text-lg lg:text-xl font-medium text-gray-600 mb-2">No Messages Yet</h4>
                  <p className="text-sm lg:text-base text-gray-500">Start the conversation with your team</p>
                </div>
              </div>
            )}
          </div>

          <div className="p-5 pb-8 bg-white border-t border-gray-200 flex-shrink-0 mb-16 lg:mb-0">
            <div className="flex items-center gap-3 bg-gray-100 rounded-full px-4 py-1.5">
              <Input
                value={chatMessage}
                onChange={(e) => setChatMessage(e.target.value)}
                placeholder="Type a message..."
                className="flex-1 bg-transparent border-none outline-none text-gray-900 placeholder:text-gray-500 lg:text-base"
                onKeyPress={(e) => e.key === "Enter" && handleSendMessage()}
              />
              <Button
                onClick={handleSendMessage}
                size="sm"
                className="bg-[#be0e0e] hover:bg-red-700 rounded-full p-2 h-8 w-8"
              >
                <Send size={16} />
              </Button>
            </div>
          </div>
        </div>
      )}

      {showAllProjects && (
        <div className="fixed inset-0 z-50 flex flex-col lg:p-8 lg:bg-black/40 lg:items-center lg:justify-center">
          <div className="flex flex-col flex-1 bg-white lg:rounded-xl lg:shadow-xl lg:max-w-4xl lg:w-full lg:h-[85vh]">
            <div className="flex items-center justify-between p-4 border-b border-gray-200 rounded-t-xl">
              <Button variant="ghost" size="sm" onClick={() => setShowAllProjects(false)} className="p-2">
                <ArrowLeft size={20} />
              </Button>
              <h2 className="text-lg font-semibold">All Projects</h2>
              <div className="w-10" />
            </div>
            <div className="flex-1 p-4 space-y-4 overflow-y-auto">
              {allProjects.length > 0 ? (
                allProjects.map((project) => (
                  <Card key={project.id} className="shadow-sm hover:shadow-md transition-shadow">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between mb-3">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-2">
                            <h4 className="font-semibold text-gray-900">{project.title}</h4>
                            {project.is_pinned && <Pin size={16} className="text-red-600" />}
                          </div>
                          {project.issue && (
                            <p className="text-sm text-gray-600 mb-1">
                              <span className="font-medium">Issue:</span> {project.issue}
                            </p>
                          )}
                          {project.reason && (
                            <p className="text-sm text-gray-600">
                              <span className="font-medium">Reason:</span> {project.reason}
                            </p>
                          )}
                        </div>
                        <div className="flex items-center gap-1 ml-2">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              setProjectToTogglePin({
                                id: project.id,
                                title: project.title,
                                isPinned: Boolean(project.is_pinned),
                              })
                            }
                            title={project.is_pinned ? "Unpin" : "Pin"}
                            className={
                              project.is_pinned
                                ? "text-red-600 hover:text-red-700 hover:bg-red-50"
                                : "text-gray-400 hover:text-red-600 hover:bg-red-50"
                            }
                          >
                            {project.is_pinned ? <PinOff size={16} /> : <Pin size={16} />}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditProject(project)}
                            title="Edit project"
                            className="text-gray-500 hover:text-gray-800 hover:bg-gray-100"
                          >
                            <Edit2 size={16} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setProjectToDelete({ id: project.id, title: project.title })}
                            title="Delete project"
                            className="text-gray-400 hover:text-red-600 hover:bg-red-50"
                          >
                            <Trash2 size={16} />
                          </Button>
                        </div>
                      </div>
                      {project.url && (
                        <Button
                          onClick={() => setWebBrowserUrl(project.url)}
                          size="sm"
                          className="w-full bg-red-600 hover:bg-red-700 text-white"
                        >
                          <Eye className="w-4 h-4 mr-2" />
                          View Project
                        </Button>
                      )}
                    </CardContent>
                  </Card>
                ))
              ) : (
                <div className="flex-1 flex items-center justify-center">
                  <div className="text-center">
                    <Pin size={48} className="text-gray-400 mx-auto mb-4" />
                    <h4 className="text-lg font-medium text-gray-600 mb-2">No Projects Yet</h4>
                    <p className="text-sm text-gray-500 mb-4">Create your first project to get started</p>
                    <Button onClick={() => setShowCreateProject(true)} className="bg-red-600 hover:bg-red-700 text-white">
                      <Plus className="w-4 h-4 mr-2" />
                      Create Project
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showCreateProject && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
          <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto relative z-[10000]">
            <CardHeader>
              <CardTitle>Create New Project</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {attachableItems.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Attach Prototype or Dashboard (Optional)
                  </label>
                  <select
                    className="w-full p-2.5 border border-gray-300 rounded-md text-sm bg-white"
                    defaultValue=""
                    onChange={(e) => {
                      const chosen = attachableItems.find((i) => i.url === e.target.value)
                      if (chosen) {
                        setNewProject((prev) => ({
                          ...prev,
                          title: prev.title || chosen.title,
                          issue: prev.issue || chosen.description,
                          category: chosen.category,
                          url: chosen.url,
                        }))
                      }
                    }}
                  >
                    <option value="">-- Select from your generated apps/dashboards --</option>
                    {attachableItems.map((item) => (
                      <option key={item.url} value={item.url}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Project Title *</label>
                <Input
                  placeholder="Enter project title"
                  value={newProject.title}
                  onChange={(e) => setNewProject((prev) => ({ ...prev, title: e.target.value }))}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Issue/Problem</label>
                <textarea
                  className="w-full p-3 border border-gray-300 rounded-md resize-none"
                  rows={3}
                  placeholder="Describe the issue or problem this project addresses"
                  value={newProject.issue}
                  onChange={(e) => setNewProject((prev) => ({ ...prev, issue: e.target.value }))}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Reason/Solution</label>
                <textarea
                  className="w-full p-3 border border-gray-300 rounded-md resize-none"
                  rows={3}
                  placeholder="Explain the reason or solution for this project"
                  value={newProject.reason}
                  onChange={(e) => setNewProject((prev) => ({ ...prev, reason: e.target.value }))}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Category</label>
                  <select
                    className="w-full p-3 border border-gray-300 rounded-md"
                    value={newProject.category}
                    onChange={(e) => setNewProject((prev) => ({ ...prev, category: e.target.value }))}
                  >
                    <option value="General">General</option>
                    <option value="Development">Development</option>
                    <option value="Design">Design</option>
                    <option value="Marketing">Marketing</option>
                    <option value="Research">Research</option>
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Priority</label>
                  <select
                    className="w-full p-3 border border-gray-300 rounded-md"
                    value={newProject.priority}
                    onChange={(e) => setNewProject((prev) => ({ ...prev, priority: e.target.value }))}
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Medium</option>
                    <option value="High">High</option>
                    <option value="Critical">Critical</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Project URL</label>
                <Input
                  placeholder="https://example.com (optional)"
                  value={newProject.url}
                  onChange={(e) => setNewProject((prev) => ({ ...prev, url: e.target.value }))}
                />
              </div>

              <div className="flex gap-2 pt-4">
                <Button
                  onClick={handleCreateProject}
                  disabled={!newProject.title.trim() || loading}
                  className="flex-1 bg-red-600 hover:bg-red-700"
                >
                  {loading ? "Creating..." : "Create Project"}
                </Button>
                <Button variant="outline" onClick={() => setShowCreateProject(false)} disabled={loading}>
                  Cancel
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {showEditProject && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-[9999] flex items-center justify-center p-4">
          <Card className="w-full max-w-md max-h-[90vh] overflow-y-auto relative z-[10000]">
            <CardHeader>
              <CardTitle>Edit Project</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {attachableItems.length > 0 && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Attach Prototype or Dashboard (Optional)
                  </label>
                  <select
                    className="w-full p-2.5 border border-gray-300 rounded-md text-sm bg-white"
                    defaultValue=""
                    onChange={(e) => {
                      const chosen = attachableItems.find((i) => i.url === e.target.value)
                      if (chosen) {
                        setNewProject((prev) => ({
                          ...prev,
                          title: prev.title || chosen.title,
                          issue: prev.issue || chosen.description,
                          category: chosen.category,
                          url: chosen.url,
                        }))
                      }
                    }}
                  >
                    <option value="">-- Select from your generated apps/dashboards --</option>
                    {attachableItems.map((item) => (
                      <option key={item.url} value={item.url}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Project Title *</label>
                <Input
                  placeholder="Enter project title"
                  value={editProject.title}
                  onChange={(e) => setEditProject((prev) => ({ ...prev, title: e.target.value }))}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Issue/Problem</label>
                <textarea
                  className="w-full p-3 border border-gray-300 rounded-md resize-none"
                  rows={3}
                  placeholder="Describe the issue or problem this project addresses"
                  value={editProject.issue}
                  onChange={(e) => setEditProject((prev) => ({ ...prev, issue: e.target.value }))}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Reason/Solution</label>
                <textarea
                  className="w-full p-3 border border-gray-300 rounded-md resize-none"
                  rows={3}
                  placeholder="Explain the reason or solution for this project"
                  value={editProject.reason}
                  onChange={(e) => setEditProject((prev) => ({ ...prev, reason: e.target.value }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Category</label>
                  <select
                    className="w-full p-3 border border-gray-300 rounded-md"
                    value={editProject.category}
                    onChange={(e) => setEditProject((prev) => ({ ...prev, category: e.target.value }))}
                  >
                    <option value="General">General</option>
                    <option value="Development">Development</option>
                    <option value="Design">Design</option>
                    <option value="Marketing">Marketing</option>
                    <option value="Research">Research</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">Priority</label>
                  <select
                    className="w-full p-3 border border-gray-300 rounded-md"
                    value={editProject.priority}
                    onChange={(e) => setEditProject((prev) => ({ ...prev, priority: e.target.value }))}
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Medium</option>
                    <option value="High">High</option>
                    <option value="Critical">Critical</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Project URL</label>
                <Input
                  placeholder="https://example.com (optional)"
                  value={editProject.url}
                  onChange={(e) => setEditProject((prev) => ({ ...prev, url: e.target.value }))}
                />
              </div>
              <div className="flex gap-2 pt-4">
                <Button
                  onClick={handleUpdateProject}
                  disabled={!editProject.title.trim() || loading}
                  className="flex-1 bg-red-600 hover:bg-red-700"
                >
                  {loading ? "Saving..." : "Save Changes"}
                </Button>
                <Button variant="outline" onClick={() => setShowEditProject(false)} disabled={loading}>
                  Cancel
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {showAddAnnouncement && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md">
            <CardHeader>
              <CardTitle>Add Announcement</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Title *</label>
                <Input
                  placeholder="Enter announcement title"
                  value={newAnnouncementTitle}
                  onChange={(e) => setNewAnnouncementTitle(e.target.value)}
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Description *</label>
                <textarea
                  className="w-full p-3 border border-gray-300 rounded-md resize-none"
                  rows={4}
                  placeholder="Enter announcement description"
                  value={newAnnouncementDescription}
                  onChange={(e) => setNewAnnouncementDescription(e.target.value)}
                />
              </div>

              <div className="flex gap-2 pt-4">
                <Button
                  onClick={handleAddAnnouncement}
                  disabled={!newAnnouncementTitle.trim() || !newAnnouncementDescription.trim() || loading}
                  className="flex-1 bg-red-600 hover:bg-red-700"
                >
                  {loading ? "Adding..." : "Add Announcement"}
                </Button>
                <Button variant="outline" onClick={() => setShowAddAnnouncement(false)} disabled={loading}>
                  Cancel
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {webBrowserUrl && (
        <WebBrowserModal url={webBrowserUrl} onClose={() => setWebBrowserUrl(null)} fileName="Project Preview" />
      )}

      {showInviteModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl max-w-md w-full shadow-xl border">
            <div className="p-6 border-b bg-gray-50 rounded-t-xl">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-semibold text-gray-900">Team Invite Code</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowInviteModal(false)}
                  className="text-gray-500 hover:text-gray-700"
                >
                  ✕
                </Button>
              </div>
            </div>
            <div className="p-6">
              <div className="text-center space-y-4">
                <p className="text-gray-600">Share this code with team members to invite them:</p>
                <div className="bg-gray-100 rounded-xl p-4 border-2 border-dashed border-gray-300">
                  <code className="text-2xl font-mono font-bold text-gray-900 tracking-wider">
                    {team.inviteCode || "No invite code available"}
                  </code>
                </div>
                <Button
                  onClick={() => {
                    if (team.inviteCode) {
                      navigator.clipboard
                        .writeText(team.inviteCode)
                        .then(() => {
                          toast.success("Invite code copied!")
                          const button = document.querySelector("[data-copy-button]") as HTMLElement
                          if (button) {
                            const originalText = button.textContent
                            button.textContent = "Copied!"
                            setTimeout(() => {
                              button.textContent = originalText
                            }, 2000)
                          }
                        })
                        .catch(() => {
                          toast.info(`Team Code: ${team.inviteCode}`)
                        })
                    }
                  }}
                  className="w-full bg-red-600 text-white hover:bg-red-700"
                  data-copy-button
                >
                  Copy Code
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <Dialog open={showRenameModal} onOpenChange={setShowRenameModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Rename Workspace</DialogTitle>
            <DialogDescription>Update the display name for this team workspace.</DialogDescription>
          </DialogHeader>
          <Input
            value={renameInput}
            onChange={(e) => setRenameInput(e.target.value)}
            placeholder="Workspace name"
            onKeyDown={(e) => {
              if (e.key === "Enter") handleRenameWorkspace()
            }}
          />
          <DialogFooter className="flex gap-2">
            <Button variant="outline" onClick={() => setShowRenameModal(false)}>
              Cancel
            </Button>
            <Button
              onClick={handleRenameWorkspace}
              disabled={loading || !renameInput.trim()}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              Save Name
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDeleteWorkspace}
        onOpenChange={setConfirmDeleteWorkspace}
        title="Delete workspace?"
        description="This permanently removes the workspace, projects, announcements, and team chat history."
        onConfirm={handleDeleteWorkspace}
        confirmLabel="Delete Workspace"
        destructive
      />
      <ConfirmDialog
        open={!!projectToDelete}
        onOpenChange={(open) => {
          if (!open) setProjectToDelete(null)
        }}
        title="Delete project?"
        description={`This permanently deletes "${projectToDelete?.title ?? "this project"}" from the workspace. This action cannot be undone.`}
        onConfirm={() => {
          if (!projectToDelete) return
          void handleDeleteProject(projectToDelete.id)
          setProjectToDelete(null)
        }}
        confirmLabel="Delete Project"
        destructive
      />
      <ConfirmDialog
        open={!!projectToTogglePin}
        onOpenChange={(open) => {
          if (!open) setProjectToTogglePin(null)
        }}
        title={projectToTogglePin?.isPinned ? "Unpin project?" : "Pin project?"}
        description={
          projectToTogglePin?.isPinned
            ? `Remove "${projectToTogglePin.title}" from the pinned workspace highlight?`
            : `Pin "${projectToTogglePin?.title ?? "this project"}" as the highlighted project in ${workspaceName}?`
        }
        onConfirm={() => {
          if (!projectToTogglePin) return
          void handleTogglePin(projectToTogglePin.id, projectToTogglePin.isPinned)
          setProjectToTogglePin(null)
        }}
        confirmLabel={projectToTogglePin?.isPinned ? "Unpin Project" : "Pin Project"}
      />
      <ConfirmDialog
        open={!!memberToRemove}
        onOpenChange={(open) => {
          if (!open) setMemberToRemove(null)
        }}
        title="Remove member?"
        description={`Remove "${memberToRemove?.name ?? "this member"}" from ${workspaceName}? They will lose access to this workspace unless re-invited.`}
        onConfirm={() => {
          if (!memberToRemove) return
          void handleRemoveMember(memberToRemove.id, memberToRemove.name)
          setMemberToRemove(null)
        }}
        confirmLabel="Remove Member"
        destructive
      />
    </>
  )
}
