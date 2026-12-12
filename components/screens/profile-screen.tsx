"use client"

import { useState, useEffect } from "react"
import type { ReactNode } from "react"
import {
  Bell,
  Lightbulb,
  User,
  Shield,
  HelpCircle,
  LogOut,
  ChevronRight,
  KeyRound,
  Lock,
  Eye,
  EyeOff,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { Slider } from "@/components/ui/slider"
import { supabase } from "@/lib/supabase"
import { readProfilePrefs, writeProfilePrefs } from "@/lib/profile-prefs"
import { getClientCustomKeyHeaders } from "@/lib/custom-api-keys"
import { validatePasswordChangeInput } from "@/lib/validation"
import { PwaKeysPanel, type SystemKeysStatusResponse } from "@/components/pwa-keys-panel"
import { SupportTicketPanel } from "@/components/support-ticket-panel"
import {
  OFFLINE_CACHE_EVENT,
  type OfflineReadinessSummary,
  getCachedAuthUser,
  getCachedProfile,
  getOfflineReadinessSummary,
  isBrowserOnline,
  resetAndReloadPwaApp,
  saveCachedProfile,
  warmAllOfflineCaches,
} from "@/lib/offline-cache"
import { toast } from "sonner"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"

export function ProfileScreen() {
  const [autoGeneration, setAutoGeneration] = useState(false)
  const [dailyPrototypes, setDailyPrototypes] = useState([10])
  const [notifications, setNotifications] = useState(true)
  const [userProfile, setUserProfile] = useState<{
    first_name: string | null
    last_name: string | null
    auto_generate_prototypes: boolean | null
  } | null>(null)
  const [showConfirmDialog, setShowConfirmDialog] = useState(false)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [profileLoaded, setProfileLoaded] = useState(false)
  const [activeModal, setActiveModal] = useState<
    "profile" | "privacy" | "change-password" | "help" | "pwa-keys" | null
  >(null)
  const [editFirstName, setEditFirstName] = useState("")
  const [editLastName, setEditLastName] = useState("")
  const [savingProfile, setSavingProfile] = useState(false)
  const [modalNotice, setModalNotice] = useState("")
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmNewPassword, setConfirmNewPassword] = useState("")
  const [showCurrentPw, setShowCurrentPw] = useState(false)
  const [showNewPw, setShowNewPw] = useState(false)
  const [showConfirmNewPw, setShowConfirmNewPw] = useState(false)
  const [passwordError, setPasswordError] = useState("")
  const [offlineSummary, setOfflineSummary] = useState<OfflineReadinessSummary | null>(null)
  const [syncingOffline, setSyncingOffline] = useState(false)
  const [resettingApp, setResettingApp] = useState(false)
  const [keysStatus, setKeysStatus] = useState<SystemKeysStatusResponse | null>(null)
  const [loadingKeys, setLoadingKeys] = useState(false)

  useEffect(() => {
    const refreshSummary = () => {
      getOfflineReadinessSummary()
        .then(setOfflineSummary)
        .catch(() => null)
    }

    refreshSummary()
    window.addEventListener(OFFLINE_CACHE_EVENT, refreshSummary)
    window.addEventListener("online", refreshSummary)
    window.addEventListener("offline", refreshSummary)
    return () => {
      window.removeEventListener(OFFLINE_CACHE_EVENT, refreshSummary)
      window.removeEventListener("online", refreshSummary)
      window.removeEventListener("offline", refreshSummary)
    }
  }, [])

  const refreshKeysStatus = async () => {
    if (!isBrowserOnline()) return
    setLoadingKeys(true)
    try {
      const res = await fetch("/api/system/keys-status", {
        headers: getClientCustomKeyHeaders(),
        cache: "no-store",
      })
      if (res.ok) {
        const data = (await res.json()) as SystemKeysStatusResponse
        setKeysStatus(data)
      }
    } catch {
      // Ignore network/offline errors
    } finally {
      setLoadingKeys(false)
    }
  }

  useEffect(() => {
    refreshKeysStatus()
    const handleOnline = () => refreshKeysStatus()
    window.addEventListener("online", handleOnline)
    return () => window.removeEventListener("online", handleOnline)
  }, [])

  const handleSyncOfflineCache = async () => {
    if (!isBrowserOnline()) {
      toast.info("You are offline. Reconnect to sync fresh items for offline use.")
      return
    }
    setSyncingOffline(true)
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession()
      const next = await warmAllOfflineCaches(session?.access_token)
      setOfflineSummary(next)
      toast.success(
        next.isComplete
          ? "PWA offline cache is complete and ready!"
          : "Offline cache updated.",
      )
    } catch {
      toast.error("Failed to sync offline cache")
    } finally {
      setSyncingOffline(false)
    }
  }

  const handleResetPwaApp = async () => {
    if (!isBrowserOnline()) {
      toast.info("Connect to the internet first to pull the latest app update.")
      return
    }
    setResettingApp(true)
    toast.info("Clearing cached app shell and loading the latest version...")
    await resetAndReloadPwaApp()
  }

  useEffect(() => {
    const fetchUserProfile = async () => {
      try {
        const cachedUser = getCachedAuthUser()
        const cachedProfile = getCachedProfile()

        if (!isBrowserOnline() && cachedUser) {
          setUserId(cachedUser.id)
          setUserEmail(cachedUser.email)
          const prefs = readProfilePrefs(cachedUser.id)
          setDailyPrototypes([prefs.dailyPrototypes])
          setNotifications(prefs.notifications)
          if (cachedProfile) {
            setUserProfile(cachedProfile)
            setEditFirstName(cachedProfile.first_name || "")
            setEditLastName(cachedProfile.last_name || "")
            setAutoGeneration(cachedProfile.auto_generate_prototypes || false)
          }
          setProfileLoaded(true)
          return
        }

        const {
          data: { user },
        } = await supabase.auth.getUser()
        const uid = user?.id || cachedUser?.id || null
        setUserId(uid)
        setUserEmail(user?.email || cachedUser?.email || null)

        const prefs = readProfilePrefs(uid)
        setDailyPrototypes([prefs.dailyPrototypes])
        setNotifications(prefs.notifications)

        if (!user) {
          if (cachedProfile) {
            setUserProfile(cachedProfile)
            setEditFirstName(cachedProfile.first_name || "")
            setEditLastName(cachedProfile.last_name || "")
            setAutoGeneration(cachedProfile.auto_generate_prototypes || false)
          }
          setProfileLoaded(true)
          return
        }

        const { data: profile, error } = await supabase
          .from("profiles")
          .select("first_name, last_name, auto_generate_prototypes")
          .eq("id", user.id)
          .single()

        if (error) {
          console.error("Error fetching profile:", error)
          if (cachedProfile) {
            setUserProfile(cachedProfile)
            setEditFirstName(cachedProfile.first_name || "")
            setEditLastName(cachedProfile.last_name || "")
            setAutoGeneration(cachedProfile.auto_generate_prototypes || false)
          }
          setProfileLoaded(true)
          return
        }

        saveCachedProfile(profile)
        setUserProfile(profile)
        setEditFirstName(profile?.first_name || "")
        setEditLastName(profile?.last_name || "")
        setAutoGeneration(profile?.auto_generate_prototypes || false)
        setProfileLoaded(true)
      } catch (error) {
        console.error("Error fetching user profile:", error)
        const cachedProfile = getCachedProfile()
        if (cachedProfile) {
          setUserProfile(cachedProfile)
          setEditFirstName(cachedProfile.first_name || "")
          setEditLastName(cachedProfile.last_name || "")
          setAutoGeneration(cachedProfile.auto_generate_prototypes || false)
        }
        setProfileLoaded(true)
      }
    }

    fetchUserProfile()
  }, [])

  const handleDailyPrototypesChange = (val: number[]) => {
    setDailyPrototypes(val)
    writeProfilePrefs(userId, { dailyPrototypes: val[0] })
  }

  const handleNotificationsToggle = async (checked: boolean) => {
    setNotifications(checked)
    writeProfilePrefs(userId, { notifications: checked })
    if (checked && typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
      try {
        const perm = await Notification.requestPermission()
        if (perm === "granted") {
          toast.success("Browser notifications enabled")
        } else {
          toast.info("Notifications preference saved (browser permission not granted)")
        }
      } catch {
        // Ignore browser notification permission error
      }
    } else {
      toast.success(checked ? "Push notifications enabled" : "Push notifications muted")
    }
  }

  const handleSaveProfileNames = async () => {
    if (!userId || !editFirstName.trim()) return
    setSavingProfile(true)
    setModalNotice("")
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          first_name: editFirstName.trim(),
          last_name: editLastName.trim(),
        })
        .eq("id", userId)

      if (error) {
        setModalNotice(error.message || "Failed to update profile.")
      } else {
        setUserProfile((prev) => ({
          auto_generate_prototypes: prev?.auto_generate_prototypes ?? autoGeneration,
          first_name: editFirstName.trim(),
          last_name: editLastName.trim(),
        }))
        setModalNotice("Profile updated!")
      }
    } catch (err: any) {
      setModalNotice(err?.message || "Failed to update profile.")
    } finally {
      setSavingProfile(false)
    }
  }

  const openChangePasswordModal = () => {
    setModalNotice("")
    setPasswordError("")
    setCurrentPassword("")
    setNewPassword("")
    setConfirmNewPassword("")
    setShowCurrentPw(false)
    setShowNewPw(false)
    setShowConfirmNewPw(false)
    setActiveModal("change-password")
  }

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingProfile) return

    setPasswordError("")
    setModalNotice("")

    const check = validatePasswordChangeInput({
      currentPassword,
      newPassword,
      confirmPassword: confirmNewPassword,
    })
    if (!check.ok) {
      setPasswordError(check.error)
      return
    }

    if (!userEmail) {
      setPasswordError("No email is associated with this account.")
      return
    }

    if (!isBrowserOnline()) {
      setPasswordError("Connect to the internet to change your password.")
      return
    }

    setSavingProfile(true)
    try {
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: userEmail,
        password: currentPassword,
      })

      if (verifyError) {
        setPasswordError(
          verifyError.message.toLowerCase().includes("invalid login credentials")
            ? "Current password is incorrect."
            : verifyError.message,
        )
        return
      }

      const { error: updateError } = await supabase.auth.updateUser({
        password: newPassword,
      })

      if (updateError) {
        setPasswordError(updateError.message || "Failed to update password.")
        return
      }

      setCurrentPassword("")
      setNewPassword("")
      setConfirmNewPassword("")
      setModalNotice("Password updated successfully!")
      toast.success("Password updated successfully!")
    } catch (err: any) {
      setPasswordError(err?.message || "Failed to update password.")
    } finally {
      setSavingProfile(false)
    }
  }

  const handleSendPasswordReset = async () => {
    if (!userEmail) {
      setModalNotice("No email associated with this account.")
      return
    }
    setSavingProfile(true)
    setModalNotice("")
    try {
      const { error } = await supabase.auth.resetPasswordForEmail(userEmail, {
        redirectTo: typeof window !== "undefined" ? window.location.origin : undefined,
      })
      setModalNotice(error ? error.message : `Password reset instructions sent to ${userEmail}.`)
    } catch (err: any) {
      setModalNotice(err?.message || "Failed to request password reset.")
    } finally {
      setSavingProfile(false)
    }
  }

  const handleAutoGenerationToggle = (checked: boolean) => {
    console.log("[PROFILE-SCREEN] Toggle clicked:", {
      newValue: checked,
      oldValue: autoGeneration,
      willShowDialog: checked,
      timestamp: new Date().toISOString()
    })

    if (checked) {
      console.log("[PROFILE-SCREEN] Enabling toggle - showing confirmation dialog")
      setShowConfirmDialog(true)
    } else {
      console.log("[PROFILE-SCREEN] Disabling toggle - updating immediately")
      updateAutoGenerationSetting(false)
    }
  }

  const updateAutoGenerationSetting = async (enabled: boolean) => {
    try {
      console.log("[PROFILE-SCREEN] =================================")
      console.log("auto-gen option is here")
      console.log("[PROFILE-SCREEN] =================================")
      console.log("[PROFILE-SCREEN] Setting details:", {
        newValue: enabled,
        timestamp: new Date().toISOString()
      })

      const {
        data: { user },
      } = await supabase.auth.getUser()

      console.log("[PROFILE-SCREEN] Auth check:", {
        hasUser: !!user,
        userId: user?.id,
        userEmail: user?.email
      })

      if (!user) {
        console.error("[PROFILE-SCREEN] No user found for settings update")
        return
      }

      console.log("[PROFILE-SCREEN] Updating database...")
      const { error } = await supabase.from("profiles").update({ auto_generate_prototypes: enabled }).eq("id", user.id)

      console.log("[PROFILE-SCREEN] Database update result:", {
        hasError: !!error,
        errorMessage: error?.message,
        errorCode: error?.code,
        success: !error
      })

      if (error) {
        console.error("[PROFILE-SCREEN] Error updating auto-generation setting:", error)
        return
      }

      setAutoGeneration(enabled)
      console.log("[PROFILE-SCREEN] Successfully updated setting:", {
        oldValue: autoGeneration,
        newValue: enabled,
        stateUpdated: true
      })
      console.log(`Auto-generate prototypes ${enabled ? "enabled" : "disabled"}`)
    } catch (error) {
      console.error("[PROFILE-SCREEN] Error updating auto-generation setting:", error)
    }
  }

  const handleConfirmEnable = () => {
    updateAutoGenerationSetting(true)
    setShowConfirmDialog(false)
  }

  const handleSignOut = async () => {
    setConfirmSignOut(true)
  }

  const handleConfirmSignOut = async () => {
    try {
      const { error } = await supabase.auth.signOut()
      if (error) {
        console.error("Sign out error:", error)
      }
    } catch (error) {
      console.error("Sign out failed:", error)
    } finally {
      setConfirmSignOut(false)
    }
  }

  // Discriminated union types for settings items
  type ToggleItem = { icon: ReactNode; label: string; description: string; type: "toggle"; value: boolean; onChange: (checked: boolean) => void }
  type SliderItem = { icon: ReactNode; label: string; description: string; type: "slider"; value: number[]; onChange: (value: number[]) => void; min: number; max: number }
  type NavigationItem = { icon: ReactNode; label: string; description: string; type: "navigation"; onClick: () => void }
  type SettingItem = ToggleItem | SliderItem | NavigationItem
  interface SettingsGroup { title: string; items: SettingItem[] }

  const settingsGroups: SettingsGroup[] = [
    {
      title: "Prototype Generation",
      items: [
        {
          icon: <Lightbulb className="w-5 h-5" />,
          label: "Auto-generate from trends",
          description: "Automatically create prototypes when new trends are discovered",
          type: "toggle",
          value: autoGeneration,
          onChange: handleAutoGenerationToggle,
        },
        {
          icon: <Lightbulb className="w-5 h-5" />,
          label: "Daily prototype limit",
          description: `Generate up to ${dailyPrototypes[0]} prototypes per day`,
          type: "slider",
          value: dailyPrototypes,
          onChange: handleDailyPrototypesChange,
          min: 1,
          max: 20,
        },
      ],
    },
    {
      title: "Preferences",
      items: [
        {
          icon: <Bell className="w-5 h-5" />,
          label: "Push notifications",
          description: "Get notified about new trends and prototypes",
          type: "toggle",
          value: notifications,
          onChange: handleNotificationsToggle,
        },
      ],
    },
    {
      title: "Account",
      items: [
        {
          icon: <User className="w-5 h-5" />,
          label: "Profile settings",
          description: "Manage your account information",
          type: "navigation",
          onClick: () => {
            setModalNotice("")
            setActiveModal("profile")
          },
        },
        {
          icon: <Lock className="w-5 h-5" />,
          label: "Change password",
          description: "Update your account password",
          type: "navigation",
          onClick: openChangePasswordModal,
        },
        {
          icon: <Shield className="w-5 h-5" />,
          label: "Privacy & security",
          description: "Control your data and security settings",
          type: "navigation",
          onClick: () => {
            setModalNotice("")
            setActiveModal("privacy")
          },
        },
      ],
    },
    {
      title: "System & API Keys",
      items: [
        {
          icon: <KeyRound className="w-5 h-5" />,
          label: "PWA & API Keys",
          description: keysStatus
            ? `${offlineSummary?.isComplete ? "Offline Ready" : "Caching"} · Gemini ${keysStatus.gemini.label} · Tavily ${keysStatus.tavily.label}`
            : `${offlineSummary?.isComplete ? "Offline Ready" : "Offline Cache"} · Gemini & Tavily key rotation`,
          type: "navigation",
          onClick: () => {
            setModalNotice("")
            setActiveModal("pwa-keys")
            refreshKeysStatus()
          },
        },
      ],
    },
    {
      title: "Support",
      items: [
        {
          icon: <HelpCircle className="w-5 h-5" />,
          label: "Help & feedback",
          description: "Get help or send us feedback",
          type: "navigation",
          onClick: () => {
            setModalNotice("")
            setActiveModal("help")
          },
        },
      ],
    },
  ]

  return (
    <div className="p-4 pb-[calc(7.5rem+env(safe-area-inset-bottom))] lg:pb-6 space-y-6 lg:pl-8 lg:pr-8 xl:pl-12 xl:pr-12">
      <div className="mb-6 pr-12 lg:pr-0">
        <h1 className="text-2xl font-bold text-[#7A1216] mb-2">Profile</h1>
        <p className="text-sm text-gray-600">Manage your account and preferences</p>
      </div>

      <Card className="bg-[#FF000F] text-white">
        <CardContent className="p-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 bg-white/20 rounded-full flex items-center justify-center">
              <User className="w-8 h-8" />
            </div>
            <div>
              <h3 className="text-lg font-semibold">
                {userProfile?.first_name && userProfile?.last_name
                  ? `${userProfile.first_name} ${userProfile.last_name}`
                  : userProfile?.first_name
                    ? userProfile.first_name
                    : !profileLoaded
                      ? "Loading..."
                      : userEmail?.split("@")[0] || "Thryve User"}
              </h3>
              {userEmail && <p className="text-xs text-white/80">{userEmail}</p>}
            </div>
          </div>
        </CardContent>
      </Card>

      {settingsGroups.map((group) => (
        <div key={group.title} className="space-y-3">
          <h2 className="text-lg font-semibold text-gray-900">{group.title}</h2>

          <Card>
            <CardContent className="p-0">
              {group.items.map((item, index) => (
                <div
                  key={item.label}
                  onClick={item.type === "navigation" ? item.onClick : undefined}
                  role={item.type === "navigation" ? "button" : undefined}
                  tabIndex={item.type === "navigation" ? 0 : undefined}
                  onKeyDown={
                    item.type === "navigation"
                      ? (e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            item.onClick()
                          }
                        }
                      : undefined
                  }
                  className={`p-4 ${index !== group.items.length - 1 ? "border-b border-gray-100" : ""} ${
                    item.type === "navigation" ? "cursor-pointer hover:bg-gray-50 transition-colors" : ""
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3 flex-1">
                      <div className="text-[#7A1216]">{item.icon}</div>
                      <div className="flex-1">
                        <p className="font-medium text-gray-900">{item.label}</p>
                        <p className="text-sm text-gray-600">{item.description}</p>
                      </div>
                    </div>

                    <div className="flex items-center">
                      {item.type === "toggle" && (
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={item.value as boolean}
                            onCheckedChange={(checked) => {
                              console.log(`Switch toggled: ${checked}`)
                              item.onChange(checked)
                            }}
                            className="data-[state=checked]:bg-[#7A1216] data-[state=unchecked]:bg-gray-300"
                          />
                          <span className="text-xs text-gray-500 ml-1">{item.value ? "ON" : "OFF"}</span>
                        </div>
                      )}

                      {item.type === "navigation" && <ChevronRight className="w-5 h-5 text-gray-400" />}
                    </div>
                  </div>

                  {item.type === "slider" && (
                    <div className="mt-4 px-8">
                      <Slider
                        value={item.value as number[]}
                        onValueChange={item.onChange}
                        min={item.min}
                        max={item.max}
                        step={1}
                        className="w-full"
                      />
                      <div className="flex justify-between text-xs text-gray-500 mt-1">
                        <span>{item.min}</span>
                        <span>{item.max}</span>
                      </div>
                    </div>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ))}

      <Card className="border-red-200">
        <CardContent className="p-4">
          <Button
            variant="ghost"
            className="w-full justify-start text-red-600 hover:text-red-700 hover:bg-red-50"
            onClick={handleSignOut}
          >
            <LogOut className="w-5 h-5 mr-3" />
            Sign out
          </Button>
        </CardContent>
      </Card>

      <div className="text-center text-xs text-gray-500 pb-4">Thryve v1.0.0</div>

      <Dialog open={showConfirmDialog} onOpenChange={setShowConfirmDialog}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Enable Auto-Generate Prototypes?</DialogTitle>
            <DialogDescription>
              This will automatically generate prototypes whenever new trends are discovered automatically by the
              system. This feature uses AI resources and may generate multiple prototypes per day.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex gap-2">
            <Button variant="outline" onClick={() => setShowConfirmDialog(false)}>
              No
            </Button>
            <Button onClick={handleConfirmEnable} className="bg-[#7A1216] hover:bg-[#5A0E11]">
              Yes, Enable
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm sign out dialog */}
      {confirmSignOut && (
        <ConfirmDialog
          open={confirmSignOut}
          onOpenChange={setConfirmSignOut}
          title="Sign out"
          description="You will be signed out of your account and lose your current session."
          onConfirm={handleConfirmSignOut}
          confirmLabel="Sign out"
          cancelLabel="Cancel"
          destructive
        />
      )}

      <Dialog open={activeModal !== null} onOpenChange={(open) => !open && setActiveModal(null)}>
        <DialogContent
          className={
            activeModal === "pwa-keys"
              ? "sm:max-w-xl max-h-[85vh] overflow-y-auto"
              : activeModal === "help" || activeModal === "change-password"
                ? "sm:max-w-md max-h-[85vh] overflow-y-auto"
                : "sm:max-w-md"
          }
        >
          {activeModal === "pwa-keys" && (
            <>
              <DialogHeader>
                <DialogTitle>PWA &amp; API Key Rotation</DialogTitle>
                <DialogDescription>
                  Manage offline app cache and monitor or add Gemini &amp; Tavily keys for automatic limit rotation.
                </DialogDescription>
              </DialogHeader>
              <PwaKeysPanel
                offlineSummary={offlineSummary}
                syncingOffline={syncingOffline}
                resettingApp={resettingApp}
                onSyncOffline={handleSyncOfflineCache}
                onResetApp={handleResetPwaApp}
                keysStatus={keysStatus}
                loadingKeys={loadingKeys}
                onRefreshKeys={refreshKeysStatus}
              />
              <DialogFooter>
                <Button variant="outline" onClick={() => setActiveModal(null)}>
                  Close
                </Button>
              </DialogFooter>
            </>
          )}
          {activeModal === "profile" && (
            <>
              <DialogHeader>
                <DialogTitle>Profile Settings</DialogTitle>
                <DialogDescription>Update your display name for Thryve and team workspaces.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-2">
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-gray-700">First Name</label>
                  <Input
                    value={editFirstName}
                    onChange={(e) => setEditFirstName(e.target.value)}
                    placeholder="First name"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-gray-700">Last Name</label>
                  <Input
                    value={editLastName}
                    onChange={(e) => setEditLastName(e.target.value)}
                    placeholder="Last name"
                  />
                </div>
                {userEmail && <p className="text-xs text-gray-500">Email: {userEmail}</p>}
                {modalNotice && <p className="text-sm text-[#7A1216] font-medium">{modalNotice}</p>}
              </div>
              <DialogFooter className="flex gap-2">
                <Button variant="outline" onClick={() => setActiveModal(null)}>
                  Close
                </Button>
                <Button
                  onClick={handleSaveProfileNames}
                  disabled={savingProfile || !userId || !editFirstName.trim()}
                  className="bg-[#7A1216] hover:bg-[#5A0E11] text-white"
                >
                  {savingProfile ? "Saving..." : "Save Changes"}
                </Button>
              </DialogFooter>
            </>
          )}

          {activeModal === "privacy" && (
            <>
              <DialogHeader>
                <DialogTitle>Privacy &amp; Security</DialogTitle>
                <DialogDescription>Manage password security and data privacy protections.</DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-2 text-sm text-gray-700">
                <div className="p-3 rounded-lg bg-gray-50 border border-gray-200 space-y-1">
                  <p className="font-medium text-gray-900">PII Redaction Enabled</p>
                  <p className="text-xs text-gray-600">
                    Uploaded datasets are sanitized prior to AI dashboard generation.
                  </p>
                  <div className="flex gap-3 pt-1 text-xs">
                    <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-[#7A1216] underline">
                      Terms &amp; Conditions
                    </a>
                    <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-[#7A1216] underline">
                      Privacy Policy
                    </a>
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="font-medium text-gray-900">Password &amp; Recovery</p>
                  <p className="text-xs text-gray-600">
                    Update your password directly or send a reset link to {userEmail || "your registered email"}.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" onClick={openChangePasswordModal} disabled={savingProfile || !userEmail}>
                      Change Password
                    </Button>
                    <Button
                      variant="outline"
                      onClick={handleSendPasswordReset}
                      disabled={savingProfile || !userEmail}
                    >
                      {savingProfile ? "Sending..." : "Send Reset Email"}
                    </Button>
                  </div>
                </div>
                {modalNotice && <p className="text-sm text-[#7A1216] font-medium">{modalNotice}</p>}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setActiveModal(null)}>
                  Close
                </Button>
              </DialogFooter>
            </>
          )}

          {activeModal === "change-password" && (
            <>
              <DialogHeader>
                <DialogTitle>Change Password</DialogTitle>
                <DialogDescription>
                  Verify your current password and choose a new password (at least 6 characters).
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleChangePassword} className="space-y-4 py-2">
                {passwordError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                    {passwordError}
                  </div>
                )}
                {modalNotice && (
                  <div className="rounded-lg border border-green-200 bg-green-50 p-2.5 text-xs font-medium text-green-700">
                    {modalNotice}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label htmlFor="current-password" className="text-sm font-medium text-gray-700">
                    Current Password
                  </label>
                  <div className="relative">
                    <Input
                      id="current-password"
                      type={showCurrentPw ? "text" : "password"}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      disabled={savingProfile}
                      className="pr-10"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPw((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 cursor-pointer"
                      aria-label={showCurrentPw ? "Hide current password" : "Show current password"}
                    >
                      {showCurrentPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="new-password" className="text-sm font-medium text-gray-700">
                    New Password
                  </label>
                  <div className="relative">
                    <Input
                      id="new-password"
                      type={showNewPw ? "text" : "password"}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      disabled={savingProfile}
                      className="pr-10"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPw((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 cursor-pointer"
                      aria-label={showNewPw ? "Hide new password" : "Show new password"}
                    >
                      {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="confirm-new-password" className="text-sm font-medium text-gray-700">
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Input
                      id="confirm-new-password"
                      type={showConfirmNewPw ? "text" : "password"}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      disabled={savingProfile}
                      className="pr-10"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmNewPw((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 cursor-pointer"
                      aria-label={showConfirmNewPw ? "Hide confirm password" : "Show confirm password"}
                    >
                      {showConfirmNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <DialogFooter className="flex gap-2 pt-1">
                  <Button type="button" variant="outline" onClick={() => setActiveModal(null)} disabled={savingProfile}>
                    Close
                  </Button>
                  <Button
                    type="submit"
                    disabled={savingProfile || !currentPassword || !newPassword || !confirmNewPassword}
                    className="bg-[#7A1216] hover:bg-[#5A0E11] text-white"
                  >
                    {savingProfile ? "Updating..." : "Update Password"}
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}

          {activeModal === "help" && (
            <>
              <DialogHeader>
                <DialogTitle>Help &amp; Support Ticket</DialogTitle>
                <DialogDescription>Submit a support ticket or send feedback to the Thryve team.</DialogDescription>
              </DialogHeader>
              <SupportTicketPanel
                userId={userId}
                userEmail={userEmail}
                reporterName={
                  [userProfile?.first_name, userProfile?.last_name].filter(Boolean).join(" ") || undefined
                }
                onClose={() => setActiveModal(null)}
              />
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
