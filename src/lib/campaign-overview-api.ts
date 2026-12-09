import type { SupabaseClient } from "@supabase/supabase-js"
import type { Database } from "./database.types"

type Client = SupabaseClient<Database>

const FAIL = "campaign_overview_load_failed"

// The generated database types do not know this function yet. Until they are
// regenerated, this local type describes exactly what it returns.
type OverviewRow = {
  funded: boolean
  closed: boolean
  budget: number | string
  in_escrow: number | string
  spent: number | string
  fee: number | string
  net: number | string
  verified_views: number | string
  held_count: number | string
  flagged_count: number | string
  released_count: number | string
  reversed_count: number | string
  returned: number | string
}

export interface CampaignOverviewFigures {
  funded: boolean
  closed: boolean
  budget: number
  inEscrow: number
  spent: number
  fee: number
  net: number
  verifiedViews: number
  heldCount: number
  flaggedCount: number
  releasedCount: number
  reversedCount: number
  returned: number
}

/** Budget, escrow, earnings and fee for one campaign, read from the ledger. */
export async function fetchCampaignOverview(
  sb: Client,
  campaignId: string,
): Promise<CampaignOverviewFigures> {
  const { data, error } = await (
    sb as unknown as {
      rpc: (
        fn: string,
        args: Record<string, unknown>,
      ) => Promise<{ data: OverviewRow[] | null; error: unknown }>
    }
  ).rpc("campaign_overview", { p_campaign_id: campaignId })
  if (error) throw new Error(FAIL)
  const r = data?.[0]
  if (!r) throw new Error(FAIL)
  return {
    funded: Boolean(r.funded),
    closed: Boolean(r.closed),
    budget: Number(r.budget),
    inEscrow: Number(r.in_escrow),
    spent: Number(r.spent),
    fee: Number(r.fee),
    net: Number(r.net),
    verifiedViews: Number(r.verified_views),
    heldCount: Number(r.held_count),
    flaggedCount: Number(r.flagged_count),
    releasedCount: Number(r.released_count),
    reversedCount: Number(r.reversed_count),
    returned: Number(r.returned),
  }
}

export interface AccrualView {
  accrualId: string
  creatorId: string
  views: number
  gross: number
  fee: number
  net: number
  status: string
  releaseAt: string
  flagReason: string | null
}

/** One row per verified checkpoint: views, earnings, fee and release status. */
export async function fetchCampaignAccruals(
  sb: Client,
  campaignId: string,
): Promise<AccrualView[]> {
  const { data, error } = await sb.rpc("list_campaign_accruals", {
    p_campaign_id: campaignId,
  })
  if (error) throw new Error(FAIL)
  return (data ?? []).map((r) => ({
    accrualId: r.accrual_id,
    creatorId: r.creator_id,
    views: Number(r.views),
    gross: Number(r.gross),
    fee: Number(r.fee),
    net: Number(r.net),
    status: r.status,
    releaseAt: r.release_at,
    flagReason: r.flag_reason ?? null,
  }))
}