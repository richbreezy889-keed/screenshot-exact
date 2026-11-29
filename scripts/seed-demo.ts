import { createServiceClient } from "../supabase/tests-hosted/support/clients"
import {
  createBrand,
  createLiveCampaign,
  ensureCreatorRow,
  ensureUser,
} from "../supabase/tests-hosted/support/fixtures"

const service = createServiceClient()

async function main() {
  const owner = await ensureUser(service, "demo-brand@biboh.test", "brand")

  const existing = await service
    .from("brand_members")
    .select("brand_id")
    .eq("user_id", owner.id)
    .limit(1)
  if (existing.error) throw existing.error
  if (existing.data?.length) {
    console.log("Demo data already exists. Nothing was changed.")
    return
  }

  const brandId = await createBrand(owner.client, "Zuri Beauty")
  const camp = await createLiveCampaign(owner.client, service, brandId, {
    title: "Zuri Glow Launch",
    creators_needed: 2,
    budget: 1000000,
    rate_per_1k: 2500,
  })

  const people = [
    { email: "demo-amina@biboh.test", name: "Amina Juma", niche: "beauty", rating: 4.6, past: 3, platform: "tiktok", followers: 120000, avg: 30000, pitch: "I love skincare and my audience trusts my reviews." },
    { email: "demo-neema@biboh.test", name: "Neema Joseph", niche: "fashion", rating: 4.2, past: 1, platform: "instagram", followers: 45000, avg: 9000, pitch: "I would make a short try-on video." },
  ]

  const applicationIds: string[] = []
  const users: any[] = []
  for (const p of people) {
    const u = await ensureUser(service, p.email, "creator")
    await ensureCreatorRow(u.client)
    const upd = await service
      .from("creators")
      .update({ display_name: p.name, niche: p.niche, location: "Dar es Salaam", rating: p.rating, past_campaigns: p.past })
      .eq("id", u.id)
    if (upd.error) console.warn(`profile update skipped for ${p.name}: ${upd.error.message}`)

    const soc = await service.from("social_accounts").insert({
      creator_id: u.id,
      platform: p.platform,
      handle: p.email.split("@")[0],
      followers: p.followers,
      avg_views: p.avg,
    })
    if (soc.error) console.warn(`social account skipped for ${p.name}: ${soc.error.message}`)

    const app = await u.client
      .from("applications")
      .insert({ campaign_id: camp.id, creator_id: u.id, pitch: p.pitch })
      .select("id")
      .single()
    if (app.error) throw app.error
    users.push(u)
    applicationIds.push(app.data.id)
  }

  const approve = await service
    .from("applications")
    .update({ status: "approved", reviewed_by: owner.id, reviewed_at: new Date().toISOString() })
    .eq("id", applicationIds[0])
  if (approve.error) throw approve.error

  const sub = await users[0].client.from("submissions").insert({
    application_id: applicationIds[0],
    campaign_id: camp.id,
    creator_id: users[0].id,
    platform: "tiktok",
    video_url: "https://www.tiktok.com/@demo-amina/video/1",
    posted_at: new Date().toISOString(),
  })
  if (sub.error) throw sub.error

  console.log("Demo data created on biboh-test.")
  console.log("Sign in with: demo-brand@biboh.test / HostedTest123!")
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})