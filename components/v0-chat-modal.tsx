"use client"

import type React from "react"

import { useState, useEffect, useRef } from "react"
import {
  X,
  Send,
  Loader2,
  ExternalLink,
  Menu,
  Edit2,
  Copy,
  Check,
  Paperclip,
  Plus,
  Search,
  User,
  Code,
  Eye,
  RotateCcw,
  History,
  ChevronDown,
  ChevronUp,
  MessageSquare,
  Trash2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { WebBrowserModal } from "@/components/web-browser-modal"
import { formatAttachedFilesContext } from "@/lib/file-attachments"
import ReactMarkdown from "react-markdown"

interface V0ChatMessage {
  id: string
  content: string
  role: "user" | "assistant"
  createdAt: string
  type?: string
  demoUrl?: string
  revisionId?: string
  version?: number
  codeUpdated?: boolean
  isStreaming?: boolean
  attachments?: FileAttachment[]
  has_code?: boolean
  /** Set when the assistant output was cut off at the output token limit. */
  truncated?: boolean
}

interface RevisionSummary {
  id: string
  version: number
  summary: string
  prompt?: string
  createdAt: string
}

interface ThreadSummary {
  id: string
  title: string
  lastMessage: string
  updatedAt: string
  messageCount: number
}

interface FileAttachment {
  id: string
  name: string
  size: number
  type: string
  url: string
}

interface V0Chat {
  id: string
  title?: string
  webUrl?: string
  demoUrl?: string
}

interface Prototype {
  id: string
  title: string
  description: string
  v0_project_id?: string
  v0_url?: string
}

interface V0ChatModalProps {
  isOpen: boolean
  onClose: () => void
  prototype: Prototype
  onNewDemo?: (demoUrl: string) => void
}

const removeCodeBlocks = (content: string) => {
  return content
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`{3,}[\s\S]*?`{3,}/g, "")
    .replace(/^\s*```.*$/gm, "")
    .replace(/\n\s*\n\s*\n/g, "\n\n")
    .trim()
}

const extractCodeBlocks = (content: string) => {
  const patterns = [
    /```(\w+)?\s*\n([\s\S]*?)\n\s*```/g,
    /```(\w+)?\s*([\s\S]*?)\s*```/g,
    /`{3,}(\w+)?\s*\n([\s\S]*?)\n\s*`{3,}/g,
  ]

  const codeBlocks: { language: string; code: string }[] = []

  for (let i = 0; i < patterns.length; i++) {
    const regex = patterns[i]
    let match
    while ((match = regex.exec(content)) !== null) {
      const language = match[1]?.toLowerCase() || "text"
      const code = match[2]?.trim()
      if (code && code.length > 0) {
        const isDuplicate = codeBlocks.some((block) => block.code === code)
        if (!isDuplicate) {
          codeBlocks.push({
            language,
            code,
          })
        }
      }
    }
    regex.lastIndex = 0
  }

  return codeBlocks
}

export function V0ChatModal({ isOpen, onClose, prototype, onNewDemo }: V0ChatModalProps) {
  const [messages, setMessages] = useState<V0ChatMessage[]>([])
  const [threads, setThreads] = useState<ThreadSummary[]>([])
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null)
  const [revisions, setRevisions] = useState<RevisionSummary[]>([])
  const [currentRevisionId, setCurrentRevisionId] = useState<string | null>(null)
  const [sidebarTab, setSidebarTab] = useState<"history" | "versions">("history")
  const [hasCodeContext, setHasCodeContext] = useState(false)
  const [chat, setChat] = useState<V0Chat | null>(null)
  const [input, setInput] = useState("")
  const [isLoading, setIsLoading] = useState(true)
  const [isSending, setIsSending] = useState(false)
  const [revertingId, setRevertingId] = useState<string | null>(null)
  const [isSidebarOpen, setIsSidebarOpen] = useState(false)
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const [editingContent, setEditingContent] = useState("")
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [expandedCodeMessageIds, setExpandedCodeMessageIds] = useState<Record<string, boolean>>({})
  const [selectedFiles, setSelectedFiles] = useState<File[]>([])
  const [showFileUpload, setShowFileUpload] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [isInitialState, setIsInitialState] = useState(true)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)

  const chatContainerRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const chatId = prototype.v0_project_id || prototype.id
  const currentRevision = revisions.find((r) => r.id === currentRevisionId) || revisions[0] || null
  const activeDemoUrl = chat?.demoUrl || prototype.v0_url || `/api/prototypes/preview/${prototype.id}`

  useEffect(() => {
    if (isOpen) {
      loadChatHistory()
      document.body.style.overflow = "hidden"
      document.documentElement.style.overflow = "hidden"
    }
    return () => {
      document.body.style.overflow = ""
      document.documentElement.style.overflow = ""
    }
  }, [isOpen, prototype.id])

  useEffect(() => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior: "smooth",
      })
    }
  }, [messages])

  const loadChatHistory = async () => {
    try {
      setIsLoading(true)
      const response = await fetch("/api/v0-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "getHistory",
          chatId,
          prototypeId: prototype.id,
        }),
      })

      const data = await response.json()

      if (data.success) {
        const transformedMessages = (data.messages || []).map((msg: any) => ({
          ...msg,
          role: msg.role === "user" ? "user" : "assistant",
          createdAt: msg.createdAt,
          has_code: msg.role === "assistant" ? extractCodeBlocks(msg.content).length > 0 : false,
        }))
        setMessages(transformedMessages)
        setThreads(data.threads || [])
        setActiveThreadId(data.activeThreadId || null)
        setRevisions(data.revisions || [])
        setCurrentRevisionId(data.currentRevisionId || null)
        setHasCodeContext(Boolean(data.hasCodeContext))
        setChat(data.chat || { id: chatId, title: prototype.title })
        setIsInitialState(transformedMessages.length === 0)
      } else {
        setMessages([])
        setThreads([])
        setRevisions([])
        setChat({ id: chatId, title: prototype.title })
        setIsInitialState(true)
      }
    } catch (error) {
      console.error("[Ask-Yve] Error loading chat history:", error)
      setMessages([])
      setChat({ id: chatId, title: prototype.title })
      setIsInitialState(true)
    } finally {
      setIsLoading(false)
    }
  }

  const handleEditMessage = (messageId: string, content: string) => {
    setEditingMessageId(messageId)
    setEditingContent(content)
  }

  const handleSaveEdit = async () => {
    if (!editingMessageId || !editingContent.trim()) return

    const editedMessage = messages.find((msg) => msg.id === editingMessageId)
    const isUserMessage = editedMessage?.role === "user"

    setMessages((prev) => prev.map((msg) => (msg.id === editingMessageId ? { ...msg, content: editingContent } : msg)))
    setEditingMessageId(null)
    setEditingContent("")

    if (isUserMessage) {
      const messageIndex = messages.findIndex((msg) => msg.id === editingMessageId)
      setMessages((prev) => prev.slice(0, messageIndex + 1))
      await sendMessage(editingContent, true)
    }
  }

  const handleCancelEdit = () => {
    setEditingMessageId(null)
    setEditingContent("")
  }

  const handleCopyMessage = async (content: string, messageId: string) => {
    try {
      await navigator.clipboard.writeText(content)
      setCopiedMessageId(messageId)
      setTimeout(() => setCopiedMessageId(null), 2000)
    } catch (error) {
      console.error("Failed to copy message:", error)
    }
  }

  const handleFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || [])
    setSelectedFiles((prev) => [...prev, ...files])
    setShowFileUpload(true)
  }

  const handleRemoveFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index))
    if (selectedFiles.length === 1) {
      setShowFileUpload(false)
    }
  }

  const sendMessage = async (messageContent?: string, isEdit = false) => {
    const content = messageContent || input
    const filesToSend = messageContent ? [] : selectedFiles
    if ((!content.trim() && filesToSend.length === 0) || isSending) return

    setIsSending(true)
    if (!messageContent) {
      setInput("")
      setSelectedFiles([])
      setShowFileUpload(false)
    }

    const userMessage: V0ChatMessage = {
      id: `temp-${Date.now()}`,
      content: content || (filesToSend.length > 0 ? `Attached ${filesToSend.map((f) => f.name).join(", ")}` : ""),
      role: "user",
      createdAt: new Date().toISOString(),
      attachments: filesToSend.map((file, index) => ({
        id: `${Date.now()}-${index}`,
        name: file.name,
        size: file.size,
        type: file.type,
        url: URL.createObjectURL(file),
      })),
    }

    if (!isEdit) {
      setMessages((prev) => [...prev, userMessage])
    }

    const loadingMessage: V0ChatMessage = {
      id: (Date.now() + 1).toString(),
      content: "Yve is analyzing & updating prototype...",
      role: "assistant",
      createdAt: new Date().toISOString(),
      isStreaming: true,
    }
    setMessages((prev) => [...prev, loadingMessage])

    try {
      const attachmentContext = await formatAttachedFilesContext(filesToSend)
      const apiMessage = `${content}${attachmentContext}`.trim()

      const response = await fetch("/api/v0-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "sendMessage",
          chatId,
          prototypeId: prototype.id,
          threadId: activeThreadId || undefined,
          message: apiMessage,
        }),
      })

      const data = await response.json()

      if (data.success) {
        setMessages((prev) => prev.filter((msg) => msg.id !== loadingMessage.id))

        const realUserMessage = { ...userMessage, id: `user-${Date.now()}` }
        const newMessages: V0ChatMessage[] = isEdit ? [] : [realUserMessage]

        if (data.message) {
          const botMessage: V0ChatMessage = {
            ...data.message,
            role: "assistant",
            has_code: extractCodeBlocks(data.message.content).length > 0,
          }
          newMessages.push(botMessage)
        }

        setMessages((prev) => {
          if (isEdit) {
            return [...prev, ...newMessages]
          }
          const withoutTemp = prev.filter((m) => m.id !== userMessage.id)
          return [...withoutTemp, ...newMessages]
        })

        if (Array.isArray(data.threads)) {
          setThreads(data.threads)
        }
        if (data.activeThreadId) {
          setActiveThreadId(data.activeThreadId)
        }
        if (Array.isArray(data.revisions)) {
          setRevisions(data.revisions)
        }
        if (data.currentRevisionId) {
          setCurrentRevisionId(data.currentRevisionId)
        }
        if (data.chat) {
          setChat(data.chat)
        }
        if (data.newDemoUrl) {
          prototype.v0_url = data.newDemoUrl
          onNewDemo?.(data.newDemoUrl)
        }

        if (isInitialState) {
          setIsInitialState(false)
        }
      } else {
        setMessages((prev) =>
          prev
            .filter((m) => m.id !== loadingMessage.id)
            .concat({
              id: `err-${Date.now()}`,
              content: data.error || "Sorry, I couldn't process that modification request. Please try again.",
              role: "assistant",
              createdAt: new Date().toISOString(),
            }),
        )
      }
    } catch (error) {
      console.error("[Ask-Yve] Error sending message:", error)
      setMessages((prev) =>
        prev
          .filter((m) => m.id !== loadingMessage.id)
          .concat({
            id: `err-${Date.now()}`,
            content: "Network error while contacting Yve. Please try again.",
            role: "assistant",
            createdAt: new Date().toISOString(),
          }),
      )
    } finally {
      setIsSending(false)
    }
  }

  const handleRetryEdit = () => {
    if (isSending) return
    const lastUser = [...messages].reverse().find((m) => m.role === "user")
    if (lastUser) sendMessage(lastUser.content)
  }

  const handleRevertVersion = async (revision: RevisionSummary) => {
    if (revertingId || revision.id === currentRevisionId) return
    try {
      setRevertingId(revision.id)
      const response = await fetch("/api/v0-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "revertVersion",
          chatId,
          prototypeId: prototype.id,
          threadId: activeThreadId || undefined,
          revisionId: revision.id,
        }),
      })

      const data = await response.json()
      if (data.success) {
        if (Array.isArray(data.threads)) setThreads(data.threads)
        if (data.activeThreadId) setActiveThreadId(data.activeThreadId)
        if (Array.isArray(data.revisions)) setRevisions(data.revisions)
        if (data.currentRevisionId) setCurrentRevisionId(data.currentRevisionId)
        if (data.chat) setChat(data.chat)
        if (data.message) {
          setMessages((prev) => [...prev, { ...data.message, role: "assistant" }])
        }
        if (data.newDemoUrl) {
          prototype.v0_url = data.newDemoUrl
          onNewDemo?.(data.newDemoUrl)
        }
        setIsSidebarOpen(false)
      }
    } catch (error) {
      console.error("[Ask-Yve] Error reverting version:", error)
    } finally {
      setRevertingId(null)
    }
  }

  const handleClearChat = async () => {
    try {
      const response = await fetch("/api/v0-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "clearChat",
          chatId,
          prototypeId: prototype.id,
        }),
      })
      const data = await response.json()
      if (data.success && Array.isArray(data.messages)) {
        setMessages(data.messages)
        if (Array.isArray(data.threads)) setThreads(data.threads)
        setActiveThreadId(data.activeThreadId || null)
      } else {
        setMessages([])
        setIsInitialState(true)
      }
    } catch {
      setMessages([])
      setIsInitialState(true)
    } finally {
      setIsSidebarOpen(false)
    }
  }

  const handleLoadThread = async (threadId: string) => {
    try {
      setIsLoading(true)
      const response = await fetch("/api/v0-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "loadThread",
          chatId,
          prototypeId: prototype.id,
          threadId,
        }),
      })
      const data = await response.json()
      if (data.success) {
        setMessages(
          (data.messages || []).map((msg: any) => ({
            ...msg,
            role: msg.role === "user" ? "user" : "assistant",
            has_code: msg.role === "assistant" ? extractCodeBlocks(msg.content).length > 0 : false,
          })),
        )
        setActiveThreadId(data.activeThreadId || threadId)
        if (Array.isArray(data.threads)) setThreads(data.threads)
        setIsInitialState(false)
      }
    } catch (error) {
      console.error("[Ask-Yve] Error loading thread:", error)
    } finally {
      setIsLoading(false)
      setIsSidebarOpen(false)
    }
  }

  const handleDeleteThread = async (threadId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      const response = await fetch("/api/v0-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "deleteThread",
          chatId,
          prototypeId: prototype.id,
          threadId,
        }),
      })
      const data = await response.json()
      if (data.success) {
        if (Array.isArray(data.threads)) setThreads(data.threads)
        setActiveThreadId(data.activeThreadId || null)
        if (Array.isArray(data.messages)) {
          setMessages(
            data.messages.map((msg: any) => ({
              ...msg,
              role: msg.role === "user" ? "user" : "assistant",
              has_code: msg.role === "assistant" ? extractCodeBlocks(msg.content).length > 0 : false,
            })),
          )
        }
      }
    } catch (error) {
      console.error("[Ask-Yve] Error deleting thread:", error)
    }
  }

  const filteredThreads = threads.filter(
    (t) =>
      !searchQuery.trim() ||
      t.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      t.lastMessage.toLowerCase().includes(searchQuery.toLowerCase()),
  )

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      sendMessage()
    }
  }

  const formatTimestamp = (timestamp: string) => {
    return new Date(timestamp).toLocaleString([], {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    })
  }

  const filteredRevisions = revisions.filter(
    (rev) =>
      !searchQuery.trim() ||
      rev.summary.toLowerCase().includes(searchQuery.toLowerCase()) ||
      `v${rev.version}`.includes(searchQuery.toLowerCase()),
  )

  const toggleCodeExpanded = (messageId: string) => {
    setExpandedCodeMessageIds((prev) => ({ ...prev, [messageId]: !prev[messageId] }))
  }

  if (!isOpen) return null

  return (
    <>
    <div className="fixed inset-x-0 top-0 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] lg:inset-y-0 lg:left-64 xl:left-72 bg-gray-50 z-40 flex overflow-hidden">
      {isSidebarOpen && (
        <div className="fixed inset-0 bg-black/10 backdrop-blur-sm z-40" onClick={() => setIsSidebarOpen(false)} />
      )}

      {/* Left Sidebar: Chat History & Version History / Revert */}
      <div
        className={`fixed left-0 top-0 h-full w-72 bg-white z-50 transform transition-transform duration-300 shadow-2xl border-r border-gray-200 ${
          isSidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="p-4 h-full flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm font-semibold text-gray-800 flex items-center gap-1.5">
              {sidebarTab === "history" ? (
                <>
                  <MessageSquare className="w-4 h-4 text-[#BE0E0E]" />
                  Chat History
                </>
              ) : (
                <>
                  <History className="w-4 h-4 text-[#BE0E0E]" />
                  Prototype Versions
                </>
              )}
            </span>
            <button onClick={() => setIsSidebarOpen(false)} className="p-1 hover:bg-gray-100 rounded">
              <X className="w-4 h-4 text-gray-500" />
            </button>
          </div>

          <div className="relative mb-3">
            <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={sidebarTab === "history" ? "Search chat history..." : "Search versions..."}
              className="pl-10 bg-gray-50 border border-gray-200 text-gray-900 placeholder:text-gray-500 focus:border-gray-400 rounded-lg w-full py-2"
            />
          </div>

          <Button
            onClick={handleClearChat}
            className="w-full mb-3 bg-gray-100 hover:bg-gray-200 text-gray-700 border border-gray-200"
            variant="outline"
          >
            <Plus className="w-4 h-4 mr-2" />
            New Chat (Keep Versions)
          </Button>

          {/* Sidebar Tab Toggle */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-gray-100 rounded-lg mb-3">
            <button
              onClick={() => setSidebarTab("history")}
              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors ${
                sidebarTab === "history" ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"
              }`}
            >
              Chats ({threads.length})
            </button>
            <button
              onClick={() => setSidebarTab("versions")}
              className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors ${
                sidebarTab === "versions" ? "bg-white text-gray-900 shadow-sm" : "text-gray-600 hover:text-gray-900"
              }`}
            >
              Versions ({revisions.length})
            </button>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
            {sidebarTab === "history" ? (
              filteredThreads.length === 0 ? (
                <div className="text-gray-500 text-sm text-center py-6">
                  {searchQuery ? "No matching chats" : "No chat history yet"}
                </div>
              ) : (
                filteredThreads.map((thread) => {
                  const isActive = thread.id === activeThreadId
                  return (
                    <div
                      key={thread.id}
                      onClick={() => handleLoadThread(thread.id)}
                      className={`p-3 rounded-lg border text-left cursor-pointer transition-colors group ${
                        isActive ? "border-red-300 bg-red-50/70" : "border-gray-200 bg-white hover:bg-gray-50"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2 mb-1">
                        <span className="text-xs font-semibold text-gray-900 line-clamp-1">{thread.title}</span>
                        <button
                          onClick={(e) => handleDeleteThread(thread.id, e)}
                          className="p-0.5 text-gray-400 hover:text-red-600 opacity-70 group-hover:opacity-100"
                          title="Delete chat thread"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      {thread.lastMessage && (
                        <p className="text-xs text-gray-600 line-clamp-2">{thread.lastMessage}</p>
                      )}
                      <p className="text-[11px] text-gray-400 mt-1">
                        {formatTimestamp(thread.updatedAt)} • {thread.messageCount} msgs
                      </p>
                    </div>
                  )
                })
              )
            ) : filteredRevisions.length === 0 ? (
              <div className="text-gray-500 text-sm text-center py-6">No saved revisions yet</div>
            ) : (
                filteredRevisions.map((rev) => {
                  const isCurrent = rev.id === currentRevisionId
                  const isReverting = revertingId === rev.id
                  return (
                    <div
                      key={rev.id}
                      className={`p-3 rounded-lg border text-left transition-colors ${
                        isCurrent ? "border-red-300 bg-red-50/70" : "border-gray-200 bg-white hover:bg-gray-50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-xs font-bold text-gray-900">v{rev.version}</span>
                        {isCurrent ? (
                          <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-green-100 text-green-700">
                            Current
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={!!revertingId}
                            onClick={() => handleRevertVersion(rev)}
                            className="h-6 px-2 text-xs border-gray-300 text-gray-700 hover:bg-gray-100"
                          >
                            {isReverting ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <>
                                <RotateCcw className="w-3 h-3 mr-1" />
                                Revert
                              </>
                            )}
                          </Button>
                        )}
                      </div>
                      <p className="text-xs text-gray-700 line-clamp-2">{rev.summary}</p>
                      <p className="text-[11px] text-gray-400 mt-1">{formatTimestamp(rev.createdAt)}</p>
                    </div>
                  )
                })
              )}
          </div>
        </div>
      </div>

      <div className="flex flex-col h-full w-full overflow-hidden" data-chat-container>
        <div className="p-2 bg-white border-b border-gray-200 flex-shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button
                onClick={() => setIsSidebarOpen(true)}
                className="p-2 hover:bg-gray-100 rounded-lg transition-colors flex-shrink-0"
                title="Version history"
              >
                <Menu className="w-5 h-5 text-gray-600" />
              </button>
              <div className="flex items-center gap-2 select-none flex-shrink-0">
                <img
                  src="/assets/yve_splash_smile_1.svg"
                  alt="Yve mascot"
                  className="w-7 h-7 object-contain flex-shrink-0"
                />
                <img
                  src="/assets/yve_wordmark.svg"
                  alt="yve"
                  className="h-6 w-auto object-contain flex-shrink-0 hidden sm:block"
                />
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs font-medium bg-gray-100 text-gray-800 px-2.5 py-1 rounded-full truncate max-w-[180px] sm:max-w-[260px]">
                  {prototype.title}
                </span>
                {currentRevision && (
                  <span className="text-xs font-medium bg-red-50 text-red-700 border border-red-200 px-2 py-0.5 rounded-full flex-shrink-0">
                    v{currentRevision.version}
                  </span>
                )}
                {hasCodeContext && (
                  <span className="hidden md:inline-flex items-center text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full flex-shrink-0">
                    Code Context Loaded
                  </span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              {revisions.length > 0 && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSidebarTab("versions")
                    setIsSidebarOpen(true)
                  }}
                  className="hidden sm:inline-flex text-xs h-8"
                >
                  <History className="h-3.5 w-3.5 mr-1" />
                  Versions ({revisions.length})
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPreviewUrl(`${activeDemoUrl.split("?")[0]}?v=${Date.now()}`)}
                className="text-xs h-8"
              >
                <Eye className="h-3.5 w-3.5 mr-1" />
                Preview
              </Button>
              <Button variant="ghost" size="sm" onClick={onClose} className="h-8 w-8 p-0">
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </div>

        <div className="flex-1 flex flex-col min-h-0">
          {isInitialState && messages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center px-6 leading-5">
              <img src="/assets/thryve-wink.svg" alt="AI Yve" className="w-32 h-32 mb-6" />
              <div className="text-center">
                <p className="text-gray-600 text-lg mb-2">
                  What would you like to inspect or modify on &quot;{prototype.title}&quot;?
                </p>
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 overflow-hidden">
              <div className="h-full overflow-y-auto" ref={chatContainerRef}>
                <div className="space-y-4 p-4">
                  {isLoading ? (
                    <div className="flex items-center justify-center h-32">
                      <Loader2 className="h-6 w-6 animate-spin" />
                      <span className="ml-2 text-muted-foreground">Loading prototype context & history...</span>
                    </div>
                  ) : (
                    messages.map((message) => {
                      const codeBlocks = message.role === "assistant" ? extractCodeBlocks(message.content) : []
                      const hasCode = codeBlocks.length > 0
                      const isExpanded = Boolean(expandedCodeMessageIds[message.id])
                      const messageRev = message.revisionId
                        ? revisions.find((r) => r.id === message.revisionId)
                        : null

                      return (
                        <div
                          key={message.id}
                          className={`flex gap-3 ${message.role === "user" ? "justify-end" : "justify-start"}`}
                        >
                          {message.role === "assistant" && (
                            <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0">
                              <img src="/assets/thryve-wink.svg" alt="Yve" className="w-8 h-8" />
                            </div>
                          )}

                          <div className="max-w-[85%] lg:max-w-[75%] group">
                            <Card
                              className={`${message.role === "user" ? "bg-[#BE0E0E] text-white" : "bg-white border-gray-200"}`}
                            >
                              <CardContent className="p-3">
                                {message.attachments && message.attachments.length > 0 && (
                                  <div className="mb-3 space-y-2">
                                    {message.attachments.map((attachment) => (
                                      <div
                                        key={attachment.id}
                                        className="flex items-center gap-2 p-2 bg-gray-100 rounded-lg"
                                      >
                                        <Paperclip className="w-4 h-4 text-gray-500" />
                                        <span className="text-sm text-gray-700 truncate">{attachment.name}</span>
                                        <span className="text-xs text-gray-500">
                                          ({(attachment.size / 1024).toFixed(1)} KB)
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {editingMessageId === message.id ? (
                                  <div className="space-y-3">
                                    <Textarea
                                      value={editingContent}
                                      onChange={(e) => setEditingContent(e.target.value)}
                                      className="min-h-[100px] resize-none text-gray-900 bg-white"
                                      placeholder="Edit your message..."
                                    />
                                    <div className="flex gap-2">
                                      <Button size="sm" onClick={handleSaveEdit} disabled={!editingContent.trim()}>
                                        Save
                                      </Button>
                                      <Button size="sm" variant="outline" onClick={handleCancelEdit} className="text-gray-800">
                                        Cancel
                                      </Button>
                                    </div>
                                  </div>
                                ) : (
                                  <>
                                    {message.role === "assistant" ? (
                                      <div className="space-y-3">
                                        {message.isStreaming ? (
                                          <div className="flex items-center space-x-2">
                                            <div className="flex space-x-1">
                                              <div className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"></div>
                                              <div
                                                className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                                                style={{ animationDelay: "0.1s" }}
                                              ></div>
                                              <div
                                                className="w-2 h-2 bg-gray-400 rounded-full animate-bounce"
                                                style={{ animationDelay: "0.2s" }}
                                              ></div>
                                            </div>
                                            <span className="text-sm text-gray-600">{message.content}</span>
                                          </div>
                                        ) : (
                                          <div className="prose prose-sm max-w-none">
                                            <ReactMarkdown
                                              components={{
                                                p: ({ children }) => (
                                                  <p className="text-gray-700 leading-relaxed mb-3 last:mb-0 whitespace-pre-wrap">
                                                    {children}
                                                  </p>
                                                ),
                                                ul: ({ children }) => (
                                                  <ul className="list-disc list-inside space-y-1 my-2 text-gray-700">
                                                    {children}
                                                  </ul>
                                                ),
                                                ol: ({ children }) => (
                                                  <ol className="list-decimal list-inside space-y-1 my-2 text-gray-700">
                                                    {children}
                                                  </ol>
                                                ),
                                                strong: ({ children }) => (
                                                  <strong className="font-semibold text-gray-900">{children}</strong>
                                                ),
                                                code: ({ children }) => (
                                                  <code className="bg-gray-100 px-1.5 py-0.5 rounded text-xs font-mono text-gray-800 border">
                                                    {children}
                                                  </code>
                                                ),
                                              }}
                                            >
                                              {hasCode ? removeCodeBlocks(message.content) : message.content}
                                            </ReactMarkdown>

                                            {(message.codeUpdated || hasCode) && (
                                              <div className="mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-lg space-y-2">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                  <div className="flex items-center gap-2">
                                                    <span className="w-2 h-2 bg-emerald-500 rounded-full" />
                                                    <span className="text-xs font-semibold text-emerald-900">
                                                      {message.version
                                                        ? `Prototype Saved (v${message.version})`
                                                        : "Prototype Updated"}
                                                    </span>
                                                  </div>
                                                  <div className="flex flex-wrap items-center gap-1.5">
                                                    <Button
                                                      size="sm"
                                                      className="h-7 px-2.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                                                      onClick={() =>
                                                        setPreviewUrl(
                                                          `${(message.demoUrl || activeDemoUrl).split("?")[0]}?v=${Date.now()}`,
                                                        )
                                                      }
                                                    >
                                                      <Eye className="w-3.5 h-3.5 mr-1" />
                                                      Preview Live
                                                    </Button>
                                                    {messageRev && messageRev.id !== currentRevisionId && (
                                                      <Button
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={!!revertingId}
                                                        className="h-7 px-2.5 text-xs border-emerald-300 text-emerald-800 hover:bg-emerald-100"
                                                        onClick={() => handleRevertVersion(messageRev)}
                                                      >
                                                        <RotateCcw className="w-3 h-3 mr-1" />
                                                        Restore v{messageRev.version}
                                                      </Button>
                                                    )}
                                                    {hasCode && (
                                                      <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        className="h-7 px-2 text-xs text-emerald-800 hover:bg-emerald-100"
                                                        onClick={() => toggleCodeExpanded(message.id)}
                                                      >
                                                        <Code className="w-3.5 h-3.5 mr-1" />
                                                        {isExpanded ? "Hide HTML" : "View HTML"}
                                                        {isExpanded ? (
                                                          <ChevronUp className="w-3 h-3 ml-1" />
                                                        ) : (
                                                          <ChevronDown className="w-3 h-3 ml-1" />
                                                        )}
                                                      </Button>
                                                    )}
                                                  </div>
                                                </div>

                                                {hasCode && isExpanded && (
                                                  <div className="space-y-2 pt-1">
                                                    {codeBlocks.map((block, index) => (
                                                      <div key={index} className="relative">
                                                        <div className="flex items-center justify-between bg-gray-800 text-gray-300 px-3 py-1.5 rounded-t-lg text-xs">
                                                          <span className="font-mono">{block.language}</span>
                                                          <Button
                                                            size="sm"
                                                            variant="ghost"
                                                            className="h-6 px-2 text-xs text-gray-300 hover:text-white hover:bg-gray-700"
                                                            onClick={() => navigator.clipboard.writeText(block.code)}
                                                          >
                                                            <Copy className="w-3 h-3 mr-1" />
                                                            Copy
                                                          </Button>
                                                        </div>
                                                        <pre className="bg-gray-900 text-gray-100 p-3 rounded-b-lg overflow-x-auto max-h-64 text-xs font-mono border-t border-gray-700">
                                                          <code>{block.code}</code>
                                                        </pre>
                                                      </div>
                                                    ))}
                                                  </div>
                                                )}
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    ) : (
                                      <p className="text-sm leading-relaxed">{message.content}</p>
                                    )}
                                  </>
                                )}

                                <div className="flex items-center justify-between mt-2">
                                  <p className={`text-xs ${message.role === "user" ? "text-red-100" : "text-gray-500"}`}>
                                    {formatTimestamp(message.createdAt)}
                                  </p>

                                  <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity">
                                    {message.role === "user" && !message.isStreaming && (
                                      <Button
                                        onClick={() => handleEditMessage(message.id, message.content)}
                                        size="sm"
                                        variant="ghost"
                                        className="h-7 w-7 p-0 hover:bg-red-800/30 transition-colors"
                                        title="Edit message"
                                      >
                                        <Edit2 className="w-3.5 h-3.5" />
                                      </Button>
                                    )}
                                    <Button
                                      onClick={() => handleCopyMessage(message.content, message.id)}
                                      size="sm"
                                      variant="ghost"
                                      className="h-7 w-7 p-0 hover:bg-gray-100 transition-colors"
                                      title="Copy message"
                                    >
                                      {copiedMessageId === message.id ? (
                                        <Check className="w-3.5 h-3.5 text-green-600" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </Button>
                                    {message.demoUrl && (
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="h-6 px-2 text-xs"
                                        onClick={() => window.open(message.demoUrl, "_blank")}
                                        title="Open in new tab"
                                      >
                                        <ExternalLink className="h-3 w-3 mr-1" />
                                        Tab
                                      </Button>
                                    )}
                                    {message.role === "assistant" && message.truncated && (
                                      <Button
                                        onClick={handleRetryEdit}
                                        disabled={isSending}
                                        size="sm"
                                        variant="outline"
                                        className="h-6 px-2 text-xs border-emerald-300 text-emerald-800 hover:bg-emerald-50"
                                        title="Continue edit"
                                      >
                                        <RotateCcw className="h-3 w-3 mr-1" />
                                        Continue
                                      </Button>
                                    )}
                                  </div>
                                </div>
                              </CardContent>
                            </Card>
                          </div>

                          {message.role === "user" && (
                            <div className="w-8 h-8 bg-gray-300 rounded-full flex items-center justify-center flex-shrink-0">
                              <User className="w-4 h-4 text-gray-600" />
                            </div>
                          )}
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Quick modification suggestions */}
          {!isLoading && messages.length <= 1 && (
            <div className="px-4 pb-2 flex-shrink-0">
              <div className="flex gap-2 pb-1 overflow-x-auto">
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full text-xs text-gray-600 border-gray-300 bg-white whitespace-nowrap flex-shrink-0"
                  onClick={() => setInput("What features and sections are currently in this prototype?")}
                >
                  Inspect Current UI
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full text-xs text-gray-600 border-gray-300 bg-white whitespace-nowrap flex-shrink-0"
                  onClick={() => setInput("Improve the visual hierarchy, add interactive filters, and polish card hover effects.")}
                >
                  Polish UI & Filters
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full text-xs text-gray-600 border-gray-300 bg-white whitespace-nowrap flex-shrink-0"
                  onClick={() => setInput("Add an interactive modal form and live feedback toast when clicking the primary action.")}
                >
                  Add Interactive Modal
                </Button>
              </div>
            </div>
          )}
        </div>

        {showFileUpload && selectedFiles.length > 0 && (
          <div className="px-5 py-2 bg-gray-50 border-t border-gray-200">
            <div className="space-y-2">
              <div className="text-sm text-gray-600 font-medium">Selected Files:</div>
              {selectedFiles.map((file, index) => (
                <div key={index} className="flex items-center justify-between bg-white p-2 rounded-lg border">
                  <div className="flex items-center gap-2">
                    <Paperclip className="w-4 h-4 text-gray-500" />
                    <span className="text-sm text-gray-700 truncate">{file.name}</span>
                    <span className="text-xs text-gray-500">({(file.size / 1024).toFixed(1)} KB)</span>
                  </div>
                  <Button
                    onClick={() => handleRemoveFile(index)}
                    size="sm"
                    variant="ghost"
                    className="h-6 w-6 p-0 hover:bg-gray-200"
                  >
                    <X className="w-3 h-3" />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="p-3 sm:p-4 bg-white border-t border-gray-200 flex-shrink-0">
          <div className="flex items-center gap-3 bg-gray-100 rounded-full px-4 py-1.5">
            <button
              onClick={() => fileInputRef.current?.click()}
              className="p-1.5 hover:bg-gray-200 rounded-full transition-colors"
              title="Attach file"
            >
              <Paperclip className="w-4 h-4 text-gray-600" />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={handleFileSelect}
              className="hidden"
              accept=".txt,.pdf,.doc,.docx,.jpg,.jpeg,.png,.gif"
            />
            <Input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyPress}
              placeholder="Ask Yve about this prototype or request UI/code changes..."
              className="flex-1 bg-transparent border-none outline-none text-gray-900 placeholder:text-gray-500"
              disabled={isSending}
            />
            <Button
              onClick={() => sendMessage()}
              size="sm"
              className="bg-[#BE0E0E] hover:bg-[#A00C0C] text-white rounded-full p-2 h-8 w-8"
              disabled={(!input.trim() && selectedFiles.length === 0) || isSending}
            >
              {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </Button>
          </div>
        </div>
      </div>
    </div>

      {previewUrl && (
        <WebBrowserModal
          url={previewUrl}
          onClose={() => setPreviewUrl(null)}
          fileName={`${prototype.title} (${currentRevision ? `v${currentRevision.version}` : "Preview"})`}
        />
      )}
    </>
  )
}
