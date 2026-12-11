"use client"

import { useEffect, useRef, useState } from "react"
import { getClientCustomKeyHeaders } from "@/lib/custom-api-keys"
import { WifiOff } from "lucide-react"
import { toast } from "sonner"
import { supabase } from "@/lib/supabase"
import { notifyOfflineCacheUpdated, warmAllOfflineCaches } from "@/lib/offline-cache"

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    if (typeof navigator === "undefined") return true
    return navigator.onLine !== false
  })

  useEffect(() => {
    const syncStatus = () => setIsOnline(navigator.onLine !== false)
    window.addEventListener("online", syncStatus)
    window.addEventListener("offline", syncStatus)
    syncStatus()
    return () => {
      window.removeEventListener("online", syncStatus)
      window.removeEventListener("offline", syncStatus)
    }
  }, [])

  return isOnline
}

export function PwaProvider() {
  const isOnline = useOnlineStatus()
  const wasOfflineRef = useRef(false)
  const warmedRef = useRef(false)
  const [showOfflineBanner, setShowOfflineBanner] = useState(false)

  useEffect(() => {
    if (typeof window === "undefined") return
    const w = window as unknown as { __thryveFetchPatched?: boolean }
    if (w.__thryveFetchPatched) return
    w.__thryveFetchPatched = true
    const originalFetch = window.fetch.bind(window)
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      try {
        const rawUrl =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url
        const isSameOriginApi =
          rawUrl.startsWith("/api/") ||
          rawUrl.startsWith(`${window.location.origin}/api/`)
        if (isSameOriginApi) {
          const customHeaders = getClientCustomKeyHeaders()
          if (Object.keys(customHeaders).length > 0) {
            const headers = new Headers(
              init?.headers ?? (input instanceof Request ? input.headers : undefined),
            )
            for (const [k, v] of Object.entries(customHeaders)) {
              if (!headers.has(k)) headers.set(k, v)
            }
            return originalFetch(input, { ...init, headers })
          }
        }
      } catch {
        // Fallback to default fetch if URL/header parsing fails
      }
      return originalFetch(input, init)
    }
  }, [])

  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return

    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((registration) => {
        registration.update().catch(() => null)
        notifyOfflineCacheUpdated()
      })
      .catch((err) => {
        console.warn("[PWA] Service worker registration failed:", err)
      })
  }, [])

  useEffect(() => {
    if (!isOnline || warmedRef.current) return
    const timer = setTimeout(async () => {
      warmedRef.current = true
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession()
        await warmAllOfflineCaches(session?.access_token)
      } catch {
        await warmAllOfflineCaches().catch(() => null)
      }
    }, 1200)
    return () => clearTimeout(timer)
  }, [isOnline])

  useEffect(() => {
    if (!isOnline) {
      wasOfflineRef.current = true
      setShowOfflineBanner(true)
      const hideTimer = setTimeout(() => {
        setShowOfflineBanner(false)
      }, 5000)
      return () => clearTimeout(hideTimer)
    } else {
      setShowOfflineBanner(false)
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false
        toast.success("Back online")
      }
    }
  }, [isOnline])

  if (!showOfflineBanner) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-0 inset-x-0 z-[55] w-full bg-[#7A1216] text-white text-xs font-medium px-3 pt-[max(0.4rem,env(safe-area-inset-top))] pb-1.5 flex items-center justify-center gap-2 shadow-md"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>Offline mode — viewing cached prototypes, dashboards &amp; chats</span>
    </div>
  )
}
