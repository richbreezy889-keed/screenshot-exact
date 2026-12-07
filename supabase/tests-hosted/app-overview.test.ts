import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createAnonClient, createServiceClient } from "./support/clients"
import { createBrand, ensureCreatorRow, ensureUser } from "./support/fixtures"

const service = createServiceClient()
const run = `${Date.now()}${Math.floor(Math.random() * 1000)}`
const short = run.slice(-8)
const email = (n: string) => `ho-${n}-${short}@biboh.test`

const DEPOSIT = 1_200_000
const A = { budget: 1_000_000, views: 10_000, gross: 40_000, fee: 6_000, net: 34_000 }
const B = { budget: 500_000, views: 5_000, gross: 20_000, fee: 3_000, net: 17_000 }

let owner: any
let intruder: any
let creator: any
let admin: any
let brandA: string
let brandOther: string
let campaignA: string
let campaignB: string
let originalHours = 48

const rpc = (client: any, fn: string, args: Record<string, unknown> = {}) =>
  Promise.resolve(client.rpc(fn, args)) as Promise<{ data: any; error: any }>

function ok(r: { error: any }, label: string) {
  expect(r.error, `${label}: ${JSON.stringify(r.error)}`).toBeNull()
}

const row = (r: { data: any }) => (Array.isArray(r.data) ? r.data[0] : r.data)

async function setHours(hours: number) {
  const r = await service.from("platform_settings").update({ review_hours: hours }).eq("id", true)
  if (r.error) throw r.error
}

async function createAndPublish(budget: number, creators: number, title: string, hours: number) {
  const created = await owner.client
    .from("campaigns")
    .insert({
      title: `hosted-test-overview-${title}-${run}`,
      brand_id: brandA,
      status: "draft",
      platforms: ["tiktok"],
      rate_per_1k: 4000,
      budget,
      creators_needed: creators,
      videos_per_creator: 1,
      deadline: "2027-12-31",
    })
    .select("id")
    .single()
  if (created.error) throw created.error
  const id = created.data.id as string
  try {
    await setHours(hours)
    ok(await rpc(owner.client, "publish_campaign", { p_campaign_id: id }), `publish ${title}`)
  } finally {
    await setHours(originalHours)
  }
  return id
}

async function postAndVerify(campaignId: string, views: number, tag: string) {
  const app = await creator.client
    .from("applications")
    .insert({ campaign_id: campaignId, creator_id: creator.id })
    .select("id")
    .single()
  if (app.error) throw app.error
  const approved = await owner.client
    .from("applications")
    .update({ status: "approved" })
    .eq("id", app.data.id)
  if (approved.error) throw approved.error

  const vid = await service
    .from("submissions")
    .insert({
      application_id: app.data.id,
      campaign_id: campaignId,
      creator_id: creator.id,
      platform: "tiktok",
      video_url: `https://example.com/overview-${run}-${tag}`,
      posted_at: new Date(Date.now() - 8 * 86_400_000).toISOString(),
    })
    .select("id")
    .single()
  if (vid.error) throw vid.error

  const verified = await admin.client
    .from("view_checkpoints")
    .update({ views, status: "verified", evidence_url: "https://example.com/evidence.png" })
    .eq("submission_id", vid.data.id)
    .select("id")
  if (verified.error) throw verified.error
  expect(verified.data).toHaveLength(1)
}

beforeAll(async () => {
  owner = await ensureUser(service, email("owner"), "brand")
  intruder = await ensureUser(service, email("intruder"), "brand")
  creator = await ensureUser(service, email("cr"), "creator")
  admin = await ensureUser(service, "hosted-admin@biboh.test", "admin")
  await ensureCreatorRow(creator.client)
  const promoted = await service.from("profiles").update({ role: "admin" }).eq("id", admin.id)
  if (promoted.error) throw promoted.error

  const settings = await service.from("platform_settings").select("review_hours").eq("id", true).single()
  if (settings.error) throw settings.error
  originalHours = Number(settings.data.review_hours)

  brandA = await createBrand(owner.client, `Hosted Overview ${run}`)
  brandOther = await createBrand(intruder.client, `Hosted Overview Other ${run}`)

  const requested = await rpc(owner.client, "request_deposit", { p_brand_id: brandA, p_amount: DEPOSIT })
  ok(requested, "request deposit")
  ok(
    await rpc(service, "confirm_deposit", {
      p_reference: row(requested).reference,
      p_provider_ref: `SEL-OVERVIEW-${run}`,
      p_amount: DEPOSIT,
    }),
    "confirm deposit",
  )

  // Campaign A: earnings are due at once, released, then the brand cancels.
  campaignA = await createAndPublish(A.budget, 2, "a", 0)
  await postAndVerify(campaignA, A.views, "a")
  ok(await rpc(service, "release_due_accruals"), "release due accruals")
  ok(
    await rpc(owner.client, "cancel_campaign", {
      p_campaign_id: campaignA,
      p_reason: "overview test: closing campaign A",
    }),
    "cancel A",
  )

  // Campaign B: the hold is 48 hours, so its earnings stay held.
  campaignB = await createAndPublish(B.budget, 1, "b", 48)
  await postAndVerify(campaignB, B.views, "b")
})

