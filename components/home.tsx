"use client"

import { useState, useEffect, useRef } from "react"
import { BottomNavigation } from "@/components/bottom-navigation"
import { PrototypesScreen } from "@/components/screens/prototypes-screen"
import { TrendsScreen } from "@/components/screens/trends-screen"
import { UtilitiesScreen } from "@/components/screens/utilities-screen"
import { AIChatScreen } from "@/components/screens/ai-chat-screen"
import { SplashScreen } from "@/components/splash-screen"
import { TeamsScreen } from "@/components/screens/teams-screen"
import LoginScreen from "@/components/auth/login-screen"
import RegisterScreen from "@/components/auth/register-screen"
import { ForgotPasswordScreen } from "@/components/auth/forgot-password-screen"
import { supabase } from "@/lib/supabase"
import { Bell, User } from "lucide-react"
import { ProfileScreen } from "@/components/screens/profile-screen"
import { NotificationsScreen } from "@/components/screens/notifications-screen"
// Profile lives in sidebar on desktop and toggles native tab view on mobile
import { OnboardingScreen } from "@/components/onboarding-screen"
import { HOME_MIN_WEEKLY_TRENDS, shouldRefreshTrends } from "@/lib/trend-refresh"
import {
  clearUserOfflineCaches,
  getCachedAuthUser,
  getCachedTrends,
  isBrowserOnline,
  saveCachedAuthUser,
  saveCachedTrends,
} from "@/lib/offline-cache"
import { toast } from "sonner"
import {
  getUnreadNotificationCount,
  type NotificationTargetTab,
  NOTIFICATIONS_UPDATED_EVENT,
  syncNotificationsFromServer,
} from "@/lib/notifications"

type AuthState = "login" | "register" | "forgot-password" | "authenticated" | "loading"

interface DebugInfo {
  authState: AuthState
  userId: string | null
  email: string | null
  authError: string | null
  trendsCount: number
  timestamp: string
}

async function checkCurrentWeekTrends() {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return []

    // Get start of current week (Monday)
    const now = new Date()
    const startOfWeek = new Date(now)
    startOfWeek.setDate(now.getDate() - now.getDay() + 1) // Monday
    startOfWeek.setHours(0, 0, 0, 0)

    const { data, error } = await supabase
      .from("trends")
      .select("*")
      .eq("user_id", user.id)
      .eq("generation_type", "automatic") // Only count automatic trends
      .gte("created_at", startOfWeek.toISOString())
      .order("created_at", { ascending: false })

    if (error) throw error

    return (data || []).map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.summary,
      interpretation: item.interpretation,
      category: item.category,
      impact: item.impact,
      detailedResearch: item.detailed_research,
      prototypePrompt: item.prototype_prompt,
      sources: item.sources,
      isHeart: item.is_heart,
      createdAt: new Date(item.created_at).getTime(),
    }))
  } catch (error) {
    console.error("[App] Failed to load current week trends:", error)
    return []
  }
}

async function getAllExistingTrendTitles(): Promise<string[]> {
  try {
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return []

    const { data, error } = await supabase.from("trends").select("title").eq("user_id", user.id)

    if (error) throw error

    return (data || []).map((item) => item.title)
  } catch (error) {
    console.error("[App] Failed to load existing trend titles:", error)
    return []
  }
}

const ONBOARDING_COMPLETED_KEY = "thryve_onboarding_viewed"
const ONBOARDING_COOKIE_NAME = "thryve_onboarding_viewed"

function getHasViewedOnboarding(): boolean {
  if (typeof window === "undefined") return false
  try {
    if (localStorage.getItem(ONBOARDING_COMPLETED_KEY) === "true") {
      return true
    }
    const hasCookie = document.cookie
      .split("; ")
      .some((row) => row.startsWith(`${ONBOARDING_COOKIE_NAME}=true`))
    if (hasCookie) return true
  } catch (err) {
    console.warn("[App] Failed to check onboarding flag:", err)
  }
  return false
}

function setHasViewedOnboarding(): void {
  if (typeof window === "undefined") return
  try {
    localStorage.setItem(ONBOARDING_COMPLETED_KEY, "true")
    const maxAge = 60 * 60 * 24 * 365 // 1 year
    document.cookie = `${ONBOARDING_COOKIE_NAME}=true; path=/; max-age=${maxAge}; SameSite=Lax`
  } catch (err) {
    console.warn("[App] Failed to save onboarding flag:", err)
  }
}

