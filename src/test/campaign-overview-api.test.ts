import { describe, expect, it, vi } from "vitest"
import { fetchCampaignAccruals, fetchCampaignOverview } from "@/lib/campaign-overview-api"
import { dict } from "@/lib/i18n"

function rpcClient(result: { data: unknown; error: unknown }) {
  return { rpc: vi.fn(async () => result) } as any
}

describe("fetchCampaignOverview", () => {
  it("maps the returned row to numbers and passes the campaign id", async () => {
    const sb = rpcClient({
      data: [
        {
          funded: true,
          closed: false,
          budget: "500000",
          in_escrow: 437500,
          spent: 62500,
          fee: 9375,
          net: 53125,
          verified_views: "25000",
          held_count: 0,
          flagged_count: 0,
          released_count: 1,
          reversed_count: 0,
          returned: 0,
        },
      ],
      error: null,
    })
    await expect(fetchCampaignOverview(sb, "c1")).resolves.toEqual({
      funded: true,
      closed: false,
      budget: 500000,
      inEscrow: 437500,
      spent: 62500,
      fee: 9375,
      net: 53125,
      verifiedViews: 25000,
      heldCount: 0,
      flaggedCount: 0,
      releasedCount: 1,
      reversedCount: 0,
      returned: 0,
    })
    expect(sb.rpc).toHaveBeenCalledWith("campaign_overview", { p_campaign_id: "c1" })
  })

  it("fails when no row comes back", async () => {
    const sb = rpcClient({ data: [], error: null })
    await expect(fetchCampaignOverview(sb, "c1")).rejects.toThrow("campaign_overview_load_failed")
  })

  it("throws a generic error, never raw database text", async () => {
    const sb = rpcClient({ data: null, error: { code: "42501", message: "secret detail" } })
    const err = await fetchCampaignOverview(sb, "c1").catch((e) => e)
    expect(err.message).toBe("campaign_overview_load_failed")
  })
})

describe("fetchCampaignAccruals", () => {
  it("maps rows to numbers and keeps a missing flag reason as null", async () => {
    const sb = rpcClient({
      data: [
        {
          accrual_id: "x1",
          creator_id: "u1",
          views: "25000",
          gross: 62500,
          fee: 9375,
          net: 53125,
          status: "released",
          release_at: "2026-12-01T10:00:00Z",
          flag_reason: null,
        },
      ],
      error: null,
    })
    await expect(fetchCampaignAccruals(sb, "c1")).resolves.toEqual([
      {
        accrualId: "x1",
        creatorId: "u1",
        views: 25000,
        gross: 62500,
        fee: 9375,
        net: 53125,
        status: "released",
        releaseAt: "2026-12-01T10:00:00Z",
        flagReason: null,
      },
    ])
    expect(sb.rpc).toHaveBeenCalledWith("list_campaign_accruals", { p_campaign_id: "c1" })
  })

  it("returns an empty list when the database returns null", async () => {
    await expect(
      fetchCampaignAccruals(rpcClient({ data: null, error: null }), "c1"),
    ).resolves.toEqual([])
  })

  it("throws a generic error on failure", async () => {
    const sb = rpcClient({ data: null, error: { message: "secret detail" } })
    const err = await fetchCampaignAccruals(sb, "c1").catch((e) => e)
    expect(err.message).toBe("campaign_overview_load_failed")
  })
})

describe("overview translations", () => {
  const keys = Object.keys(dict).filter((k) => k.startsWith("overviewLive."))

  it("has the expected number of keys", () => {
    expect(keys.length).toBe(11)
  })

  it.each(keys)("%s exists in English and Swahili", (key) => {
    const entry = (dict as any)[key]
    expect(entry.en.length).toBeGreaterThan(0)
    expect(entry.sw.length).toBeGreaterThan(0)
  })

  it.each(["held", "flagged", "released", "reversed", "void"])(
    "has a label for accrual status %s",
    (status) => {
      expect((dict as any)[`overviewLive.status.${status}`]).toBeDefined()
    },
  )
})