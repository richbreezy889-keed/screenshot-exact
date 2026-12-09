import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AppProvider, dict } from "@/lib/i18n"

const m = vi.hoisted(() => ({
  fetchCampaignHeader: vi.fn(),
  fetchApplicants: vi.fn(),
  fetchSubmissions: vi.fn(),
  fetchCampaignOverview: vi.fn(),
  fetchCampaignAccruals: vi.fn(),
}))

vi.mock("@/lib/supabase", () => ({
  getSupabase: () => ({}),
  isSupabaseMode: () => true,
}))
vi.mock("@/lib/campaign-detail-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/campaign-detail-api")>()
  return {
    ...actual,
    fetchCampaignHeader: m.fetchCampaignHeader,
    fetchApplicants: m.fetchApplicants,
    fetchSubmissions: m.fetchSubmissions,
  }
})
vi.mock("@/lib/campaign-overview-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/campaign-overview-api")>()
  return {
    ...actual,
    fetchCampaignOverview: m.fetchCampaignOverview,
    fetchCampaignAccruals: m.fetchCampaignAccruals,
  }
})

import { LiveCampaignDetail } from "@/components/biboh/LiveCampaignDetail"

const en = (k: string) => (dict as any)[k].en as string
const sw = (k: string) => (dict as any)[k].sw as string

function setup(lang: "en" | "sw" = "en") {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <AppProvider initialLang={lang}>
        <LiveCampaignDetail id="c1" />
      </AppProvider>
    </QueryClientProvider>,
  )
}

const header = {
  id: "c1",
  title: "Zuri Launch",
  status: "draft",
  rate_per_1k: 2500,
  budget: 1000000,
  creator_cap: 500000,
  creators_needed: 2,
  deadline: "2026-12-31",
  platforms: ["tiktok"],
  niche: "beauty",
}

const applicants = [
  {
    applicationId: "a1",
    creatorId: "u1",
    status: "applied",
    pitch: "I love this brand",
    appliedAt: "2026-11-20T10:00:00Z",
    name: "Amina Juma",
    handle: "@amina",
    niche: "beauty",
    location: "Dar es Salaam",
    rating: 4.6,
    pastCampaigns: 3,
    followers: [{ platform: "tiktok", followers: 120000, avgViews: 30000 }],
  },
  {
    applicationId: "a2",
    creatorId: "u2",
    status: "mystery_status",
    pitch: null,
    appliedAt: "2026-11-21T10:00:00Z",
    name: "Neema",
    handle: "@neema",
    niche: null,
    location: null,
    rating: 0,
    pastCampaigns: 0,
    followers: [],
  },
]

const submissions = [
  {
    id: "s1",
    creatorId: "u1",
    creatorName: "Amina Juma",
    creatorHandle: "@amina",
    platform: "tiktok",
    videoUrl: "https://www.tiktok.com/@amina/video/1",
    postedAt: "2026-11-20T10:00:00Z",
    status: "awaiting",
    note: null,
  },
  {
    id: "s2",
    creatorId: "u2",
    creatorName: "Neema",
    creatorHandle: "@neema",
    platform: "tiktok",
    videoUrl: "javascript:alert(1)",
    postedAt: "2026-11-21T10:00:00Z",
    status: "approved",
    note: "Looks good",
  },
]

const overview = {
  funded: true,
  closed: false,
  budget: 1000000,
  inEscrow: 900000,
  spent: 100000,
  fee: 15000,
  net: 85000,
  verifiedViews: 40000,
  heldCount: 1,
  flaggedCount: 0,
  releasedCount: 1,
  reversedCount: 0,
  returned: 0,
}

const accruals = [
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
  {
    accrualId: "x2",
    creatorId: "u2",
    views: 12000,
    gross: 30000,
    fee: 4500,
    net: 25500,
    status: "mystery",
    releaseAt: "2026-12-02T10:00:00Z",
    flagReason: null,
  },
]

function ready() {
  m.fetchCampaignHeader.mockResolvedValue(header)
  m.fetchApplicants.mockResolvedValue(applicants)
  m.fetchSubmissions.mockResolvedValue(submissions)
  m.fetchCampaignOverview.mockResolvedValue(overview)
  m.fetchCampaignAccruals.mockResolvedValue(accruals)
}

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset())
})
afterEach(cleanup)