export default function Home() {
  const [activeTab, setActiveTab] = useState("prototypes")
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => new Set(["prototypes"]))
  const [showSplash, setShowSplash] = useState(() => {
    if (typeof window === "undefined") return true
    if (getHasViewedOnboarding() && sessionStorage.getItem("thryve_splash_seen") === "true") {
      return false
    }
    return true
  })
  const [showOnboarding, setShowOnboarding] = useState(false)
  const [showAuthFade, setShowAuthFade] = useState(false)
  const [authState, setAuthState] = useState<AuthState>("loading")
  const previousTabRef = useRef("prototypes")
  const tabScrollRef = useRef<Record<string, number>>({})
  const prevActiveTabRef = useRef("prototypes")
  const [globalTrends, setGlobalTrends] = useState<any[]>([])
  const screenContainerRef = useRef<HTMLDivElement>(null)
  const [debugInfo, setDebugInfo] = useState<DebugInfo>({
    authState: "loading",
    userId: null,
    email: null,
    authError: null,
    trendsCount: 0,
    timestamp: new Date().toISOString(),
  })
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0)
  const [sessionToken, setSessionToken] = useState<string | null>(null)

  useEffect(() => {
    const updateUnreadCount = () => setUnreadNotificationCount(getUnreadNotificationCount(debugInfo.userId))
    updateUnreadCount()
    window.addEventListener(NOTIFICATIONS_UPDATED_EVENT, updateUnreadCount)
    window.addEventListener("storage", updateUnreadCount)

    return () => {
      window.removeEventListener(NOTIFICATIONS_UPDATED_EVENT, updateUnreadCount)
      window.removeEventListener("storage", updateUnreadCount)
    }
  }, [debugInfo.userId])

  useEffect(() => {
    if (!sessionToken || !debugInfo.userId) return

    const syncNow = () => {
      if (isBrowserOnline()) {
        syncNotificationsFromServer(sessionToken, debugInfo.userId).catch(() => null)
      }
    }

    syncNow()
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") syncNow()
    }, 45_000)
    window.addEventListener("focus", syncNow)
    window.addEventListener("online", syncNow)

    return () => {
      window.clearInterval(interval)
      window.removeEventListener("focus", syncNow)
      window.removeEventListener("online", syncNow)
    }
  }, [sessionToken, debugInfo.userId])

  useEffect(() => {
    const scrollToContainer = () => {
      setTimeout(() => {
        const container = document.querySelector("[data-chat-container]")
        if (container) {
          container.scrollIntoView({ behavior: "smooth", block: "start" })
        }
      }, 100)
    }

    const handleSwitchToAIChat = () => {
      setActiveTab("ai-chat")
      scrollToContainer()
    }
    const handleSwitchToPrototypes = () => setActiveTab("prototypes")
    const handleSwitchToUtilities = () => setActiveTab("utilities")
    const handleSwitchToTrends = () => setActiveTab("trends")

    window.addEventListener("switch-to-ai-chat", handleSwitchToAIChat)
    window.addEventListener("switch-to-prototypes", handleSwitchToPrototypes)
    window.addEventListener("switch-to-utilities", handleSwitchToUtilities)
    window.addEventListener("switch-to-trends", handleSwitchToTrends)

    return () => {
      window.removeEventListener("switch-to-ai-chat", handleSwitchToAIChat)
      window.removeEventListener("switch-to-prototypes", handleSwitchToPrototypes)
      window.removeEventListener("switch-to-utilities", handleSwitchToUtilities)
      window.removeEventListener("switch-to-trends", handleSwitchToTrends)
    }
  }, [])

  useEffect(() => {
    const checkAuthSession = async () => {
      const isDevelopmentAuthBypass =
        process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DEV_AUTH_BYPASS === "true"

      if (isDevelopmentAuthBypass) {
        console.warn("[App] Development auth bypass enabled; no Supabase session was created.")
        setDebugInfo((prev) => ({
          ...prev,
          authState: "authenticated",
          authError: "Development auth bypass enabled",
          timestamp: new Date().toISOString(),
        }))
        setAuthState("authenticated")
        return
      }

      try {
        // Complete PKCE code exchange or surface verification errors if redirected back from email link
        if (typeof window !== "undefined") {
          const url = new URL(window.location.href)
          if (url.searchParams.has("app_refresh")) {
            url.searchParams.delete("app_refresh")
            window.history.replaceState({}, "", url.pathname + (url.search ? url.search : ""))
          }
          const authCode = url.searchParams.get("code")
          const errorDesc =
            url.searchParams.get("error_description") ||
            new URLSearchParams(window.location.hash.replace(/^#/, "")).get("error_description")

          if (errorDesc) {
            toast.error(decodeURIComponent(errorDesc.replace(/\+/g, " ")))
            window.history.replaceState({}, "", url.pathname)
          } else if (authCode) {
            const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(authCode)
            window.history.replaceState({}, "", url.pathname)
            if (exchangeError) {
              toast.error(exchangeError.message || "Email verification link expired or invalid.")
            } else {
              toast.success("Email verified! Welcome to Thryve.")
            }
          }
        }

        console.log("Checking auth session...")
        if (!isBrowserOnline()) {
          const cachedUser = getCachedAuthUser()
          if (cachedUser) {
            setDebugInfo((prev) => ({
              ...prev,
              authState: "authenticated",
              userId: cachedUser.id,
              email: cachedUser.email,
              authError: null,
              timestamp: new Date().toISOString(),
            }))
            setAuthState("authenticated")
            return
          }
        }

        const {
          data: { session },
          error,
        } = await supabase.auth.getSession()

        if (error) {
          console.error("Session check error:", error)
          const cachedUser = !isBrowserOnline() ? getCachedAuthUser() : null
          if (cachedUser) {
            setAuthState("authenticated")
            return
          }
          setDebugInfo((prev) => ({
            ...prev,
            authState: "login",
            authError: `Session check error: ${error.message}`,
            timestamp: new Date().toISOString(),
          }))
          setAuthState("login")
          return
        }

        if (session && session.user) {
          console.log("Found existing session for user:", session.user.email)
          setSessionToken(session.access_token || null)
          saveCachedAuthUser({
            id: session.user.id,
            email: session.user.email || null,
            user_metadata: session.user.user_metadata,
          })
          setDebugInfo((prev) => ({
            ...prev,
            authState: "authenticated",
            userId: session.user.id,
            email: session.user.email || null,
            authError: null,
            timestamp: new Date().toISOString(),
          }))
          setAuthState("authenticated")
        } else {
          console.log("No existing session found")
          setDebugInfo((prev) => ({
            ...prev,
            authState: "login",
            userId: null,
            email: null,
            authError: "Auth session missing!",
            timestamp: new Date().toISOString(),
          }))
          setAuthState("login")
        }
      } catch (error) {
        console.error("Session initialization error:", error)
        const cachedUser = !isBrowserOnline() ? getCachedAuthUser() : null
        if (cachedUser) {
          setAuthState("authenticated")
          return
        }
        setDebugInfo((prev) => ({
          ...prev,
          authState: "login",
          authError: `Session init error: ${error instanceof Error ? error.message : "Unknown error"}`,
          timestamp: new Date().toISOString(),
        }))
        setAuthState("login")
      }
    }

    checkAuthSession()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (event, session) => {
      console.log("Auth state changed:", event, session?.user?.email)

      if (event === "SIGNED_IN" && session) {
        setSessionToken(session.access_token || null)
        saveCachedAuthUser({
          id: session.user.id,
          email: session.user.email || null,
          user_metadata: session.user.user_metadata,
        })
        setDebugInfo((prev) => ({
          ...prev,
          authState: "authenticated",
          userId: session.user.id,
          email: session.user.email || null,
          authError: null,
          timestamp: new Date().toISOString(),
        }))
        setAuthState("authenticated")
      } else if (event === "SIGNED_OUT") {
        setSessionToken(null)
        clearUserOfflineCaches()
        setDebugInfo((prev) => ({
          ...prev,
          authState: "login",
          userId: null,
          email: null,
          authError: "User signed out",
          timestamp: new Date().toISOString(),
        }))
        setAuthState("login")
      }
    })

    return () => {
      subscription.unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (authState !== "authenticated") return

    const initializeTrends = async () => {
      const win = typeof window !== "undefined" ? (window as any) : null
      if (win?.__thryveBootstrapPromise) {
        return win.__thryveBootstrapPromise
      }

      const run = async () => {
        const cachedTrends = getCachedTrends<any>()
        if (cachedTrends.length > 0) {
          setGlobalTrends(cachedTrends)
        }

        if (!isBrowserOnline()) {
          return
        }

        try {
          console.log("[App] User authenticated, loading trends...")

          const {
            data: { user },
          } = await supabase.auth.getUser()
          if (!user) return

          // Load all existing trends first
          const { data: allTrends, error } = await supabase
            .from("trends")
            .select("*")
            .eq("user_id", user.id)
            .order("created_at", { ascending: false })

          if (error) throw error

          const trends = (allTrends || []).map((item) => ({
            id: item.id,
            title: item.title,
            summary: item.summary,
            interpretation: item.interpretation,
            category: item.category,
            impact: item.impact,
            detailedResearch: item.detailed_research,
            prototypePrompt: item.prototype_prompt,
            sources: item.sources,
            isHeart: item.is_heart,
            createdAt: new Date(item.created_at).getTime(),
          }))

          setGlobalTrends(trends)
          saveCachedTrends(trends)
          setDebugInfo((prev) => ({
            ...prev,
            trendsCount: trends.length,
            timestamp: new Date().toISOString(),
          }))
          console.log("[App] Loaded", trends.length, "existing trends")

          const currentWeekAutomaticTrends = await checkCurrentWeekTrends()
          console.log("[App] Current week automatic trends:", currentWeekAutomaticTrends.length)

          if (trends.length === 0) {
            console.log("[App] No existing trends found, bootstrapping initial trends...")
            await bootstrapNewTrends([])
          } else if (shouldRefreshTrends(currentWeekAutomaticTrends, HOME_MIN_WEEKLY_TRENDS)) {
            console.log(
              "[App] Only",
              currentWeekAutomaticTrends.length,
              "automatic trends this week (need 3), bootstrapping new trends...",
            )
            await bootstrapNewTrends(trends.map((t) => t.title))
          } else {
            console.log(
              "[App] Found",
              currentWeekAutomaticTrends.length,
              "automatic trends this week, no bootstrap needed",
            )
          }
          if (win) win.__thryveResearchBootstrapped = true
        } catch (error) {
          console.error("[App] Error initializing trends:", error)
        }
      }

      const p = run().finally(() => {
        if (win) win.__thryveBootstrapPromise = null
      })
      if (win) win.__thryveBootstrapPromise = p
      return p
    }

    const bootstrapNewTrends = async (existingTitles: string[]) => {
      try {
        console.log("[App] Starting bootstrap with", existingTitles.length, "existing titles")
        const response = await fetch("/api/research", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            bootstrap: true,
            mode: "seeds",
            existingTrends: existingTitles,
            count: 3, // Explicitly request 3 trends
          }),
        })

        if (!response.ok) {
          const errorText = await response.text()
          console.error("[App] Bootstrap API error:", response.status, errorText)
          throw new Error(`Bootstrap failed: ${response.status} - ${errorText}`)
        }

        const result = await response.json()
        console.log("[App] Bootstrap request completed successfully:", {
          hasSeeds: !!result.seeds,
          seedsCount: result.seeds?.length || 0,
          generationType: result.generationType,
        })
      } catch (error) {
        console.error("[App] Bootstrap failed:", error)
      }
    }

    initializeTrends()
  }, [authState])

  useEffect(() => {
    setVisitedTabs((prev) => {
      if (prev.has(activeTab)) return prev
      const next = new Set(prev)
      next.add(activeTab)
      return next
    })

    const container = screenContainerRef.current
    const prevTab = prevActiveTabRef.current
    if (container && prevTab !== activeTab) {
      tabScrollRef.current[prevTab] = container.scrollTop
      const savedTop = tabScrollRef.current[activeTab] ?? 0
      requestAnimationFrame(() => {
        if (screenContainerRef.current) {
          screenContainerRef.current.scrollTop = savedTop
        }
      })
    }
    prevActiveTabRef.current = activeTab
  }, [activeTab])

  useEffect(() => {
    if (activeTab === "ai-chat") {
      document.body.style.overflow = "hidden"
      document.documentElement.style.overflow = "hidden"
    } else {
      document.body.style.overflow = ""
      document.documentElement.style.overflow = ""
    }
    return () => {
      document.body.style.overflow = ""
      document.documentElement.style.overflow = ""
    }
  }, [activeTab])

  const renderAuthScreen = () => {
    switch (authState) {
      case "login":
        return (
          <LoginScreen
            onLogin={() => setAuthState("authenticated")}
            onSwitchToRegister={() => setAuthState("register")}
            onForgotPassword={() => setAuthState("forgot-password")}
          />
        )
      case "register":
        return (
          <RegisterScreen
            onRegister={() => setAuthState("authenticated")}
            onSwitchToLogin={() => setAuthState("login")}
          />
        )
      case "forgot-password":
        return <ForgotPasswordScreen onBackToLogin={() => setAuthState("login")} />
      default:
        return null
    }
  }

  const renderScreen = () => {
    const isVisited = (tab: string) => visitedTabs.has(tab) || activeTab === tab

    return (
      <>
        {isVisited("prototypes") && (
          <div className={activeTab === "prototypes" ? "block min-h-full" : "hidden"} aria-hidden={activeTab !== "prototypes"}>
            <PrototypesScreen />
          </div>
        )}
        {isVisited("trends") && (
          <div className={activeTab === "trends" ? "block min-h-full" : "hidden"} aria-hidden={activeTab !== "trends"}>
            <TrendsScreen trends={globalTrends} onTrendsUpdated={refreshGlobalTrends} />
          </div>
        )}
        {isVisited("utilities") && (
          <div className={activeTab === "utilities" ? "block min-h-full" : "hidden"} aria-hidden={activeTab !== "utilities"}>
            <UtilitiesScreen />
          </div>
        )}
        {isVisited("ai-chat") && (
          <div className={activeTab === "ai-chat" ? "block min-h-full" : "hidden"} aria-hidden={activeTab !== "ai-chat"}>
            <AIChatScreen />
          </div>
        )}
        {isVisited("teams") && (
          <div className={activeTab === "teams" ? "block min-h-full" : "hidden"} aria-hidden={activeTab !== "teams"}>
            <TeamsScreen />
          </div>
        )}
        {isVisited("profile") && (
          <div className={activeTab === "profile" ? "block min-h-full" : "hidden"} aria-hidden={activeTab !== "profile"}>
            <ProfileScreen />
          </div>
        )}
        {isVisited("notifications") && (
          <div className={activeTab === "notifications" ? "block min-h-full" : "hidden"} aria-hidden={activeTab !== "notifications"}>
            <NotificationsScreen
              userId={debugInfo.userId}
              accessToken={sessionToken}
              onBack={handleNotificationsBack}
              onNavigate={handleNotificationNavigate}
            />
          </div>
        )}
      </>
    )
  }

  const refreshGlobalTrends = async () => {
    try {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) return

      const { data: allTrends, error } = await supabase
        .from("trends")
        .select("*")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })

      if (error) throw error

      const trends = (allTrends || []).map((item) => ({
        id: item.id,
        title: item.title,
        summary: item.summary,
        interpretation: item.interpretation,
        category: item.category,
        impact: item.impact,
        detailedResearch: item.detailed_research,
        prototypePrompt: item.prototype_prompt,
        sources: item.sources,
        isHeart: item.is_heart,
        createdAt: new Date(item.created_at).getTime(),
      }))

      setGlobalTrends(trends)
      saveCachedTrends(trends)
      console.log("[App] Refreshed global trends:", trends.length)
    } catch (error) {
      console.error("[App] Failed to refresh global trends:", error)
    }
  }

  const handleSplashComplete = () => {
    setShowSplash(false)
    if (typeof window !== "undefined") {
      sessionStorage.setItem("thryve_splash_seen", "true")
    }
    const alreadyViewed = getHasViewedOnboarding()
    if (!alreadyViewed) {
      setShowOnboarding(true)
    }
  }

  const handleOnboardingComplete = () => {
    setHasViewedOnboarding()
    setShowAuthFade(true)
    setTimeout(() => {
      setShowOnboarding(false)
      setShowAuthFade(false)
    }, 300)
  }

  const handleOnboardingSkip = () => {
    setHasViewedOnboarding()
    setShowAuthFade(true)
    setTimeout(() => {
      setShowOnboarding(false)
      setShowAuthFade(false)
    }, 300)
  }

  if (authState === "loading") {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-[#7A1216] mx-auto mb-4"></div>
          <p className="text-gray-600">Loading...</p>
        </div>
      </div>
    )
  }

  if (showSplash) {
    return <SplashScreen onComplete={handleSplashComplete} />
  }

  if (showOnboarding) {
    return (
      <div className={showAuthFade ? "animate-fade-out" : ""}>
        <OnboardingScreen onComplete={handleOnboardingComplete} onSkip={handleOnboardingSkip} />
      </div>
    )
  }

  if (authState !== "authenticated") {
    return <div>{renderAuthScreen()}</div>
  }

  const handleMobileProfileToggle = () => {
    if (activeTab === "profile") {
      setActiveTab(previousTabRef.current || "prototypes")
    } else {
      previousTabRef.current = activeTab
      setActiveTab("profile")
    }
  }

  const handleOpenNotifications = () => {
    if (activeTab !== "profile" && activeTab !== "notifications") {
      previousTabRef.current = activeTab
    }
    setActiveTab("notifications")
  }

  const handleNotificationsBack = () => {
    setActiveTab(previousTabRef.current || "prototypes")
  }

  const handleNotificationNavigate = (tab: NotificationTargetTab) => {
    setVisitedTabs((prev) => new Set(prev).add(tab))
    setActiveTab(tab)
  }

  return (
  <div className="min-h-[100dvh] bg-white lg:bg-gray-50 flex flex-col">
      <div className="lg:flex lg:min-h-screen">
        <BottomNavigation
          activeTab={activeTab}
          onTabChange={setActiveTab}
          unreadNotificationCount={unreadNotificationCount}
          onNotificationsClick={handleOpenNotifications}
        />

        <div className="lg:flex-1 flex-1 relative lg:ml-64 flex flex-col h-[100dvh] lg:h-auto">{/* shift content right by sidebar width on desktop */}
          {/* Mobile iOS safe-area status bar shield */}
          <div className="h-[env(safe-area-inset-top)] w-full bg-white shrink-0 lg:hidden" />

          <div
            ref={screenContainerRef}
            className="relative flex-1 lg:min-h-screen lg:bg-white lg:p-6 overflow-y-auto"
            style={{ scrollBehavior: "auto" }}
          >
            {/* Mobile profile button inside header scroll flow (never hovers over scrolled switches or Chat Yve actions) */}
            <div className={`absolute top-3 ${activeTab === "ai-chat" ? "right-14" : "right-4"} z-20 flex items-center gap-2 lg:hidden`}>
              <button
                type="button"
                onClick={handleOpenNotifications}
                aria-label={`Notifications${unreadNotificationCount > 0 ? `, ${unreadNotificationCount} unread` : ""}`}
                aria-pressed={activeTab === "notifications"}
                className={`relative rounded-full border p-2 shadow-sm transition-colors active:scale-95 ${
                  activeTab === "notifications"
                    ? "border-red-200 bg-red-50 text-red-600"
                    : "border-gray-200 bg-white/95 text-gray-700 backdrop-blur-sm hover:bg-white"
                }`}
              >
                <Bell size={20} />
                {unreadNotificationCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full border-2 border-white bg-red-600 px-1 text-[9px] font-bold leading-none text-white">
                    {unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}
                  </span>
                )}
              </button>
              <button
                onClick={handleMobileProfileToggle}
                aria-label={activeTab === "profile" ? "Close profile" : "Open profile"}
                aria-pressed={activeTab === "profile"}
                className={`p-2 rounded-full border shadow-sm active:scale-95 ${
                  activeTab === "profile"
                    ? "bg-[#7A1216] text-white border-[#7A1216]"
                    : "bg-white/95 backdrop-blur-sm text-gray-700 border-gray-200 hover:bg-white"
                }`}
              >
                <User size={20} />
              </button>
            </div>

            {renderScreen()}
          </div>
        </div>
      </div>
    </div>
  )
}
