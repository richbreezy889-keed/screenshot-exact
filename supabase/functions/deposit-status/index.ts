// @ts-nocheck  (runs on the Supabase Edge Functions runtime, which uses Deno)
import {
  dbFailure,
  isUuid,
  json,
  preflight,
  requireUser,
  selectProvider,
  serviceClient,
} from "../_shared/http.ts"

Deno.serve(async (req) => {
  const pre = preflight(req)
  if (pre) return pre
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405)

  const session = await requireUser(req)
  if (!session) return json({ error: "unauthorized" }, 401)

  let body
  try {
    body = await req.json()
  } catch {
    return json({ error: "bad_request" }, 400)
  }
  const brandId = String(body?.brand_id ?? "")
  const reference = String(body?.reference ?? "")
  if (!isUuid(brandId) || reference.length < 10 || reference.length > 40) {
    return json({ error: "bad_request" }, 400)
  }

  let provider
  try {
    provider = selectProvider()
  } catch (e) {
    console.error("deposit-status provider", String(e?.message))
    return json({ error: "provider_unavailable" }, 503)
  }

  // Read as the signed-in user, so only members of the brand can ask.
  const listed = await session.client.rpc("list_brand_deposits", {
    p_brand_id: brandId,
    p_limit: 50,
  })
  if (listed.error) {
    console.error("deposit-status list", listed.error.code)
    const f = dbFailure(listed.error)
    return json({ error: f.error }, f.status)
  }
  const row = (listed.data ?? []).find((d) => d.reference === reference)
  if (!row) return json({ error: "not_found" }, 404)
  if (row.status !== "pending") return json({ status: row.status })

  const amount = Number(row.amount)
  const result = await provider.getCollectionStatus({
    reference,
    amount,
    createdAt: row.created_at,
  })

  const service = serviceClient()
  if (result.state === "completed") {
    // Safe to repeat: the ledger credits a given deposit once.
    const confirmed = await service.rpc("confirm_deposit", {
      p_reference: reference,
      p_provider_ref: result.providerRef,
      p_amount: amount,
      p_provider: provider.name,
    })
    if (confirmed.error) {
      console.error("deposit-status confirm", confirmed.error.code)
      return json({ error: "confirm_failed" }, 500)
    }
    return json({ status: "confirmed" })
  }

  if (result.state === "failed") {
    const failed = await service.rpc("fail_deposit", {
      p_reference: reference,
      p_reason: result.reason ?? "payment failed",
    })
    if (failed.error) {
      console.error("deposit-status fail", failed.error.code)
      return json({ error: "fail_failed" }, 500)
    }
    return json({ status: "failed" })
  }

  return json({ status: "pending" })
})