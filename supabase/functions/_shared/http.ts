// @ts-nocheck  (runs on the Supabase Edge Functions runtime, which uses Deno)
import { createClient } from "npm:@supabase/supabase-js@2"
import { fakeAllowed, getProvider } from "./provider.ts"

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  })
}

export function preflight(req: Request): Response | null {
  return req.method === "OPTIONS" ? new Response("ok", { headers: cors }) : null
}

const noSession = { persistSession: false, autoRefreshToken: false }

/** The signed-in user, and a client that acts as that user. Null when not signed in. */
export async function requireUser(req: Request) {
  const header = req.headers.get("Authorization") ?? ""
  const token = header.replace(/^Bearer\s+/i, "")
  if (!token) return null
  const client = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: header } },
    auth: noSession,
  })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data?.user) return null
  return { client, user: data.user }
}

/** Acts with full rights. Only used for the provider-side ledger calls. */
export function serviceClient() {
  return createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: noSession,
  })
}

/** Picks the provider from the PAYMENT_PROVIDER secret (fake by default). */
export function selectProvider() {
  const provider = getProvider(Deno.env.get("PAYMENT_PROVIDER"))
  if (provider.name === "fake" && !fakeAllowed(Deno.env.get("SUPABASE_URL") ?? "")) {
    throw new Error("fake_provider_not_allowed_here")
  }
  return provider
}

/** Turns a database error into a safe code. Raw database text never leaves the function. */
export function dbFailure(error: { code?: string; message?: string } | null) {
  const code = error?.code
  const msg = (error?.message ?? "").toLowerCase()
  if (code === "42501" || msg.includes("not allowed") || msg.includes("authentication required")) {
    return { status: 403, error: "not_allowed" }
  }
  if (msg.includes("too many pending")) return { status: 429, error: "too_many_pending" }
  if (code === "23514") return { status: 400, error: "invalid_amount" }
  return { status: 500, error: "request_failed" }
}

export const isUuid = (v: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)