"use client"

import { useState, useEffect } from "react"
import { Search, Plus, ArrowLeft, X, ArrowUpRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
import { TeamDetails } from "@/components/team-details"
import { createClient } from "@/lib/supabase"
import { getCachedWorkspaces, isBrowserOnline, saveCachedWorkspaces } from "@/lib/offline-cache"

export function TeamsScreen() {
  const [searchQuery, setSearchQuery] = useState("")
  const [showCreateTeamSheet, setShowCreateTeamSheet] = useState(false)
  const [showJoinTeamModal, setShowJoinTeamModal] = useState(false)
  const [showDotsMenu, setShowDotsMenu] = useState(false)
  const [teamName, setTeamName] = useState("")
  const [teamDescription, setTeamDescription] = useState("")
  const [teamCode, setTeamCode] = useState("")
  const [selectedTeam, setSelectedTeam] = useState<any>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const [teams, setTeams] = useState<any[]>(() => getCachedWorkspaces<any>())

  const getAuthHeaders = async (): Promise<Record<string, string>> => {
    try {
      const supabase = createClient()
      const {
        data: { session },
      } = await supabase.auth.getSession()
      if (session?.access_token) {
        return { Authorization: `Bearer ${session.access_token}` }
      }
    } catch {
      // Guest fallback
    }
    return {}
  }

  const fetchTeamsFromSupabase = async () => {
    if (!isBrowserOnline()) {
      return getCachedWorkspaces<any>()
    }
    try {
      const headers = await getAuthHeaders()
      const res = await fetch("/api/workspaces", { headers, cache: "no-store" })
      if (!res.ok) return getCachedWorkspaces<any>()
      const data = await res.json()
      const list = Array.isArray(data.teams) ? data.teams : []
      saveCachedWorkspaces(list)
      return list
    } catch (error) {
      console.error("[Teams-Screen] Error fetching teams:", error)
      return getCachedWorkspaces<any>()
    }
  }

  const createTeamInSupabase = async (name: string, description: string) => {
    const headers = await getAuthHeaders()
    const res = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({
        action: "createTeam",
        name: name.trim(),
        description: description?.trim() || "Workspace Description",
      }),
    })
    const data = await res.json()
    if (!res.ok || !data.success || !data.team) {
      throw new Error(data.error || "Failed to create team")
    }
    return data.team
  }

  const joinTeamInSupabase = async (code: string) => {
    const headers = await getAuthHeaders()
    const res = await fetch("/api/workspaces", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({
        action: "joinTeam",
        teamCode: code.trim().toUpperCase(),
      }),
    })
    const data = await res.json()
    if (!res.ok || !data.success || !data.team) {
      throw new Error(data.error || "Failed to join team")
    }
    return data.team
  }

  useEffect(() => {
    fetchTeams(getCachedWorkspaces<any>().length > 0)
  }, [])

  const fetchTeams = async (silent = false) => {
    try {
      if (!silent) setLoading(true)
      console.log("[Teams-Screen] Fetching teams using client-side approach")
      
      // Use client-side database operations like trends
      const teamsData = await fetchTeamsFromSupabase()
      setTeams(teamsData)
    } catch (error) {
      console.error("Error fetching teams:", error)
    } finally {
      setLoading(false)
    }
  }

  const filteredTeams = teams.filter(
    (team) =>
      team.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      team.description.toLowerCase().includes(searchQuery.toLowerCase()),
  )

  const hasTeams = teams.length > 0

  const handleCreateTeam = () => {
    setShowCreateTeamSheet(true)
    setShowDotsMenu(false)
  }

  const handleJoinTeam = () => {
    setShowJoinTeamModal(true)
    setShowDotsMenu(false)
  }

  const handleSubmitCreateTeam = async () => {
    if (!teamName.trim()) return
    if (!isBrowserOnline()) {
      setError("You are offline. Reconnect to create a workspace.")
      return
    }

    try {
      setLoading(true)
      setError("")

      console.log("[Teams-Screen] Creating team using client-side approach")

      // Use client-side database operations like trends
      const newTeam = await createTeamInSupabase(teamName, teamDescription)
      setTeams((prev) => [...prev, newTeam])
      setShowCreateTeamSheet(false)
      setTeamName("")
      setTeamDescription("")
    } catch (error: any) {
      console.error("Error creating team:", error)
      setError(error.message || "Failed to create team")
    } finally {
      setLoading(false)
    }
  }

  const handleSubmitJoinTeam = async () => {
    if (!teamCode.trim()) return
    if (!isBrowserOnline()) {
      setError("You are offline. Reconnect to join a workspace.")
      return
    }

    try {
      setLoading(true)
      setError("")

      console.log("[Teams-Screen] Joining team using client-side approach")

      // Use client-side database operations like trends
      await joinTeamInSupabase(teamCode)
      setShowJoinTeamModal(false)
      setTeamCode("")
      // Refresh teams list
      await fetchTeams()
    } catch (error: any) {
      console.error("Error joining team:", error)
      setError(error.message || "Failed to join team")
    } finally {
      setLoading(false)
    }
  }

  const handleTeamClick = (team: any) => {
    setSelectedTeam(team)
  }

  const handleBackFromTeamDetails = () => {
    setSelectedTeam(null)
    fetchTeams()
  }

  if (selectedTeam) {
    return (
      <div className="pb-28 lg:pb-10">
        <TeamDetails team={selectedTeam} onBack={handleBackFromTeamDetails} />
      </div>
    )
  }

  return (
    <>
      <div className="bg-white min-h-screen pb-[calc(7.5rem+env(safe-area-inset-bottom))] lg:pb-10">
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
          {hasTeams && (
            <div className="text-left mb-6">
              <h1 className="text-2xl lg:text-3xl xl:text-4xl font-bold text-red-600 mb-2">Workspace Collaboration</h1>
              <p className="text-gray-500 lg:text-lg xl:text-xl">Innovate faster, collaborate smarter.</p>
            </div>
          )}

          {loading && !hasTeams && (
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-6 py-4">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-44 rounded-2xl bg-gray-100 animate-pulse" />
              ))}
            </div>
          )}

          {!hasTeams && !loading ? (
            <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-6">
              <div className="flex flex-col items-center space-y-4">
                <div className="flex h-40 w-40 flex-col items-center justify-center gap-2">
                  <img
                    src="/assets/yve_splash_smile_1.svg"
                    alt="Yve workspace mascot"
                    className="h-32 w-auto object-contain"
                  />
                </div>
                <div className="text-center">
                  <h2 className="text-lg font-semibold text-gray-900 mb-1">No workspace yet? Let's get you</h2>
                  <h2 className="text-lg font-semibold text-gray-900">started!</h2>
                </div>
              </div>

              <div className="w-full max-w-xs space-y-3">
                <Button
                  onClick={handleCreateTeam}
                  className="w-full h-12 bg-red-600 hover:bg-red-700 text-white font-medium rounded-lg"
                >
                  Create a Workspace
                </Button>
                <Button
                  onClick={handleJoinTeam}
                  variant="outline"
                  className="w-full h-12 border-2 border-dashed border-red-300 text-red-600 hover:bg-red-50 font-medium rounded-lg bg-transparent hover:border-red-400"
                >
                  Join a Workspace by Code
                </Button>
              </div>
            </div>
          ) : hasTeams ? (
            <>
              <div className="flex items-center gap-3 mb-6">
                <div className="relative flex-1">
                  <Search size={20} className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" />
                  <Input
                    placeholder="Search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="pl-10 h-12 bg-gray-100 border-0 rounded-full"
                  />
                </div>
                <div className="relative">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowDotsMenu(!showDotsMenu)}
                    className="h-12 w-12 rounded-full hover:bg-gray-100"
                    aria-label={showDotsMenu ? "Close workspace actions" : "Open workspace actions"}
                    aria-expanded={showDotsMenu}
                  >
                    <Plus size={20} className="text-gray-600" />
                  </Button>

                  {showDotsMenu && (
                    <div className="absolute right-0 top-14 w-60 bg-white rounded-lg shadow-lg border border-gray-200 py-2 z-10">
                      <button
                        onClick={handleCreateTeam}
                        className="w-full px-4 py-2 text-left hover:bg-gray-50 text-gray-700 whitespace-nowrap"
                      >
                        Create a Workspace
                      </button>
                      <button
                        onClick={handleJoinTeam}
                        className="w-full px-4 py-2 text-left hover:bg-gray-50 text-gray-700 whitespace-nowrap"
                      >
                        Join a Workspace
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-4 lg:space-y-0 lg:grid lg:grid-cols-2 xl:grid-cols-3 lg:gap-6">
                {filteredTeams.map((team) => (
                  <Card
                    key={team.id}
                    className={`${team.color} text-white border-0 rounded-2xl overflow-hidden cursor-pointer hover:scale-[1.02] transition-transform`}
                    onClick={() => handleTeamClick(team)}
                  >
                    <CardContent className="p-6">
                      <div className="flex items-center justify-between mb-4">
                        <div className="flex-1">
                          <h3 className="text-xl lg:text-2xl xl:text-3xl font-bold mb-1">{team.name}</h3>
                          <h4 className="text-base lg:text-lg xl:text-xl font-medium mb-2 opacity-90">{team.description}</h4>
                          <div className="text-xs lg:text-sm xl:text-base opacity-75 font-medium">{team.tag}</div>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-white hover:bg-white/20 rounded-full h-10 w-10 p-0 ml-4"
                        >
                          <ArrowUpRight size={20} />
                        </Button>
                      </div>

                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          {team.memberAvatars && team.memberAvatars.length > 0 ? (
                            <>
                              {team.memberAvatars.slice(0, 3).map((avatar: string, index: number) => (
                                <div
                                  key={index}
                                  className="w-8 h-8 rounded-full bg-white text-slate-900 ring-2 ring-white/80 shadow-md flex items-center justify-center text-xs font-bold"
                                >
                                  {avatar}
                                </div>
                              ))}
                              {team.member_count > 3 && (
                                <div className="w-8 h-8 rounded-full bg-white text-slate-900 ring-2 ring-white/80 shadow-md flex items-center justify-center text-xs font-bold">
                                  +{team.member_count - 3}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="w-8 h-8 rounded-full bg-white text-slate-900 ring-2 ring-white/80 shadow-md flex items-center justify-center text-xs font-bold">
                              U
                            </div>
                          )}
                          <span className="text-sm lg:text-base xl:text-lg font-medium ml-2">
                            {team.member_count} {team.member_count === 1 ? "Member" : "Members"}
                          </span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </>
          ) : null}
        </div>
      </div>

  {/* Create Workspace Modal */}
      {showCreateTeamSheet && (
        <div className="fixed inset-0 bg-white z-50 flex flex-col">
          <div className="flex items-center justify-between p-4 border-b border-gray-200">
            <Button variant="ghost" size="sm" onClick={() => setShowCreateTeamSheet(false)} className="p-2">
              <ArrowLeft size={20} />
            </Button>
            <h2 className="text-lg font-semibold">Create Workspace</h2>
            <div className="w-10" />
          </div>

          <div className="flex-1 p-6 space-y-6">
            {error && (
              <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm">{error}</div>
            )}

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Team Name</label>
              <Input
                value={teamName}
                onChange={(e) => setTeamName(e.target.value)}
                placeholder="Enter team name"
                className="h-12"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Description</label>
              <textarea
                value={teamDescription}
                onChange={(e) => setTeamDescription(e.target.value)}
                placeholder="Describe your team's purpose"
                className="w-full h-32 p-3 border border-gray-300 rounded-lg resize-none"
              />
            </div>

            <Button
              onClick={handleSubmitCreateTeam}
              disabled={!teamName.trim() || loading}
              className="w-full h-12 bg-red-600 hover:bg-red-700 text-white"
            >
              {loading ? "Creating..." : "Create Workspace"}
            </Button>
          </div>
        </div>
      )}

  {/* Join Workspace Modal */}
      {showJoinTeamModal && (
        <>
          <div className="fixed inset-0 bg-black/50 z-40" onClick={() => setShowJoinTeamModal(false)} />
          <div className="fixed inset-x-4 top-1/2 -translate-y-1/2 bg-white rounded-2xl p-6 z-50 max-w-sm mx-auto">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold">Join Workspace</h3>
              <Button variant="ghost" size="sm" onClick={() => setShowJoinTeamModal(false)} className="p-1">
                <X size={20} />
              </Button>
            </div>

            <div className="space-y-4">
              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-600 text-sm">{error}</div>
              )}

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Workspace Code</label>
                <Input
                  value={teamCode}
                  onChange={(e) => setTeamCode(e.target.value)}
                  placeholder="Enter team code"
                  className="h-12"
                />
              </div>

              <Button
                onClick={handleSubmitJoinTeam}
                disabled={!teamCode.trim() || loading}
                className="w-full h-12 bg-red-600 hover:bg-red-700 text-white"
              >
                {loading ? "Joining..." : "Join Workspace"}
              </Button>
            </div>
          </div>
        </>
      )}

      {showDotsMenu && <div className="fixed inset-0 z-5" onClick={() => setShowDotsMenu(false)} />}
    </>
  )
}
