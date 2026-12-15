import { afterAll, describe, expect, it } from "vitest"
import { createAnonClient, createServiceClient } from "./support/clients"
import { signUpWith } from "../../src/lib/auth-api"
import {
  createBrandWith,
  fetchBrandDeposits,
  fetchWalletStatement,
  fetchWalletSummary,
} from "../../src/lib/wallet-api"

const service = createServiceClient()
const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9)
const PASSWORD = "HostedTest123!"
const userIds: string[] = []

async function newOwner(tag: string) {
  const client = createAnonClient()
  const result = await signUpWith(client as any, `ht-${tag}-${run}@biboh.test`, PASSWORD, `Top ${tag}`, "brand")
  expect(result).toEqual({ kind: "signed-in" })
  const { data } = await client.auth.getUser()
  userIds.push(data.user!.id)
  const brandId = await createBrandWith(client as any, `Hosted TopUp ${tag} ${run}`)
  return { client, brandId }
}

async function call(client: any, name: string, body: Record<string, unknown>) {
  const { data, error } = await client.functions.invoke(name, { body })
  if (!error) return { ok: true, status: 200, data }
  let detail: any = null
  try {
    detail = await error.context.json()
  } catch {
    // no JSON body
  }
  return { ok: false, status: error.context?.status as number, data: detail }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function pollUntil(client: any, brandId: string, reference: string, want: string) {
  for (let i = 0; i < 12; i += 1) {
    const r = await call(client, "deposit-status", { brand_id: brandId, reference })
    expect(r.ok, JSON.stringify(r.data)).toBe(true)
    if (r.data.status === want) return r
    await wait(2000)
  }
  throw new Error(`deposit never reached ${want}`)
}

afterAll(async () => {
  for (const id of userIds) {
    const { error } = await service.auth.admin.deleteUser(id)
    if (error) console.warn(`cleanup: user ${id}: ${error.message}`)
  }
})

describe("top-up through the fake provider on biboh-test", () => {
  it("starts pending, completes after the delay, and credits the wallet exactly once", async () => {
    const { client, brandId } = await newOwner("ok")
    const created = await call(client, "deposit-create", {
      brand_id: brandId,
      amount: 25_000,
      method: "mpesa",
      phone: "0712345678",
    })
    expect(created.ok, JSON.stringify(created.data)).toBe(true)
    expect(created.data.status).toBe("pending")
    expect(created.data.amount).toBe(25_000)
    const reference = created.data.reference as string

    const early = await call(client, "deposit-status", { brand_id: brandId, reference })
    expect(early.data.status).toBe("pending")
    expect(await fetchWalletSummary(client as any, brandId)).toBe(0)

    await pollUntil(client, brandId, reference, "confirmed")
    expect(await fetchWalletSummary(client as any, brandId)).toBe(25_000)

    const again = await call(client, "deposit-status", { brand_id: brandId, reference })
    expect(again.data.status).toBe("confirmed")
    expect(await fetchWalletSummary(client as any, brandId)).toBe(25_000)

    const deposits = await fetchBrandDeposits(client as any, brandId)
    expect(deposits).toHaveLength(1)
    expect(deposits[0]!.status).toBe("confirmed")
    const statement = await fetchWalletStatement(client as any, brandId)
    expect(statement).toHaveLength(1)
    expect(statement[0]!.kind).toBe("deposit")
    expect(Number(statement[0]!.amount)).toBe(25_000)
  }, 60_000)

  it("fails an amount ending in 13 and leaves the wallet untouched", async () => {
    const { client, brandId } = await newOwner("fail")
    const created = await call(client, "deposit-create", {
      brand_id: brandId,
      amount: 10_013,
      method: "airtel",
      phone: "+255682345678",
    })
    expect(created.ok, JSON.stringify(created.data)).toBe(true)
    const status = await call(client, "deposit-status", {
      brand_id: brandId,
      reference: created.data.reference,
    })
    expect(status.data.status).toBe("failed")
    expect(await fetchWalletSummary(client as any, brandId)).toBe(0)
    expect((await fetchBrandDeposits(client as any, brandId))[0]!.status).toBe("failed")
  })

  it("keeps an amount ending in 99 pending", async () => {
    const { client, brandId } = await newOwner("stall")
    const created = await call(client, "deposit-create", {
      brand_id: brandId,
      amount: 10_099,
      method: "bank",
    })
    expect(created.ok, JSON.stringify(created.data)).toBe(true)
    await wait(11_000)
    const status = await call(client, "deposit-status", {
      brand_id: brandId,
      reference: created.data.reference,
    })
    expect(status.data.status).toBe("pending")
    expect(await fetchWalletSummary(client as any, brandId)).toBe(0)
  }, 40_000)

  it("refuses an amount below the minimum", async () => {
    const { client, brandId } = await newOwner("min")
    const r = await call(client, "deposit-create", {
      brand_id: brandId,
      amount: 500,
      method: "mpesa",
      phone: "0712345678",
    })
    expect(r.ok).toBe(false)
    expect(r.status).toBe(400)
    expect(r.data.error).toBe("invalid_amount")
  })

  it("refuses a bad phone number and an unknown method", async () => {
    const { client, brandId } = await newOwner("bad")
    const phone = await call(client, "deposit-create", {
      brand_id: brandId,
      amount: 25_000,
      method: "mpesa",
      phone: "12345",
    })
    expect(phone.status).toBe(400)
    expect(phone.data.error).toBe("invalid_phone")
    const method = await call(client, "deposit-create", {
      brand_id: brandId,
      amount: 25_000,
      method: "cheque",
      phone: "0712345678",
    })
    expect(method.status).toBe(400)
  })

  it("refuses someone who is not a member of the brand", async () => {
    const victim = await newOwner("victim")
    const intruder = await newOwner("intruder")

    const create = await call(intruder.client, "deposit-create", {
      brand_id: victim.brandId,
      amount: 25_000,
      method: "mpesa",
      phone: "0712345678",
    })
    expect(create.status).toBe(403)
    expect(create.data.error).toBe("not_allowed")

    const real = await call(victim.client, "deposit-create", {
      brand_id: victim.brandId,
      amount: 25_000,
      method: "mpesa",
      phone: "0712345678",
    })
    expect(real.ok, JSON.stringify(real.data)).toBe(true)
    const peek = await call(intruder.client, "deposit-status", {
      brand_id: victim.brandId,
      reference: real.data.reference,
    })
    expect(peek.status).toBe(403)
  })

  it("refuses a caller who is not signed in", async () => {
    const anon = createAnonClient()
    const r = await call(anon, "deposit-create", {
      brand_id: "00000000-0000-4000-8000-000000000001",
      amount: 25_000,
      method: "mpesa",
      phone: "0712345678",
    })
    expect(r.ok).toBe(false)
    expect(r.status).toBe(401)
  })
})