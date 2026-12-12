"use client"

import { useState } from "react"
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FlaskConical,
  HardDriveDownload,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { toast } from "sonner"
import {
  getClientCustomKeyHeaders,
  maskApiKey,
  readClientCustomKeys,
  readClientPreferredSlot,
  saveClientCustomKeys,
  saveClientPreferredSlot,
} from "@/lib/custom-api-keys"
import { isBrowserOnline, type OfflineReadinessSummary } from "@/lib/offline-cache"
import { formatDateTimePH } from "@/lib/datetime"

export interface KeySlotStatus {
  index: number
  slot: number
  maskedKey: string
  source: "server" | "custom"
  status: "ready" | "limit_hit"
  cooldownRemainingSec: number
  isActive: boolean
}

export interface ApiKeyPoolStatus {
  activeSlot: number
  totalKeys: number
  label: string
  mode: "manual" | "auto"
  preferredSlot: number | null
  keys: KeySlotStatus[]
}

export interface SystemKeysStatusResponse {
  gemini: ApiKeyPoolStatus
  tavily: ApiKeyPoolStatus
  updatedAt: string
}

interface SlotTestResult {
  status: "ready" | "limit_hit" | "invalid" | "error"
  latencyMs: number
  error?: string
  warning?: string
}

interface PwaKeysPanelProps {
  offlineSummary: OfflineReadinessSummary | null
  syncingOffline: boolean
  resettingApp: boolean
  onSyncOffline: () => void
  onResetApp: () => void
  keysStatus: SystemKeysStatusResponse | null
  loadingKeys: boolean
  onRefreshKeys: () => void
}

interface ProviderPoolSectionProps {
  provider: "gemini" | "tavily"
  title: string
  subtitle: string
  placeholder: string
  icon: "gemini" | "tavily"
  pool: ApiKeyPoolStatus | undefined
  loading: boolean
  onRefreshKeys: () => void
}