describe("LiveCampaignDetail", () => {
  it("shows the campaign and its applicants with profile details", async () => {
    ready()
    setup()

    expect(await screen.findByText("Zuri Launch")).toBeTruthy()
    expect(m.fetchCampaignHeader).toHaveBeenCalledWith(expect.anything(), "c1")
    expect(await screen.findByText("Amina Juma")).toBeTruthy()
    expect(screen.getByText("I love this brand")).toBeTruthy()
    expect(screen.getByText("Dar es Salaam")).toBeTruthy()
    expect(screen.getByText(en("detailLive.noPitch"))).toBeTruthy()
  })

  it("has no approve or decline buttons in this read-only version", async () => {
    ready()
    setup()

    await screen.findByText("Amina Juma")
    expect(screen.queryByRole("button", { name: en("approve") })).toBeNull()
    expect(screen.queryByRole("button", { name: en("decline") })).toBeNull()
    expect(screen.getAllByText(en("detailLive.actionsSoon")).length).toBeGreaterThan(0)
  })

  it("hides unknown status codes behind 'Other'", async () => {
    ready()
    setup()

    await screen.findByText("Neema")
    expect(screen.queryByText("mystery_status")).toBeNull()
    expect(screen.getByText(en("detailLive.statusOther"))).toBeTruthy()
  })

  it("lists submissions and only links to safe web addresses", async () => {
    ready()
    setup()
    await screen.findByText("Amina Juma")

    fireEvent.click(screen.getByRole("tab", { name: en("tabContent") }))

    expect(await screen.findByText("Looks good")).toBeTruthy()
    const links = screen.getAllByRole("link", { name: en("detailLive.openVideo") })
    expect(links).toHaveLength(1)
    expect(links[0]!.getAttribute("href")).toBe("https://www.tiktok.com/@amina/video/1")
    expect(links[0]!.getAttribute("rel")).toContain("noopener")
  })

  it("results tab shows the ledger figures and a row per accrual", async () => {
    ready()
    setup()
    await screen.findByText("Amina Juma")

    fireEvent.click(screen.getByRole("tab", { name: en("tabResults") }))

    expect((await screen.findAllByText(en("earningsBeforeFee"))).length).toBeGreaterThan(0)
    expect(screen.getByText("Amina Juma")).toBeTruthy()
    expect(screen.getByText(en("overviewLive.status.released"))).toBeTruthy()
    expect(screen.getByText(en("overviewLive.status.other"))).toBeTruthy()
    expect(screen.queryByText("mystery")).toBeNull()
    expect(m.fetchCampaignOverview).toHaveBeenCalledWith(expect.anything(), "c1")
    expect(m.fetchCampaignAccruals).toHaveBeenCalledWith(expect.anything(), "c1")
  })

  it("payments tab shows where the budget stands and the release status", async () => {
    ready()
    setup()
    await screen.findByText("Amina Juma")

    fireEvent.click(screen.getByRole("tab", { name: en("tabPayments") }))

    expect(await screen.findByText(en("overviewLive.moneyFlow"))).toBeTruthy()
    expect(screen.getByText(en("overviewLive.funded"))).toBeTruthy()
    expect(screen.getByText(en("overviewLive.holdNote"))).toBeTruthy()
    expect(screen.getByText(en("overviewLive.status.released"))).toBeTruthy()
  })

  it("says so on results and payments when the campaign is not funded", async () => {
    ready()
    m.fetchCampaignOverview.mockResolvedValue({ ...overview, funded: false })
    setup()
    await screen.findByText("Amina Juma")

    fireEvent.click(screen.getByRole("tab", { name: en("tabResults") }))
    expect(await screen.findByText(en("overviewLive.notFundedBody"))).toBeTruthy()

    fireEvent.click(screen.getByRole("tab", { name: en("tabPayments") }))
    expect(await screen.findByText(en("overviewLive.notFundedBody"))).toBeTruthy()
  })

  it("shows a friendly error with a retry that works when the figures fail", async () => {
    ready()
    m.fetchCampaignOverview.mockRejectedValue(new Error("campaign_overview_load_failed"))
    setup()
    await screen.findByText("Amina Juma")

    fireEvent.click(screen.getByRole("tab", { name: en("tabResults") }))
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toBe(en("walletLive.errUnknown"))
    expect(screen.queryByText("campaign_overview_load_failed")).toBeNull()

    m.fetchCampaignOverview.mockResolvedValue(overview)
    fireEvent.click(screen.getByRole("button", { name: en("walletLive.retry") }))
    expect((await screen.findAllByText(en("earningsBeforeFee"))).length).toBeGreaterThan(0)
  })

  it("shows not-found when the campaign is not visible and loads nothing else", async () => {
    m.fetchCampaignHeader.mockResolvedValue(null)
    setup()

    expect(await screen.findByText(en("notFound"))).toBeTruthy()
    expect(m.fetchApplicants).not.toHaveBeenCalled()
    expect(m.fetchSubmissions).not.toHaveBeenCalled()
    expect(m.fetchCampaignOverview).not.toHaveBeenCalled()
    expect(m.fetchCampaignAccruals).not.toHaveBeenCalled()
  })

  it("renders in Swahili", async () => {
    ready()
    setup("sw")

    expect(await screen.findByText("Zuri Launch")).toBeTruthy()
    expect(screen.getAllByText(sw("detailLive.actionsSoon")).length).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole("tab", { name: sw("tabPayments") }))
    expect(await screen.findByText(sw("overviewLive.moneyFlow"))).toBeTruthy()
  })
})