afterAll(async () => {
  // Make sure the shared setting is back to what it was, even if a step failed.
  await setHours(originalHours)
})

describe("overview figures against biboh-test", () => {
  it("campaign A: released, cancelled, with the unspent budget returned", async () => {
    const r = await rpc(owner.client, "campaign_overview", { p_campaign_id: campaignA })
    ok(r, "campaign A overview")
    const o = row(r)
    expect(o.funded).toBe(true)
    expect(o.closed).toBe(true)
    expect(Number(o.budget)).toBe(A.budget)
    expect(Number(o.spent)).toBe(A.gross)
    expect(Number(o.fee)).toBe(A.fee)
    expect(Number(o.net)).toBe(A.net)
    expect(Number(o.verified_views)).toBe(A.views)
    expect(Number(o.returned)).toBe(A.budget - A.gross)
    expect(Number(o.in_escrow)).toBe(0)
    expect(Number(o.released_count)).toBe(1)
    expect(Number(o.held_count)).toBe(0)
  })

  it("campaign B: earnings are held and the rest stays in escrow", async () => {
    const r = await rpc(owner.client, "campaign_overview", { p_campaign_id: campaignB })
    ok(r, "campaign B overview")
    const o = row(r)
    expect(o.funded).toBe(true)
    expect(o.closed).toBe(false)
    expect(Number(o.spent)).toBe(B.gross)
    expect(Number(o.fee)).toBe(B.fee)
    expect(Number(o.net)).toBe(B.net)
    expect(Number(o.verified_views)).toBe(B.views)
    expect(Number(o.in_escrow)).toBe(B.budget - B.gross)
    expect(Number(o.held_count)).toBe(1)
    expect(Number(o.released_count)).toBe(0)
  })

  it("the brand overview adds up and every shilling is accounted for", async () => {
    const r = await rpc(owner.client, "brand_wallet_overview", { p_brand_id: brandA })
    ok(r, "brand overview")
    const o = row(r)
    expect(Number(o.total_funded)).toBe(A.budget + B.budget)
    expect(Number(o.spent)).toBe(A.gross + B.gross)
    expect(Number(o.fee)).toBe(A.fee + B.fee)
    expect(Number(o.returned)).toBe(A.budget - A.gross)
    expect(Number(o.in_escrow)).toBe(B.budget - B.gross)
    expect(Number(o.available)).toBe(DEPOSIT - A.budget - B.budget + (A.budget - A.gross))
    expect(Number(o.available) + Number(o.in_escrow) + Number(o.spent)).toBe(DEPOSIT)
  })

  it("the available figure matches the live wallet balance", async () => {
    const overview = row(await rpc(owner.client, "brand_wallet_overview", { p_brand_id: brandA }))
    const live = await rpc(owner.client, "brand_wallet_summary", { p_brand_id: brandA })
    ok(live, "wallet summary")
    expect(Number(overview.available)).toBe(Number(live.data))
  })

  it("an unfunded draft shows as not funded, with zeros", async () => {
    const draft = await owner.client
      .from("campaigns")
      .insert({
        title: `hosted-test-overview-draft-${run}`,
        brand_id: brandA,
        status: "draft",
        platforms: ["tiktok"],
        rate_per_1k: 4000,
        budget: 100_000,
        creators_needed: 1,
        videos_per_creator: 1,
        deadline: "2027-12-31",
      })
      .select("id")
      .single()
    if (draft.error) throw draft.error
    const r = await rpc(owner.client, "campaign_overview", { p_campaign_id: draft.data.id })
    ok(r, "draft overview")
    const o = row(r)
    expect(o.funded).toBe(false)
    expect(o.closed).toBe(false)
    expect(Number(o.spent)).toBe(0)
    expect(Number(o.in_escrow)).toBe(0)
  })

  it("another brand gets its own empty figures", async () => {
    const r = await rpc(intruder.client, "brand_wallet_overview", { p_brand_id: brandOther })
    ok(r, "other brand overview")
    const o = row(r)
    expect(Number(o.total_funded)).toBe(0)
    expect(Number(o.spent)).toBe(0)
    expect(Number(o.available)).toBe(0)
  })

  it("another brand is refused on both functions", async () => {
    const wallet = await rpc(intruder.client, "brand_wallet_overview", { p_brand_id: brandA })
    expect(wallet.error?.code).toBe("42501")
    const camp = await rpc(intruder.client, "campaign_overview", { p_campaign_id: campaignA })
    expect(camp.error?.code).toBe("42501")
  })

  it("a creator is refused on both functions", async () => {
    const wallet = await rpc(creator.client, "brand_wallet_overview", { p_brand_id: brandA })
    expect(wallet.error?.code).toBe("42501")
    const camp = await rpc(creator.client, "campaign_overview", { p_campaign_id: campaignA })
    expect(camp.error?.code).toBe("42501")
  })

  it("a signed-out visitor is refused on both functions", async () => {
    const anon = createAnonClient()
    const wallet = await rpc(anon, "brand_wallet_overview", { p_brand_id: brandA })
    expect(wallet.error).not.toBeNull()
    const camp = await rpc(anon, "campaign_overview", { p_campaign_id: campaignA })
    expect(camp.error).not.toBeNull()
  })
})