function ProviderPoolSection({
  provider,
  title,
  subtitle,
  placeholder,
  icon,
  pool,
  loading,
  onRefreshKeys,
}: ProviderPoolSectionProps) {
  const [newKey, setNewKey] = useState("")
  const [showKey, setShowKey] = useState(false)
  const [adding, setAdding] = useState(false)
  const [testingSlot, setTestingSlot] = useState<number | null>(null)
  const [slotResults, setSlotResults] = useState<Record<number, SlotTestResult>>({})
  const [inlineError, setInlineError] = useState("")

  const localPreferredSlot = readClientPreferredSlot(provider)
  const effectivePreferredSlot = pool?.preferredSlot ?? localPreferredSlot

  const handleSelectSlot = (slotNumber: number | null) => {
    saveClientPreferredSlot(provider, slotNumber)
    onRefreshKeys()
    if (slotNumber === null) {
      toast.info(`${title}: switched back to automatic rotation`)
    } else {
      toast.success(`${title}: Key #${slotNumber} set as primary (with auto failover)`)
    }
  }

  const handleTestSlot = async (slotNumber: number) => {
    setTestingSlot(slotNumber)
    try {
      const res = await fetch("/api/system/keys-status", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getClientCustomKeyHeaders(),
        },
        body: JSON.stringify({ provider, slot: slotNumber }),
      })
      const data = await res.json()
      const result: SlotTestResult = {
        status: data?.status || (res.ok && data?.valid ? "ready" : "error"),
        latencyMs: typeof data?.latencyMs === "number" ? data.latencyMs : 0,
        error: data?.error,
        warning: data?.warning,
      }
      setSlotResults((prev) => ({ ...prev, [slotNumber]: result }))
      onRefreshKeys()

      if (result.status === "ready") {
        toast.success(`${title} #${slotNumber}: Ready (${result.latencyMs}ms)`)
      } else if (result.status === "limit_hit") {
        toast.warning(`${title} #${slotNumber}: Limit hit — failover ready`)
      } else {
        toast.error(`${title} #${slotNumber}: ${result.error || "Key test failed"}`)
      }
    } catch {
      toast.error(`Failed to test ${title} #${slotNumber}`)
    } finally {
      setTestingSlot(null)
    }
  }

  const handleAddKey = async () => {
    const trimmed = newKey.trim()
    setInlineError("")
    if (!trimmed || trimmed.length < 8) {
      setInlineError("Enter a valid API key (at least 8 characters).")
      return
    }

    const existingCustom = readClientCustomKeys(provider)
    if (existingCustom.includes(trimmed)) {
      setInlineError("This key is already in your custom rotation list.")
      return
    }

    setAdding(true)
    try {
      const res = await fetch("/api/system/keys-status", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...getClientCustomKeyHeaders(),
        },
        body: JSON.stringify({ provider, apiKey: trimmed }),
      })
      const data = await res.json()

      if (!res.ok || !data?.valid) {
        const msg = data?.error || "API key validation failed."
        setInlineError(msg)
        toast.error(msg)
        return
      }

      saveClientCustomKeys(provider, [...existingCustom, trimmed])
      setNewKey("")
      setInlineError("")
      onRefreshKeys()

      if (data.limitHit) {
        toast.warning(`${title}: key added, though it is currently at its quota limit (cooldown active).`)
      } else if (data.warning) {
        toast.info(data.warning)
      } else {
        toast.success(`${title}: key verified and added to rotation!`)
      }
    } catch {
      setInlineError("Network error while verifying key.")
      toast.error("Failed to verify API key")
    } finally {
      setAdding(false)
    }
  }

  const handleRemoveCustomKey = (slot: KeySlotStatus) => {
    const existing = readClientCustomKeys(provider)
    const idx = existing.findIndex((k) => maskApiKey(k) === slot.maskedKey)
    if (idx === -1) return
    const updated = [...existing.slice(0, idx), ...existing.slice(idx + 1)]
    saveClientCustomKeys(provider, updated)
    if (effectivePreferredSlot === slot.slot) {
      saveClientPreferredSlot(provider, null)
    }
    setSlotResults({})
    toast.success(`Removed custom key (${slot.maskedKey})`)
    onRefreshKeys()
  }

  const totalKeys = pool?.totalKeys ?? 0
  const activeSlot = pool?.activeSlot ?? 0
  const limitHitCount = (pool?.keys ?? []).filter((k) => {
    const live = slotResults[k.slot]
    return live ? live.status === "limit_hit" : k.status === "limit_hit"
  }).length

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
            {icon === "gemini" ? <Sparkles className="h-4 w-4" /> : <Search className="h-4 w-4" />}
          </div>
          <div>
            <h4 className="text-sm font-semibold text-gray-900">{title}</h4>
            <p className="text-xs text-gray-500">{subtitle}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-gray-100 px-2.5 py-1 text-xs font-semibold text-gray-800">
            <KeyRound className="h-3 w-3 text-gray-500" />
            {totalKeys > 0 ? `Key ${activeSlot} / ${totalKeys}` : "0 / 0"}
          </span>
          {effectivePreferredSlot !== null && totalKeys > 1 && (
            <button
              type="button"
              onClick={() => handleSelectSlot(null)}
              className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-100"
              title="Switch back to automatic round-robin rotation"
            >
              Pinned #{effectivePreferredSlot} · Auto
            </button>
          )}
          {limitHitCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-1 text-[11px] font-medium text-amber-800">
              <AlertTriangle className="h-3 w-3" />
              {limitHitCount} limited
            </span>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 text-gray-500"
            onClick={() => {
              onRefreshKeys()
              toast.info(`${title}: refreshed slot list`)
            }}
            disabled={loading}
            title="Refresh key status"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>
      </div>

      {/* Configured Key Slots */}
      <div className="space-y-1.5">
        {!pool ? (
          <div className="rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-500">
            Loading key rotation status...
          </div>
        ) : pool.keys.length === 0 ? (
          <div className="rounded-lg border border-dashed border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            No {title} configured yet. Add one below to enable this provider.
          </div>
        ) : (
          pool.keys.map((slot) => {
            const live = slotResults[slot.slot]
            const effectiveStatus = live ? live.status : slot.status
            const isChosen =
              effectivePreferredSlot !== null ? effectivePreferredSlot === slot.slot : slot.isActive
            const isTesting = testingSlot === slot.slot

            return (
              <div
                key={`${provider}-${slot.slot}-${slot.maskedKey}`}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
                  isChosen
                    ? "border-red-200 bg-red-50/40"
                    : "border-gray-100 bg-gray-50/70"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="inline-flex h-5 min-w-[26px] items-center justify-center rounded bg-white px-1.5 font-mono text-[11px] font-semibold text-gray-700 border border-gray-200">
                    #{slot.slot}
                  </span>
                  <span className="font-mono text-gray-800 truncate">{slot.maskedKey}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                      slot.source === "custom"
                        ? "bg-purple-100 text-purple-700"
                        : "bg-gray-200/80 text-gray-600"
                    }`}
                  >
                    {slot.source === "custom" ? "Custom" : "Server"}
                  </span>

                  {effectiveStatus === "limit_hit" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700">
                      <AlertTriangle className="h-3 w-3" />
                      {slot.cooldownRemainingSec > 0
                        ? `Limit Hit (${slot.cooldownRemainingSec}s)`
                        : "Limit Hit"}
                    </span>
                  ) : effectiveStatus === "invalid" || effectiveStatus === "error" ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700">
                      Invalid Key
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                      <CheckCircle2 className="h-3 w-3" />
                      {live?.latencyMs ? `Ready · ${live.latencyMs}ms` : "Ready"}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0 ml-auto">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-6 px-2 text-[11px] bg-white"
                    onClick={() => handleTestSlot(slot.slot)}
                    disabled={isTesting || testingSlot !== null}
                    title={`Send live test request using Key #${slot.slot}`}
                  >
                    <FlaskConical className={`h-3 w-3 mr-1 ${isTesting ? "animate-pulse text-red-600" : ""}`} />
                    {isTesting ? "Testing..." : "Test"}
                  </Button>

                  <Button
                    type="button"
                    variant={isChosen ? "default" : "outline"}
                    size="sm"
                    className={`h-6 px-2 text-[11px] ${
                      isChosen
                        ? "bg-red-600 hover:bg-red-700 text-white"
                        : "bg-white text-gray-700 hover:bg-gray-100"
                    }`}
                    onClick={() =>
                      handleSelectSlot(effectivePreferredSlot === slot.slot ? null : slot.slot)
                    }
                    title={
                      effectivePreferredSlot === slot.slot
                        ? "Currently pinned first; click to unpin back to Auto"
                        : `Set Key #${slot.slot} as the primary active key`
                    }
                  >
                    {isChosen && <Check className="h-3 w-3 mr-1" />}
                    {effectivePreferredSlot === slot.slot
                      ? "Running"
                      : slot.isActive
                        ? "Active"
                        : "Use"}
                  </Button>

                  {slot.source === "custom" && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-gray-400 hover:text-red-600"
                      onClick={() => handleRemoveCustomKey(slot)}
                      title="Remove custom key"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Add Key Input */}
      <div className="pt-1 space-y-1.5">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Input
              type={showKey ? "text" : "password"}
              value={newKey}
              onChange={(e) => {
                setNewKey(e.target.value)
                if (inlineError) setInlineError("")
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  handleAddKey()
                }
              }}
              placeholder={placeholder}
              className="h-9 pr-9 text-xs font-mono"
              disabled={adding}
            />
            <button
              type="button"
              onClick={() => setShowKey((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
              tabIndex={-1}
              aria-label={showKey ? "Hide API key" : "Show API key"}
            >
              {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            </button>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={handleAddKey}
            disabled={adding || !newKey.trim()}
            className="h-9 shrink-0 gap-1.5 bg-red-600 hover:bg-red-700 text-white text-xs"
          >
            <Plus className="h-3.5 w-3.5" />
            {adding ? "Verifying..." : "Add Key"}
          </Button>
        </div>
        {inlineError && <p className="text-[11px] text-red-600">{inlineError}</p>}
        <p className="text-[11px] text-gray-400">
          Your selected key runs first on every request (local &amp; Vercel), with automatic failover if it hits a limit.
        </p>
      </div>
    </div>
  )
}

export function PwaKeysPanel({
  offlineSummary,
  syncingOffline,
  resettingApp,
  onSyncOffline,
  onResetApp,
  keysStatus,
  loadingKeys,
  onRefreshKeys,
}: PwaKeysPanelProps) {
  const online = isBrowserOnline()

  const readyTotal =
    (offlineSummary?.readyPrototypesCount ?? 0) + (offlineSummary?.readyUtilitiesCount ?? 0)

  return (
    <div className="space-y-4">
      {/* PWA Offline Cache Section */}
      <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-red-50 text-red-600">
              <HardDriveDownload className="h-4 w-4" />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-gray-900">PWA Offline Cache</h4>
              <p className="text-xs text-gray-500">
                {!offlineSummary
                  ? "Checking cached pages and previews..."
                  : offlineSummary.isComplete
                    ? "Cached views, chats, and saved prototypes work offline."
                    : "Tap Sync Cache while online to prepare offline snapshots."}
              </p>
            </div>
          </div>

          {offlineSummary && (
            <span
              className={`shrink-0 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                !offlineSummary.isComplete
                  ? "bg-blue-100 text-blue-700"
                  : online
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-amber-100 text-amber-800"
              }`}
            >
              {offlineSummary.isComplete && <CheckCircle2 className="h-3 w-3" />}
              {!offlineSummary.isComplete
                ? "Caching..."
                : online
                  ? "Ready Offline"
                  : "Offline Mode"}
            </span>
          )}
        </div>

        {offlineSummary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
            <div className="rounded-lg bg-white border border-gray-100 px-2 py-1.5">
              <p className="text-xs font-semibold text-gray-900">
                {offlineSummary.previewsCachedCount}/{readyTotal}
              </p>
              <p className="text-[11px] text-gray-500">Previews</p>
            </div>
            <div className="rounded-lg bg-white border border-gray-100 px-2 py-1.5">
              <p className="text-xs font-semibold text-gray-900">
                {offlineSummary.prototypesCount} / {offlineSummary.utilitiesCount}
              </p>
              <p className="text-[11px] text-gray-500">Proto / Data</p>
            </div>
            <div className="rounded-lg bg-white border border-gray-100 px-2 py-1.5">
              <p className="text-xs font-semibold text-gray-900">
                {offlineSummary.conversationsCount}
              </p>
              <p className="text-[11px] text-gray-500">Chats</p>
            </div>
            <div className="rounded-lg bg-white border border-gray-100 px-2 py-1.5">
              <p className="text-xs font-semibold text-gray-900">
                {offlineSummary.shellCached ? `${offlineSummary.shellAssetsCount} files` : "Pending"}
              </p>
              <p className="text-[11px] text-gray-500">App Shell</p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-gray-500">
            {offlineSummary?.lastSyncedAt
              ? `Last synced ${formatDateTimePH(offlineSummary.lastSyncedAt)}`
              : "Not synced yet"}
          </span>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs bg-white"
              onClick={onSyncOffline}
              disabled={syncingOffline || resettingApp}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncingOffline ? "animate-spin" : ""}`} />
              {syncingOffline ? "Syncing..." : "Sync Cache"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 gap-1.5 text-xs bg-white border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800"
              onClick={onResetApp}
              disabled={syncingOffline || resettingApp}
            >
              <RotateCcw className={`h-3.5 w-3.5 ${resettingApp ? "animate-spin" : ""}`} />
              {resettingApp ? "Updating..." : "Reset App"}
            </Button>
          </div>
        </div>
      </div>

      {/* Gemini Key Rotation Pool */}
      <ProviderPoolSection
        provider="gemini"
        title="Gemini AI Keys"
        subtitle="Rotated automatically on 429 quota limits across Chat Yve, Prototypes & Analysis"
        placeholder="Paste Gemini API key (e.g. AIza... or AQ....)"
        icon="gemini"
        pool={keysStatus?.gemini}
        loading={loadingKeys}
        onRefreshKeys={onRefreshKeys}
      />

      {/* Tavily Key Rotation Pool */}
      <ProviderPoolSection
        provider="tavily"
        title="Tavily Search Keys"
        subtitle="Rotated automatically for Trends Discovery, News & Research"
        placeholder="Paste Tavily API key (e.g. tvly-...)"
        icon="tavily"
        pool={keysStatus?.tavily}
        loading={loadingKeys}
        onRefreshKeys={onRefreshKeys}
      />
    </div>
  )
}
