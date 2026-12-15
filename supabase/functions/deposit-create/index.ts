// @ts-nocheck  (runs on the Supabase Edge Functions runtime, which uses Deno)
import { normalizeTzPhone } from "../_shared/provider.ts"
import {
  dbFailure,
  isUuid,
  json,
  preflight,
  requireUser,
  selectProvider,
  serviceClient,
} from "../_shared/http.ts"

const METHODS = ["mpesa", "mixx", "airtel", "bank"]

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
  const amount = Number(body?.amount)
  const method = String(body?.method ?? "")
  if (!isUuid(brandId) || !Number.isSafeInteger(amount) || amount <= 0 || !METHODS.includes(method)) {
    return json({ error: "bad_request" }, 400)
  }

  let phone = null
  if (method !== "bank") {
    phone = normalizeTzPhone(String(body?.phone ?? ""))
    if (!phone) return json({ error: "invalid_phone" }, 400)
  }

  let provider
  try {
    provider = selectProvider()
  } catch (e) {
    console.error("deposit-create provider", String(e?.message))
    return json({ error: "provider_unavailable" }, 503)
  }

  // Acts as the signed-in user, so only a brand owner or manager gets through.
  const created = await session.client.rpc("request_deposit", {
    p_brand_id: brandId,
    p_amount: amount,
  })
  if (created.error) {
    console.error("deposit-create request_deposit", created.error.code)
    const f = dbFailure(created.error)
    return json({ error: f.error }, f.status)
  }
  const deposit = Array.isArray(created.data) ? created.data[0] : created.data

  try {
    await provider.createCollection({
      reference: deposit.reference,
      amount,
      method,
      phone,
      buyerName: String(session.user.user_metadata?.full_name ?? session.user.email ?? ""),
      buyerEmail: String(session.user.email ?? ""),
    })
  } catch (e) {
    console.error("deposit-create provider failed", String(e?.message))
    await serviceClient().rpc("fail_deposit", {
      p_reference: deposit.reference,
      p_reason: "could not start the payment",
    })
    return json({ error: "provider_failed" }, 502)
  }

  return json({
    reference: deposit.reference,
    deposit_id: deposit.deposit_id,
    status: deposit.status,
    amount: Number(deposit.amount),
  })
})