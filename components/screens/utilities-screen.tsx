"use client"

import type React from "react"
import { useState, useRef, useEffect, useMemo } from "react"
import { FileSpreadsheet, BarChart3, RefreshCw, Search, ArrowUpDown, History, Trash2, Copy, Check, FolderPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { toast } from "sonner"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { ShareToWorkspaceModal } from "@/components/share-to-workspace-modal"
import { DashboardBrowserModal } from "@/components/dashboard-browser-modal"
import { readSpreadsheetFileAsCsv } from "@/lib/spreadsheet"
import { supabase } from "@/lib/supabase"
import { addNotification } from "@/lib/notifications"
import { notifyIfEnabled } from "@/lib/profile-prefs"
import { formatShortDatePH } from "@/lib/datetime"
import {
  getCachedUtilities,
  isBrowserOnline,
  prewarmOfflineUrls,
  saveCachedUtilities,
} from "@/lib/offline-cache"

interface UploadedFile {
  id: string
  name: string
  size: string
  uploadedAt: string
  charts: number
  status: "processing" | "ready" | "error" | "generating-dashboard" | "expired"
  csvData?: string // Keep for backward compatibility
  dashboardUrl?: string
  dashboardExpiresAt?: string
  isExpired?: boolean
  fileLink?: string // New field for Supabase storage
  generatedCode?: string // Store generated code
  hasVersions?: boolean
  currentVersion?: number
  totalVersions?: number
}

function formatRelativeTime(dateInput: Date | string | null | undefined): string {
  if (!dateInput) return "Recently"
  const date = typeof dateInput === "string" ? new Date(dateInput) : dateInput
  if (isNaN(date.getTime())) return "Recently"

  const now = new Date()
  const diffInSeconds = Math.floor((now.getTime() - date.getTime()) / 1000)

  if (diffInSeconds < 60) return "Just now"
  if (diffInSeconds < 3600) return `${Math.floor(diffInSeconds / 60)}m ago`
  if (diffInSeconds < 86400) return `${Math.floor(diffInSeconds / 3600)}h ago`
  if (diffInSeconds < 604800) return `${Math.floor(diffInSeconds / 86400)}d ago`
  return formatShortDatePH(date, "Recently")
}

function checkIsDashboardExpired(item: { dashboard_expires_at?: string | null }): boolean {
  if (!item?.dashboard_expires_at) return false
  return new Date(item.dashboard_expires_at).getTime() < Date.now()
}

function normalizeDashboardUrl(url: string): string {
  if (!url) return url
  if (url.startsWith("/") || url.startsWith("http://") || url.startsWith("https://")) {
    return url
  }
  return `https://${url}`
}

type SortOption = "newest" | "oldest" | "name" | "size" | "status"

export function UtilitiesScreen() {
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFile[]>(() => getCachedUtilities<UploadedFile>())
  const [dashboardUrl, setDashboardUrl] = useState<string | null>(null)
  const [dashboardFileName, setDashboardFileName] = useState<string>("")
  const [clickedAskYve, setClickedAskYve] = useState<string | null>(null)
  const [loading, setLoading] = useState<boolean>(() => getCachedUtilities<UploadedFile>().length === 0)
  const [showVersionHistory, setShowVersionHistory] = useState<string | null>(null)
  const [versions, setVersions] = useState<any[]>([])
  const [redeployingFiles, setRedeployingFiles] = useState<Set<string>>(new Set())
  const [searchQuery, setSearchQuery] = useState("")
  const [sortBy, setSortBy] = useState<SortOption>("newest")
  const [deployingVersions, setDeployingVersions] = useState<Set<string>>(new Set())
  const [viewingVersionCode, setViewingVersionCode] = useState<{ versionNumber: number; code: string } | null>(null)
  const [copiedVersionCode, setCopiedVersionCode] = useState(false)
  const [confirmDeleteFile, setConfirmDeleteFile] = useState<UploadedFile | null>(null)
  const [shareDashboardFile, setShareDashboardFile] = useState<UploadedFile | null>(null)

  const [isUploading, setIsUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [isDragOver, setIsDragOver] = useState(false)

  const fileInputRef = useRef<HTMLInputElement>(null)

  // Load utilities on component mount (silently if already cached)
  useEffect(() => {
    const hasCached = getCachedUtilities<UploadedFile>().length > 0
    loadExistingUtilities(hasCached)
  }, [])

  // Handle view dashboard request from AI chat or switch-to-utilities event
  useEffect(() => {
    const handlePendingDashboard = () => {
      const utilityId = sessionStorage.getItem("view-utility-dashboard")
      if (utilityId && uploadedFiles.length > 0) {
        const utility = uploadedFiles.find((file) => file.id === utilityId)
        if (utility) {
          sessionStorage.removeItem("view-utility-dashboard")
          if (utility.dashboardUrl && !utility.isExpired) {
            setDashboardUrl(normalizeDashboardUrl(utility.dashboardUrl))
            setDashboardFileName(utility.name)
          } else if (utility.generatedCode) {
            handleRedeployDashboard(utility)
          }
        }
      }
    }

    handlePendingDashboard()

    const eventHandler = () => {
      handlePendingDashboard()
      loadExistingUtilities(true)
    }
    window.addEventListener("switch-to-utilities", eventHandler)

    return () => {
      window.removeEventListener("switch-to-utilities", eventHandler)
    }
  }, [uploadedFiles])

  const loadExistingUtilities = async (silent = false) => {
    try {
      if (!silent) setLoading(true)
      if (!isBrowserOnline()) {
        const cached = getCachedUtilities<UploadedFile>()
        if (cached.length > 0) {
          setUploadedFiles(cached)
        }
        return
      }

      const {
        data: { session },
      } = await supabase.auth.getSession()

      const headers: Record<string, string> = {}
      if (session?.access_token) {
        headers["Authorization"] = `Bearer ${session.access_token}`
      }

      const res = await fetch("/api/utilities", {
        headers,
        cache: "no-store",
      })

      if (!res.ok) {
        throw new Error(`Failed to fetch utilities: ${res.status}`)
      }

      const json = await res.json()
      const data = json.utilities || []

      const utilities: UploadedFile[] = (data || []).map((item: any) => ({
        id: item.id,
        name: item.file_name,
        size: typeof item.file_size === "number" ? `${Math.max(1, Math.round(item.file_size / 1024))} KB` : item.file_size || "1 KB",
        uploadedAt: formatRelativeTime(item.created_at),
        charts: item.charts_count || 4,
        status: checkIsDashboardExpired(item) ? ("expired" as const) : (item.status || "ready"),
        dashboardUrl: item.dashboard_url,
        dashboardExpiresAt: item.dashboard_expires_at,
        isExpired: checkIsDashboardExpired(item),
        fileLink: item.file_link,
        generatedCode: item.generated_code,
        hasVersions: false,
        totalVersions: 1,
        currentVersion: 1,
      }))

      setUploadedFiles(utilities)
      saveCachedUtilities(utilities)
      prewarmOfflineUrls(
        utilities
          .filter((u) => u.status === "ready")
          .map((u) => u.dashboardUrl || `/api/utilities/dashboard/${u.id}`),
      )
    } catch (error) {
      console.error("[Utilities] Error loading utilities:", error)
      const cached = getCachedUtilities<UploadedFile>()
      if (cached.length > 0) {
        setUploadedFiles(cached)
      }
    } finally {
      setLoading(false)
    }
  }

  const processFile = async (file: File) => {
    if (!file) return
    if (!isBrowserOnline()) {
      toast.error("You are offline. Reconnect to analyze new datasets.")
      return
    }

    console.log("[Utilities] Processing file for analysis:", file.name, file.size)
    setIsUploading(true)
    setUploadError(null)

    const tempId = `temp-${Date.now()}`
    const tempFile: UploadedFile = {
      id: tempId,
      name: file.name,
      size: `${Math.max(1, Math.round(file.size / 1024))} KB`,
      uploadedAt: "Just now",
      charts: 0,
      status: "generating-dashboard",
      fileLink: "",
    }

    setUploadedFiles((prev) => [tempFile, ...prev])

    try {
      const csvData = await readSpreadsheetFileAsCsv(file)

      const {
        data: { session },
      } = await supabase.auth.getSession()

      const headers: Record<string, string> = { "Content-Type": "application/json" }
      if (session?.access_token) {
        headers["Authorization"] = `Bearer ${session.access_token}`
      }

      const res = await fetch("/api/utilities/upload", {
        method: "POST",
        headers,
        body: JSON.stringify({
          fileName: file.name,
          fileSize: file.size,
          csvData,
          fileType: file.name.split(".").pop()?.toLowerCase() || "csv",
        }),
      })

      const result = await res.json()

      if (!res.ok || !result.success) {
        throw new Error(result.error || `Upload failed with status ${res.status}`)
      }

      setUploadedFiles((prev) =>
        prev.map((f) => (f.id === tempId ? { ...result.utility } : f))
      )

      if (result.dashboardUrl) {
        setDashboardUrl(result.dashboardUrl)
        setDashboardFileName(file.name)
      }

      const utilityId = result.utility?.id || tempId
      const chartsCount = result.utility?.charts || 4
      addNotification(
        {
          id: `dashboard-ready-${utilityId}`,
          eventKey: `dashboard-ready-${utilityId}`,
          type: "dashboard-ready",
          title: "Analytics Dashboard Ready",
          description: `"${file.name}" was analyzed with ${chartsCount} chart${chartsCount === 1 ? "" : "s"}.`,
          targetTab: "utilities",
          targetId: utilityId,
        },
        session?.user?.id ?? null,
      )
      notifyIfEnabled(
        "Analytics Dashboard Ready",
        `"${file.name}" was analyzed and is ready to view.`,
        session?.user?.id ?? null,
      )

      // Re-sync with backend utilities
      loadExistingUtilities()
    } catch (err: any) {
      console.error("[Utilities] Error uploading file:", err)
      setUploadError(err?.message || "Failed to process data file")
      setUploadedFiles((prev) =>
        prev.map((f) => (f.id === tempId ? { ...f, status: "error" } : f))
      )
    } finally {
      setIsUploading(false)
    }
  }

  const handleFileUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (file) {
      processFile(file)
    }
    if (event.target) {
      event.target.value = ""
    }
  }

  const generateDashboard = async (utilityId: string, csvData: string, fileName: string) => {
    try {
      await supabase.from("utilities").update({ status: "generating-dashboard" }).eq("id", utilityId)

      setUploadedFiles((prev) => prev.map((f) => (f.id === utilityId ? { ...f, status: "generating-dashboard" } : f)))

      const cacheKey = `dashboard_code_${fileName}_${csvData.length}`
      const cachedCode = sessionStorage.getItem(cacheKey)

      const response = await fetch("/api/generate-dashboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          utilityId: utilityId,
          fileName: fileName,
          generatedCode: cachedCode,
        }),
      })

      const result = await response.json()

      if (result.success && result.dashboardUrl) {
        if (result.generatedCode && !cachedCode) {
          sessionStorage.setItem(cacheKey, result.generatedCode)
        }

        const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString() // 1 hour to match E2B sandbox

        await supabase
          .from("utilities")
          .update({
            status: "ready",
            dashboard_url: result.dashboardUrl,
            sandbox_id: result.sandboxId,
            charts_count: Math.floor(Math.random() * 5) + 3,
            dashboard_expires_at: expiresAt,
            generated_code: result.generatedCode || cachedCode,
            cache_key: cacheKey,
          })
          .eq("id", utilityId)

        setUploadedFiles((prev) =>
          prev.map((f) =>
            f.id === utilityId
              ? {
                ...f,
                status: "ready",
                charts: Math.floor(Math.random() * 5) + 3,
                dashboardUrl: result.dashboardUrl,
                dashboardExpiresAt: expiresAt,
                isExpired: false,
                generatedCode: result.generatedCode || cachedCode,
              }
              : f,
          ),
        )
      } else if (result.canRetry && result.generatedCode) {
        console.log("GitHub Models succeeded but E2B deployment failed, showing redeploy option")

        await supabase
          .from("utilities")
          .update({
            status: "error",
            error_message: "E2B deployment failed - code generated successfully",
            generated_code: result.generatedCode,
          })
          .eq("id", utilityId)

        setUploadedFiles((prev) =>
          prev.map((f) =>
            f.id === utilityId
              ? {
                ...f,
                status: "error",
                generatedCode: result.generatedCode,
              }
              : f,
          ),
        )
      } else {
        if (!response.ok) {
          throw new Error(`API Error ${response.status}`)
        }
        throw new Error(result.error || "Dashboard generation failed")
      }
    } catch (error) {
      console.error("Error during dashboard generation:", error)

      await supabase
        .from("utilities")
        .update({
          status: "error",
          error_message: error instanceof Error ? error.message : "Unknown error",
        })
        .eq("id", utilityId)

      setUploadedFiles((prev) => prev.map((f) => (f.id === utilityId ? { ...f, status: "error" } : f)))
    }
  }

  const handleViewDashboard = (file: UploadedFile) => {
    if (file.dashboardUrl) {
      const cleanUrl = normalizeDashboardUrl(file.dashboardUrl)
      setDashboardUrl(cleanUrl)
      setDashboardFileName(file.name)
    } else {
      console.error("No dashboard URL available for file:", file.name)
    }
  }

  const handleChooseFileClick = () => {
    console.log("Choose file button clicked")
    fileInputRef.current?.click()
  }

  const getStatusColor = (status: string) => {
    switch (status) {
      case "ready":
        return "bg-green-100 text-green-800 border-green-200"
      case "processing":
        return "bg-yellow-100 text-yellow-800 border-yellow-200"
      case "error":
        return "bg-red-100 text-red-800 border-red-200"
      case "generating-dashboard":
        return "bg-blue-100 text-blue-800 border-blue-200"
      case "expired":
        return "bg-gray-100 text-gray-800 border-gray-200"
      default:
        return "bg-gray-100 text-gray-800 border-gray-200"
    }
  }

  const isDashboardExpiredCheck = (file: UploadedFile): boolean => {
    if (!file.dashboardExpiresAt) return false
    return new Date(file.dashboardExpiresAt) < new Date()
  }

  const handleRedeployDashboard = async (file: UploadedFile) => {
    if (!file.fileLink && !file.generatedCode) {
      console.error("No file link or generated code available for redeployment")
      return
    }

    console.log("Redeploying dashboard for:", file.name)

    setRedeployingFiles((prev) => new Set(prev).add(file.id))

    try {
      await supabase.from("utilities").update({ status: "generating-dashboard" }).eq("id", file.id)

      setUploadedFiles((prev) => prev.map((f) => (f.id === file.id ? { ...f, status: "generating-dashboard" } : f)))

      const cachedCode = file.generatedCode || sessionStorage.getItem(`dashboard_code_${file.name}`)

      const response = await fetch("/api/generate-dashboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          utilityId: file.id,
          fileName: file.name,
          generatedCode: cachedCode,
          isRedeployment: true, // Flag to indicate this is a redeployment
        }),
      })

      const result = await response.json()

      if (result.success && result.dashboardUrl) {
        const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString() // 1 hour

        await supabase
          .from("utilities")
          .update({
            status: "ready",
            dashboard_url: result.dashboardUrl,
            sandbox_id: result.sandboxId,
            dashboard_expires_at: expiresAt,
            error_message: null, // Clear any previous error messages
          })
          .eq("id", file.id)

        setUploadedFiles((prev) =>
          prev.map((f) =>
            f.id === file.id
              ? {
                ...f,
                status: "ready",
                dashboardUrl: result.dashboardUrl,
                dashboardExpiresAt: expiresAt,
                isExpired: false,
              }
              : f,
          ),
        )

        setDashboardUrl(normalizeDashboardUrl(result.dashboardUrl))
        setDashboardFileName(file.name)
      } else if (result.canRetry) {
        console.log("E2B deployment still failing, keeping redeploy option available")

        await supabase
          .from("utilities")
          .update({
            status: "error",
            error_message: "E2B deployment failed - code available for retry",
          })
          .eq("id", file.id)

        setUploadedFiles((prev) =>
          prev.map((f) =>
            f.id === file.id
              ? {
                ...f,
                status: "error",
                generatedCode: result.generatedCode || cachedCode,
              }
              : f,
          ),
        )
      } else {
        if (!response.ok) {
          throw new Error(`API Error ${response.status}`)
        }
        throw new Error(result.error || "Dashboard redeployment failed")
      }
    } catch (error) {
      console.error("Error during dashboard redeployment:", error)

      await supabase
        .from("utilities")
        .update({
          status: file.status === "expired" ? "expired" : "error", // Preserve expired status if redeployment fails
          error_message: error instanceof Error ? error.message : "Redeployment failed",
        })
        .eq("id", file.id)

      setUploadedFiles((prev) =>
        prev.map((f) => (f.id === file.id ? { ...f, status: file.status === "expired" ? "expired" : "error" } : f)),
      )
    } finally {
      setRedeployingFiles((prev) => {
        const newSet = new Set(prev)
        newSet.delete(file.id)
        return newSet
      })
    }
  }

  const handleAskYve = (file: UploadedFile) => {
    console.log("Ask Yve clicked for utility:", file.name)

    // Set context for AI chat with generated code
    sessionStorage.setItem(
      "ai-chat-context",
      JSON.stringify({
        type: "utility",
        id: file.id,
        title: file.name,
        file_name: file.name,
        file_size: file.size,
        status: file.status,
        charts_count: file.charts,
        dashboard_url: file.dashboardUrl,
        has_code: !!file.generatedCode,
        generated_code: file.generatedCode, // Include the actual code for AI analysis
      }),
    )

    // Trigger navigation to AI chat
    window.dispatchEvent(new CustomEvent("switch-to-ai-chat"))
  }

  const loadVersionHistory = async (utilityId: string) => {
    try {
      const res = await fetch(`/api/utilities?versionsFor=${encodeURIComponent(utilityId)}`, {
        cache: "no-store",
      })
      const json = await res.json()
      if (res.ok && Array.isArray(json.versions) && json.versions.length > 0) {
        setVersions(json.versions)
        setShowVersionHistory(utilityId)
        return
      }

      // Fallback single initial entry from client state if storage is empty
      const utility = uploadedFiles.find((f) => f.id === utilityId)
      setVersions(
        utility
          ? [
              {
                id: `v1-${utility.id}`,
                utility_id: utility.id,
                version_number: 1,
                version_description: "Initial AI-generated dashboard",
                generated_code: utility.generatedCode || "",
                dashboard_url: utility.dashboardUrl || `/api/utilities/dashboard/${utility.id}`,
                is_deployed: utility.status === "ready",
                relative_time: utility.uploadedAt || "Recently",
              },
            ]
          : [],
      )
      setShowVersionHistory(utilityId)
    } catch (error) {
      console.error("Error loading version history:", error)
    }
  }

  const handleDeleteUtility = async (file: UploadedFile) => {
    if (!isBrowserOnline()) {
      toast.error("You are offline. Reconnect to delete datasets.")
      setConfirmDeleteFile(null)
      return
    }
    try {
      const res = await fetch(`/api/utilities?id=${encodeURIComponent(file.id)}`, { method: "DELETE" })
      if (res.ok) {
        setUploadedFiles((prev) => prev.filter((f) => f.id !== file.id))
        toast.success(`Deleted "${file.name}"`)
      } else {
        throw new Error("Failed to delete dataset")
      }
    } catch (error: any) {
      console.error("Error deleting utility:", error)
      toast.error(error?.message || "Failed to delete dataset")
    } finally {
      setConfirmDeleteFile(null)
    }
  }

  const deploySpecificVersion = async (utilityId: string, versionId: string) => {
    if (!isBrowserOnline()) {
      toast.error("You are offline. Reconnect to deploy dashboard versions.")
      return
    }
    try {
      setDeployingVersions((prev) => new Set(prev).add(versionId))

      const utility = uploadedFiles.find((f) => f.id === utilityId)
      const versionData = versions.find((v) => v.id === versionId)
      if (!utility || !versionData) {
        throw new Error("Version or utility data not found")
      }

      const codeToDeploy = versionData.generated_code || utility.generatedCode
      if (!codeToDeploy) {
        throw new Error("No code found for this version")
      }

      const response = await fetch("/api/generate-dashboard", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          utilityId,
          fileName: utility.name,
          generatedCode: codeToDeploy,
          isRedeployment: true,
          versionId,
        }),
      })

      const result = await response.json()

      if (result.success) {
        await loadExistingUtilities()
        await loadVersionHistory(utilityId)

        if (result.dashboardUrl) {
          setDashboardUrl(normalizeDashboardUrl(result.dashboardUrl))
          setDashboardFileName(utility.name)
        }
        toast.success("Dashboard version deployed")
      } else {
        console.error("Error deploying version:", result.error)
        toast.error("Failed to deploy version: " + (result.error || "Unknown error"))
      }
    } catch (error) {
      console.error("Error deploying version:", error)
      toast.error("Failed to deploy version. Please try again.")
    } finally {
      setDeployingVersions((prev) => {
        const newSet = new Set(prev)
        newSet.delete(versionId)
        return newSet
      })
    }
  }

  const filteredAndSortedFiles = useMemo(() => {
    let filtered = [...uploadedFiles]

    // Apply search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase()
      filtered = filtered.filter(
        (file) =>
          file.name.toLowerCase().includes(query) ||
          file.status.toLowerCase().includes(query) ||
          file.size.toLowerCase().includes(query),
      )
    }

    // Apply sorting
    switch (sortBy) {
      case "newest":
        filtered = filtered.sort((a, b) => {
          const aTime = new Date(a.uploadedAt === "Just now" ? Date.now() : a.uploadedAt).getTime()
          const bTime = new Date(b.uploadedAt === "Just now" ? Date.now() : b.uploadedAt).getTime()
          return bTime - aTime
        })
        break
      case "oldest":
        filtered = filtered.sort((a, b) => {
          const aTime = new Date(a.uploadedAt === "Just now" ? Date.now() : a.uploadedAt).getTime()
          const bTime = new Date(b.uploadedAt === "Just now" ? Date.now() : b.uploadedAt).getTime()
          return aTime - bTime
        })
        break
      case "name":
        filtered = filtered.sort((a, b) => a.name.localeCompare(b.name))
        break
      case "size":
        filtered = filtered.sort((a, b) => {
          const aSize = Number.parseFloat(a.size.replace(/[^\d.]/g, ""))
          const bSize = Number.parseFloat(b.size.replace(/[^\d.]/g, ""))
          return bSize - aSize
        })
        break
      case "status":
        filtered = filtered.sort((a, b) => a.status.localeCompare(b.status))
        break
    }

    return filtered
  }, [uploadedFiles, searchQuery, sortBy])

  if (loading) {
    return (
      <div className="min-h-screen bg-white px-4 lg:pl-8 xl:pl-12 pt-10 pb-20 space-y-6">
        <div className="h-44 rounded-xl border-2 border-dashed border-gray-200 bg-gray-50 animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="rounded-lg border border-gray-200 p-4 space-y-3">
              <div className="h-5 w-1/2 bg-gray-100 rounded animate-pulse" />
              <div className="h-16 w-full bg-gray-100 rounded animate-pulse" />
              <div className="h-9 w-full bg-gray-100 rounded animate-pulse" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-white pb-[calc(7.5rem+env(safe-area-inset-bottom))] lg:pb-10">
      <div className="px-2 py-5 bg-white">
        <div className="h-16 flex items-center justify-center mb-4">
          <img
            src="/assets/Thryve_1st.svg"
            alt="thryve"
            className="h-12"
          />
        </div>
      </div>

      <div className="px-4 lg:pl-8 xl:pl-12 space-y-6">
        <div className="text-left">
          <h1 className="text-2xl lg:text-3xl xl:text-4xl font-bold text-[#E0000A] mb-2">Interactive Dashboard</h1>
          <p className="text-gray-500 lg:text-lg xl:text-xl">Upload and visualize your data with AI insights</p>
        </div>

        <div className="max-w-md mx-auto lg:max-w-none lg:mx-0">
          {uploadError && (
            <div className="mb-4 p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm flex items-center justify-between">
              <span>{uploadError}</span>
              <button onClick={() => setUploadError(null)} className="text-red-500 font-bold ml-2 text-lg hover:text-red-700">×</button>
            </div>
          )}

          <div
            onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
            onDragLeave={() => setIsDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragOver(false);
              const file = e.dataTransfer.files?.[0];
              if (file) processFile(file);
            }}
            className={`border-2 border-dashed rounded-xl p-8 text-center transition-colors ${isDragOver ? "border-red-600 bg-red-50/50" : "border-[#E0000A] bg-gray-50 hover:bg-gray-100/50"
              }`}
          >
            <div className="mb-4">
              <div className="w-12 h-12 mx-auto mb-4">
                <svg viewBox="0 0 24 24" fill="none" className="w-full h-full text-[#E0000A]">
                  <path
                    d="M12 15V3m0 0l-4 4m4-4l4 4M2 17l.621 2.485A2 2 0 004.561 21h14.878a2 2 0 001.94-1.515L22 17"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </div>
            </div>
            <h3 className="text-lg lg:text-xl xl:text-2xl font-semibold text-[#E0000A] mb-2">Upload your Data</h3>
            <p className="text-sm lg:text-base xl:text-lg text-gray-600 mb-6">
              Drag & drop your file here, or select from your device
              <br />
              Supported formats: CSV, XLSX
            </p>
            <Button
              onClick={handleChooseFileClick}
              disabled={isUploading}
              className="bg-[#E0000A] hover:bg-red-700 text-white px-8 py-2 rounded-full font-medium transition active:scale-95 disabled:opacity-50"
            >
              {isUploading ? (
                <span className="flex items-center gap-2">
                  <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                  Analyzing Data...
                </span>
              ) : (
                "Choose file"
              )}
            </Button>
            <div className="mt-3">
              <a
                href="/samples/saas_product_metrics.csv"
                download="saas_product_metrics.csv"
                className="text-xs text-[#E0000A] hover:underline inline-flex items-center gap-1 font-medium"
              >
                Download Sample CSV Dataset
              </a>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.xlsx,.xls"
              onChange={handleFileUpload}
              className="hidden"
            />
          </div>
        </div>

        <div className="w-full">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg lg:text-2xl xl:text-3xl font-semibold text-gray-900">Recent Files</h2>
            <div className="flex items-center gap-2">
              <Select value={sortBy} onValueChange={(value) => setSortBy(value as SortOption)}>
                <SelectTrigger
                  aria-label="Sort files"
                  className={`w-auto h-9 px-3 rounded-lg border shadow-xs gap-1.5 text-xs sm:text-sm font-medium transition-colors ${
                    sortBy !== "newest"
                      ? "border-[#E0000A]/40 bg-red-50/70 text-[#E0000A] hover:bg-red-50"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-400"
                  }`}
                >
                  <ArrowUpDown className={`w-4 h-4 shrink-0 ${sortBy !== "newest" ? "text-[#E0000A]" : "text-slate-600"}`} />
                  <span>Sort</span>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="newest">Newest First</SelectItem>
                  <SelectItem value="oldest">Oldest First</SelectItem>
                  <SelectItem value="name">By Name</SelectItem>
                  <SelectItem value="size">By Size</SelectItem>
                  <SelectItem value="status">By Status</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="relative mb-4">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
            <Input
              placeholder="Search files by name, status, or size"
              className="pl-10 bg-gray-50 border-gray-200 rounded-lg"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </div>

          {searchQuery && (
            <div className="text-sm text-gray-600 mb-4">
              Found {filteredAndSortedFiles.length} file{filteredAndSortedFiles.length !== 1 ? "s" : ""} matching "
              {searchQuery}"
            </div>
          )}

          {filteredAndSortedFiles.length > 0 && (
            <div className="space-y-4 lg:space-y-0 lg:grid lg:grid-cols-2 xl:grid-cols-3 lg:gap-6">
              {filteredAndSortedFiles.map((file) => (
                <Card key={file.id} className="shadow-sm border border-gray-200 rounded-lg mb-4 lg:mb-0">
                  <CardContent className="p-4">
                    <div className="flex items-start gap-3 mb-4">
                      <div className="w-10 h-10 bg-red-100 rounded-lg flex items-center justify-center flex-shrink-0">
                        <FileSpreadsheet className="w-5 h-5 text-[#E0000A]" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <h3 className="font-medium text-gray-900 truncate text-base lg:text-lg xl:text-xl">{file.name}</h3>
                        <p className="text-sm lg:text-base text-gray-500">
                          {file.size} • {file.uploadedAt}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 flex-shrink-0">
                        {file.status === "ready" && (
                          <Badge className="bg-green-100 text-green-800 text-xs px-2 py-1 rounded-full">Ready</Badge>
                        )}
                        {file.status === "error" && (
                          <Badge className="bg-red-100 text-red-800 text-xs px-2 py-1 rounded-full">Error</Badge>
                        )}
                        {file.status === "expired" && (
                          <Badge className="bg-gray-100 text-gray-800 text-xs px-2 py-1 rounded-full">Expired</Badge>
                        )}
                        {file.status !== "generating-dashboard" && (
                          <Button
                            variant="ghost"
                            size="icon"
                            onClick={() => setConfirmDeleteFile(file)}
                            title="Delete dataset"
                            className="h-7 w-7 text-gray-400 hover:text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        )}
                      </div>
                    </div>

                    {file.status === "ready" && (
                      <>
                        <div className="bg-green-50 rounded-lg p-3 mb-4">
                          <div className="flex items-center gap-2">
                            <BarChart3 className="w-4 h-4 text-green-600" />
                            <div className="flex-1">
                              <p className="text-sm lg:text-base xl:text-lg font-medium text-green-900">{file.charts} charts generated</p>
                              <p className="text-xs lg:text-sm xl:text-base text-green-700">AI analysis complete</p>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => loadVersionHistory(file.id)}
                              title="View version history"
                              className="text-xs text-green-700 hover:text-green-900 hover:bg-green-100 gap-1"
                            >
                              <History className="w-3.5 h-3.5" />
                              History
                            </Button>
                          </div>
                        </div>

                        <div className="flex gap-2">
                          {isDashboardExpiredCheck(file) ? (
                            <Button
                              onClick={() => handleRedeployDashboard(file)}
                              disabled={redeployingFiles.has(file.id)}
                              className="flex-1 bg-orange-600 hover:bg-orange-700 text-white rounded-lg disabled:opacity-50"
                            >
                              {redeployingFiles.has(file.id) ? (
                                <>
                                  <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                                  Redeploying...
                                </>
                              ) : (
                                "Redeploy Dashboard"
                              )}
                            </Button>
                          ) : (
                            <Button
                              onClick={() => handleViewDashboard(file)}
                              className="flex-1 bg-[#E0000A] hover:bg-red-700 text-white rounded-lg"
                            >
                              View Dashboard
                            </Button>
                          )}
                          <Button
                            variant="outline"
                            className={`flex-1 border-gray-300 text-gray-700 rounded-lg bg-transparent flex items-center gap-2 transition-colors ${clickedAskYve === file.id ? "bg-[#E0000A] text-white border-[#E0000A]" : ""
                              }`}
                            onClick={() => {
                              setClickedAskYve(file.id)
                              setTimeout(() => setClickedAskYve(null), 200)
                              handleAskYve(file)
                            }}
                          >
                            <img
                              src="/assets/yve_splash_smile_1.svg"
                              alt="Ask Yve"
                              className="w-4 h-4"
                            />
                            Ask Yve
                          </Button>
                          {file.dashboardUrl && (
                            <Button
                              variant="outline"
                              size="icon"
                              onClick={() => setShareDashboardFile(file)}
                              title="Share to Workspace"
                              className="border-gray-300 text-gray-600 hover:text-red-600 hover:bg-red-50 flex-shrink-0"
                            >
                              <FolderPlus className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                      </>
                    )}

                    {file.status === "processing" && (
                      <div className="flex items-center gap-3 p-3 bg-yellow-50 rounded-lg">
                        <RefreshCw className="w-5 h-5 text-yellow-600 animate-spin" />
                        <div>
                          <p className="text-sm lg:text-base xl:text-lg font-medium text-yellow-900">Processing your data...</p>
                          <p className="text-xs lg:text-sm xl:text-base text-yellow-700">AI is analyzing and generating dashboard</p>
                        </div>
                      </div>
                    )}

                    {file.status === "generating-dashboard" && (
                      <div className="flex items-center gap-3 p-3 bg-blue-50 rounded-lg">
                        <RefreshCw className="w-5 h-5 text-blue-600 animate-spin" />
                        <div>
                          <p className="text-sm lg:text-base xl:text-lg font-medium text-blue-900">Generating AI dashboard...</p>
                          <p className="text-xs lg:text-sm xl:text-base text-blue-700">This may take a few minutes</p>
                        </div>
                      </div>
                    )}

                    {file.status === "error" && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-3 p-3 bg-red-50 rounded-lg">
                          <div className="w-5 h-5 text-red-600 flex-shrink-0">
                            <svg viewBox="0 0 20 20" fill="currentColor">
                              <path
                                fillRule="evenodd"
                                d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                                clipRule="evenodd"
                              />
                            </svg>
                          </div>
                          <div>
                            {file.generatedCode ? (
                              <>
                                <p className="text-sm lg:text-base xl:text-lg font-medium text-red-900">Deployment failed</p>
                                <p className="text-xs lg:text-sm xl:text-base text-red-700">Code saved - you can retry deployment</p>
                              </>
                            ) : (
                              <>
                                <p className="text-sm lg:text-base xl:text-lg font-medium text-red-900">Processing failed</p>
                                <p className="text-xs lg:text-sm xl:text-base text-red-700">Please try uploading again or contact support</p>
                              </>
                            )}
                          </div>
                        </div>
                        {file.generatedCode && (
                          <Button
                            onClick={() => handleRedeployDashboard(file)}
                            disabled={redeployingFiles.has(file.id)}
                            className="w-full bg-orange-600 hover:bg-orange-700 text-white rounded-lg disabled:opacity-50"
                          >
                            {redeployingFiles.has(file.id) ? (
                              <>
                                <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                                Retrying...
                              </>
                            ) : (
                              "Retry Deploy"
                            )}
                          </Button>
                        )}
                      </div>
                    )}

                    {file.status === "expired" && (
                      <div className="space-y-3">
                        <div className="flex items-center gap-3 p-3 bg-gray-50 rounded-lg">
                          <div className="w-5 h-5 text-gray-600 flex-shrink-0">
                            <svg viewBox="0 0 20 20" fill="currentColor">
                              <path
                                fillRule="evenodd"
                                d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                                clipRule="evenodd"
                              />
                            </svg>
                          </div>
                          <div>
                            <p className="text-sm lg:text-base xl:text-lg font-medium text-gray-900">Dashboard expired</p>
                            <p className="text-xs lg:text-sm xl:text-base text-gray-700">Redeploy to access your dashboard again</p>
                          </div>
                        </div>
                        <Button
                          onClick={() => handleRedeployDashboard(file)}
                          disabled={redeployingFiles.has(file.id)}
                          className="w-full bg-orange-600 hover:bg-orange-700 text-white rounded-lg disabled:opacity-50"
                        >
                          {redeployingFiles.has(file.id) ? (
                            <>
                              <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                              Redeploying...
                            </>
                          ) : (
                            "Redeploy Dashboard"
                          )}
                        </Button>
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}

          {filteredAndSortedFiles.length === 0 && uploadedFiles.length > 0 && (
            <Card className="bg-gray-50 border-gray-200">
              <CardContent className="p-6 text-center">
                <Search className="w-12 h-12 text-gray-400 mx-auto mb-3" />
                <p className="text-gray-600">No files found</p>
                <p className="text-sm text-gray-500">Try adjusting your search or sort criteria</p>
              </CardContent>
            </Card>
          )}

          {filteredAndSortedFiles.length === 0 && uploadedFiles.length === 0 && (
            <Card className="bg-gray-50 border-gray-200">
              <CardContent className="p-6 text-center">
                <FileSpreadsheet className="w-12 h-12 text-gray-400 mx-auto mb-3" />
                <p className="text-gray-600">No files uploaded yet</p>
                <p className="text-sm text-gray-500">Upload your first dataset to get started</p>
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {showVersionHistory && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg max-w-2xl w-full max-h-[80vh] overflow-hidden shadow-xl border">
            <div className="p-6 border-b bg-gray-50">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-semibold text-gray-900">Version History</h2>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowVersionHistory(null)}
                  className="text-gray-500 hover:text-gray-700"
                >
                  ✕
                </Button>
              </div>
            </div>
            <div className="p-6 overflow-y-auto max-h-[60vh] bg-white">
              <div className="space-y-4">
                {versions.map((version) => (
                  <div key={version.id} className="border rounded-lg p-4 bg-gray-50">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <Badge variant={version.is_deployed ? "default" : "secondary"}>
                          Version {version.version_number}
                        </Badge>
                        {version.is_deployed && (
                          <Badge variant="outline" className="text-green-600 border-green-600">
                            Currently Deployed
                          </Badge>
                        )}
                      </div>
                      <span className="text-sm text-gray-500">{version.relative_time}</span>
                    </div>
                    <p className="text-sm text-gray-700 mb-3">{version.version_description}</p>
                    <div className="flex gap-2">
                      {(() => {
                        const isDeploying = deployingVersions.has(version.id)

                        // Check if deployed and not expired
                        let isDeployed = version.is_deployed
                        if (isDeployed && version.dashboard_expires_at) {
                          const now = new Date()
                          const expirationTime = new Date(version.dashboard_expires_at)
                          if (now > expirationTime) {
                            isDeployed = false // Dashboard has expired
                          }
                        }

                        if (isDeploying) {
                          return (
                            <Button
                              size="sm"
                              disabled
                              className="bg-blue-600 text-white"
                            >
                              <div className="flex items-center space-x-2">
                                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                                <span>Deploying...</span>
                              </div>
                            </Button>
                          )
                        } else if (isDeployed && version.dashboard_url) {
                          return (
                            <Button
                              size="sm"
                              onClick={() => {
                                const url = normalizeDashboardUrl(version.dashboard_url)
                                if (url.startsWith("/")) {
                                  const file = uploadedFiles.find((f) => f.id === showVersionHistory)
                                  setDashboardUrl(url)
                                  setDashboardFileName(file?.name || "Dashboard")
                                  setShowVersionHistory(null)
                                } else {
                                  window.open(url, "_blank")
                                }
                              }}
                              className="bg-green-600 hover:bg-green-700 text-white"
                            >
                              View Dashboard
                            </Button>
                          )
                        } else if (!isDeployed) {
                          return (
                            <Button
                              size="sm"
                              onClick={() => deploySpecificVersion(showVersionHistory!, version.id)}
                              className="bg-[#E0000A] hover:bg-red-700 text-white"
                            >
                              Deploy This Version
                            </Button>
                          )
                        }
                        return null
                      })()}
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!version.generated_code}
                        onClick={() => {
                          setCopiedVersionCode(false)
                          setViewingVersionCode({
                            versionNumber: version.version_number,
                            code: version.generated_code || "No source code stored for this version.",
                          })
                        }}
                      >
                        View Code
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {viewingVersionCode && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden shadow-xl border">
            <div className="p-4 border-b bg-gray-50 flex items-center justify-between">
              <h3 className="font-semibold text-gray-900">Version {viewingVersionCode.versionNumber} Source Code</h3>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    navigator.clipboard?.writeText(viewingVersionCode.code)
                    setCopiedVersionCode(true)
                    setTimeout(() => setCopiedVersionCode(false), 2000)
                  }}
                >
                  {copiedVersionCode ? <Check className="w-4 h-4 mr-1 text-green-600" /> : <Copy className="w-4 h-4 mr-1" />}
                  {copiedVersionCode ? "Copied" : "Copy"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setViewingVersionCode(null)}>
                  ✕
                </Button>
              </div>
            </div>
            <pre className="p-4 overflow-auto text-xs bg-slate-950 text-slate-100 flex-1 font-mono whitespace-pre-wrap break-words">
              {viewingVersionCode.code}
            </pre>
          </div>
        </div>
      )}

      {dashboardUrl && (
        <DashboardBrowserModal
          url={dashboardUrl}
          fileName={dashboardFileName}
          fallbackHtml={
            uploadedFiles.find(
              (f) => f.dashboardUrl === dashboardUrl || `/api/utilities/dashboard/${f.id}` === dashboardUrl,
            )?.generatedCode
          }
          onClose={() => {
            setDashboardUrl(null)
            setDashboardFileName("")
          }}
        />
      )}
      <ConfirmDialog
        open={!!confirmDeleteFile}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteFile(null)
        }}
        title="Delete dataset?"
        description={
          confirmDeleteFile
            ? `This will permanently delete "${confirmDeleteFile.name}" and its generated dashboard.`
            : ""
        }
        onConfirm={() => {
          if (confirmDeleteFile) handleDeleteUtility(confirmDeleteFile)
        }}
        confirmLabel="Delete"
        destructive
      />

      {shareDashboardFile && (
        <ShareToWorkspaceModal
          open={!!shareDashboardFile}
          onOpenChange={(open) => {
            if (!open) setShareDashboardFile(null)
          }}
          title={`${shareDashboardFile.name} Dashboard`}
          issue={`Interactive analytics dashboard generated from ${shareDashboardFile.name}`}
          reason={`${shareDashboardFile.charts} AI charts (${shareDashboardFile.size})`}
          category="Analytics"
          priority="Medium"
          url={normalizeDashboardUrl(shareDashboardFile.dashboardUrl || `/api/utilities/dashboard/${shareDashboardFile.id}`)}
        />
      )}
    </div>
  )
}
