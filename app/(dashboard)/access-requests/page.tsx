"use client"

import { useEffect, useState } from "react"
import { supabase } from "@/lib/supabase"
import SubscriptionWriteControls from "@/components/SubscriptionWriteControls"

type AccessRequest = { id: string; full_name: string; email: string; daycare_name: string; status: string; phone?: string | null; staff_size?: string | number | null; message?: string | null }

export default function AccessRequestsPage() {
  const [requests, setRequests] = useState<AccessRequest[]>([])
  const [loading, setLoading] = useState(true)
  const [processingId, setProcessingId] = useState<string | null>(null)

  // 🔄 Fetch submitted owner access requests
  const fetchRequests = async () => {
    const { data, error } = await supabase
      .from("owner_requests")
      .select("*")
      .eq("status", "pending")
      .order("created_at", { ascending: false })

    if (error) {
      console.error("Fetch requests error:", error)
    }

    setRequests(data || [])
    setLoading(false)
  }

  // Approve Request → full onboarding pipeline
  const handleApprove = async (request: AccessRequest) => {
    setProcessingId(request.id)

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession()

      if (!session?.access_token) {
        throw new Error("Session expired")
      }

      const response = await fetch("/api/approve-owner", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          requestId: request.id,
          fullName: request.full_name,
          email: request.email,
          daycareName: request.daycare_name,
        }),
      })

      const result = await response.json()

      if (!response.ok) {
        throw new Error(result.error || "Approval failed")
      }

      alert("Owner approved successfully ✨ Invite email sent.")

      fetchRequests()
    } catch (error: unknown) {
      console.error(error)
      const message = typeof error === "object" && error !== null && "message" in error && typeof error.message === "string" ? error.message : ""
      alert(message || "Something went wrong")
    }

    setProcessingId(null)
  }

  // Reject Request
  const handleReject = async (id: string) => {
  setProcessingId(id)

  const {
    data: { session },
  } = await supabase.auth.getSession()

  if (!session?.access_token) {
    alert("Session expired")
    setProcessingId(null)
    return
  }

  const { error } = await supabase
    .from("owner_requests")
    .update({
      status: "rejected",
    })
    .eq("id", id)

  if (error) {
    console.error("Reject request error:", error)
    alert("Unable to reject request")
    setProcessingId(null)
    return
  }

  alert("Request rejected")

  fetchRequests()
  setProcessingId(null)
}

  useEffect(() => {
    fetchRequests()
  }, [])

  if (loading) {
    return (
      <div className="rj-card p-5">
        <p className="text-lg text-gray-500">
          Loading access requests...
        </p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">

      <header className="rj-workspace-banner">
        <h1 className="rj-heading-1">Access Requests</h1>
      </header>

      {/* Empty State */}
      {requests.length === 0 && (
        <div className="rj-card p-5 text-center sm:p-8">
          <h2 className="rj-heading-2 mb-2">
            No pending requests
          </h2>

        </div>
      )}

      {/* Requests List */}
      {requests.length > 0 && (
        <div className="space-y-5">
          {requests.map((request) => (
            <div
              key={request.id}
              className="rj-card min-w-0 p-4 sm:p-6"
            >
              <div className="flex flex-col lg:flex-row lg:justify-between gap-6">

                {/* Left Side */}
                <div className="min-w-0 space-y-2 wrap-anywhere">
                  <h2 className="text-xl font-bold text-gray-800">
                    {request.daycare_name}
                  </h2>

                  <p className="text-gray-600">
                    👤 {request.full_name}
                  </p>

                  <p className="text-gray-600">
                    📧 {request.email}
                  </p>

                  {request.phone && (
                    <p className="text-gray-600">
                      📞 {request.phone}
                    </p>
                  )}

                  {request.staff_size && (
                    <p className="text-gray-600">
                      👥 Team Size: {request.staff_size}
                    </p>
                  )}

                  {request.message && (
                    <div className="mt-3 p-4 rounded-2xl bg-gray-50">
                      <p className="text-sm text-gray-600 whitespace-pre-line">
                        {request.message}
                      </p>
                    </div>
                  )}

                  {/* Status Badge */}
                  <div className="mt-3">
                    <span
                      className={`px-4 py-2 rounded-full text-sm font-medium ${
                        request.status === "approved"
                          ? "bg-green-100 text-green-700"
                          : request.status === "rejected"
                          ? "bg-red-100 text-red-700"
                          : "bg-yellow-100 text-yellow-700"
                      }`}
                    >
                      {request.status}
                    </span>
                  </div>
                </div>

                {/* Right Side */}
                {request.status === "pending" && (
                  <SubscriptionWriteControls><div className="flex flex-col flex-wrap gap-3 sm:flex-row">

                    <button
                      onClick={() => handleApprove(request)}
                      disabled={processingId === request.id}
                      className="rj-button rj-button-primary"
                    >
                      {processingId === request.id
                        ? "Processing..."
                        : "Approve"}
                    </button>

                    <button
                      onClick={() =>
                        handleReject(request.id)
                      }
                      disabled={processingId === request.id}
                      className="rj-button bg-red-50 text-red-800"
                    >
                      Reject
                    </button>
                  </div></SubscriptionWriteControls>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

    </div>
  )
}
