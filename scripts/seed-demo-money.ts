import { createServiceClient } from "../supabase/tests-hosted/support/clients"
import { ensureCreatorRow, ensureUser } from "../supabase/tests-hosted/support/fixtures"

const service = createServiceClient()
const run = Date.now()

const rpc = (client: any, fn: string, args: Record<string, unknown> = {}) =>
  Promise.resolve(client.rpc(fn, args)) as Promise<{ data: any; error: any }>

function must(r: { error: any }, label: string) {
  if (r.error) throw new Error(`${label}: ${JSON.stringify(r.error)}`)
}

const first = (r: { data: any }) => (Array.isArray(r.data) ? r.data[0] : r.data)

async function setHours(hours: number) {
  const r = await service.from("platform_settings").update({ review_hours: hours }).eq("id", true)
  if (r.error) throw r.error
}

async function main() {
  const owner = await ensureUser(service, "demo-brand@biboh.test", "brand")
  const amina = await ensureUser(service, "demo-amina@biboh.test", "creator")
  const neema = await ensureUser(service, "demo-neema@biboh.test", "creator")
  const admin = await ensureUser(service, "hosted-admin@biboh.test", "admin")
  await ensureCreatorRow(amina.client)
  await ensureCreatorRow(neema.client)
  const promoted = await service.from("profiles").update({ role: "admin" }).eq("id", admin.id)
  if (promoted.error) throw promoted.error

  const member = await service
    .from("brand_members")
    .select("brand_id")
    .eq("user_id", owner.id)
    .limit(1)
  if (member.error || !member.data?.length) {
    throw new Error("The demo brand does not exist yet. Run scripts/seed-demo.ts first.")
  }
  const brandId = member.data[0].brand_id as string

  const statement = await rpc(owner.client, "brand_wallet_statement", {
    p_brand_id: brandId,
    p_limit: 1,
  })
  must(statement, "read statement")
  if ((statement.data ?? []).length > 0) {
    console.log("The demo wallet already has activity. Nothing was changed.")
    return
  }

  const original = await service.from("platform_settings").select("review_hours").eq("id", true).single()
  if (original.error) throw original.error
  const originalHours = Number(original.data.review_hours)

  try {
    // 1. A deposit of 1,200,000, confirmed as if by the payment provider.
    const requested = await rpc(owner.client, "request_deposit", {
      p_brand_id: brandId,
      p_amount: 1_200_000,
    })
    must(requested, "request deposit")
    const confirmed = await rpc(service, "confirm_deposit", {
      p_reference: first(requested).reference,
      p_provider_ref: `SEED-${run}`,
      p_amount: 1_200_000,
    })
    must(confirmed, "confirm deposit")

    const makeCampaign = async (title: string, budget: number, creators: number, hours: number) => {
      const created = await owner.client
        .from("campaigns")
        .insert({
          brand_id: brandId,
          title,
          status: "draft",
          platforms: ["tiktok"],
          rate_per_1k: 2500,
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
        must(await rpc(owner.client, "publish_campaign", { p_campaign_id: id }), `publish ${title}`)
      } finally {
        await setHours(originalHours)
      }
      return id
    }

    const postAndVerify = async (campaignId: string, creator: any, views: number, tag: string) => {
      const app = await creator.client
        .from("applications")
        .insert({
          campaign_id: campaignId,
          creator_id: creator.id,
          pitch: "Excited to work with this brand.",
        })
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
          video_url: `https://www.tiktok.com/@demo/video/${run}-${tag}`,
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
    }

    // 2. Campaign A: earnings are due at once, so they are released.
    const campaignA = await makeCampaign("Zuri Summer Push", 500_000, 2, 0)
    await postAndVerify(campaignA, amina, 25_000, "a")
    must(await rpc(service, "release_due_accruals"), "release due accruals")

    // 3. Campaign B: the normal 48-hour hold, so earnings stay held.
    const campaignB = await makeCampaign("Zuri Festive Offer", 400_000, 1, originalHours)
    await postAndVerify(campaignB, neema, 12_000, "b")
  } finally {
    await setHours(originalHours)
  }

  const overview = await rpc(owner.client, "brand_wallet_overview", { p_brand_id: brandId })
  must(overview, "overview")
  console.log("Demo money data created on biboh-test.")
  console.log("Wallet overview:", first(overview))
  console.log("Sign in with: demo-brand@biboh.test / HostedTest123!")
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})