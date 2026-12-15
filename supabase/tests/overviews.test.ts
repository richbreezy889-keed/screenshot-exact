import { beforeAll, describe, expect, it } from "vitest";
import {
  applyToCampaign,
  approveApplication,
  createCampaign,
  submitVideo,
} from "./support/campaigns";
import { actAs, asPostgres, IDS, one, openDatabase, seedIdentity, type Db } from "./support/db";

type Num = string | number | bigint;

async function refused(fn: () => Promise<unknown>): Promise<string | null> {
  try {
    await fn();
    return null;
  } catch (error) {
    return String((error as Error).message ?? error);
  }
}

describe("overview figures", () => {
  let db: Db;
  let brandA: string;
  let brandB: string;
  let closedCampaign = "";
  let reversedCampaign = "";
  let draftCampaign = "";

  const verify = async (submissionId: string, views: number) => {
    await actAs(db, IDS.admin, "authenticated");
    await db.query(
      `update public.view_checkpoints
       set views = $2, status = 'verified', evidence_url = 'https://example.com/evidence.png'
       where submission_id = $1`,
      [submissionId, views],
    );
  };

  const brandOverview = async (userId: string, brandId: string) => {
    await actAs(db, userId, "authenticated");
    return one<Record<string, Num>>(db, "select * from public.brand_wallet_overview($1::uuid)", [
      brandId,
    ]);
  };

  const campaignOverview = async (userId: string | null, role: "authenticated" | "anon", id: string) => {
    await actAs(db, userId, role);
    return one<Record<string, Num | boolean>>(
      db,
      "select * from public.campaign_overview($1::uuid)",
      [id],
    );
  };

  beforeAll(async () => {
    db = await openDatabase();
    const ids = await seedIdentity(db);
    brandA = ids.brandA;
    brandB = ids.brandB;

    // Deposit 1,200,000.
    await actAs(db, IDS.brandAOwner, "authenticated");
    const deposit = await one<{ reference: string }>(
      db,
      "select * from public.request_deposit($1::uuid, $2::bigint)",
      [brandA, 1_200_000],
    );
    await actAs(db, null, "service_role");
    await one(db, "select public.confirm_deposit($1::text, $2::text, $3::bigint) as id", [
      deposit!.reference,
      "SEL-OVW-1",
      1_200_000,
    ]);

    // Campaign 1: 1,000,000 budget. 10,000 views gives gross 40,000, fee 6,000, net 34,000.
    // It is released and then cancelled, so 960,000 returns.
    const first = await createCampaign(db, brandA, {
      budget: 1_000_000,
      creators: 2,
      rate: 4000,
      maxVideos: 2,
      title: "Overview closed",
    });
    closedCampaign = first.id;
    await actAs(db, IDS.brandAOwner, "authenticated");
    await one(db, "select public.publish_campaign($1::uuid) as id", [closedCampaign]);
    const app1 = await applyToCampaign(db, closedCampaign, IDS.creator1);
    await approveApplication(db, app1.id);
    const video1 = await submitVideo(db, {
      applicationId: app1.id,
      campaignId: closedCampaign,
      creatorId: IDS.creator1,
      postedAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
    });
    await verify(video1.id, 10_000);
    await asPostgres(db);
    await db.query(
      "update ledger.checkpoint_accruals set release_at = now() - interval '1 minute' where campaign_id = $1",
      [closedCampaign],
    );
    await actAs(db, null, "service_role");
    await one(db, "select public.release_due_accruals() as n");
    await actAs(db, IDS.brandAOwner, "authenticated");
    await one(db, "select public.cancel_campaign($1::uuid, $2::text) as s", [
      closedCampaign,
      "overview test: closing early",
    ]);

    // Campaign 2: 500,000 budget. 5,000 views gives gross 20,000, which is then flagged and reversed.
    const second = await createCampaign(db, brandA, {
      budget: 500_000,
      creators: 1,
      rate: 4000,
      maxVideos: 1,
      title: "Overview reversed",
    });
    reversedCampaign = second.id;
    await actAs(db, IDS.brandAOwner, "authenticated");
    await one(db, "select public.publish_campaign($1::uuid) as id", [reversedCampaign]);
    const app2 = await applyToCampaign(db, reversedCampaign, IDS.creator1);
    await approveApplication(db, app2.id);
    const video2 = await submitVideo(db, {
      applicationId: app2.id,
      campaignId: reversedCampaign,
      creatorId: IDS.creator1,
      postedAt: new Date(Date.now() - 8 * 86_400_000).toISOString(),
    });
    await verify(video2.id, 5_000);
    await asPostgres(db);
    const accrual = await one<{ id: string }>(
      db,
      "select id from ledger.checkpoint_accruals where campaign_id = $1",
      [reversedCampaign],
    );
    await actAs(db, IDS.brandAOwner, "authenticated");
    await one(db, "select public.flag_accrual($1::uuid, $2::text) as s", [
      accrual!.id,
      "overview test: views look wrong",
    ]);
    await actAs(db, IDS.admin, "authenticated");
    await one(db, "select public.resolve_accrual_flag($1::uuid, $2::text, $3::text) as s", [
      accrual!.id,
      "reverse",
      "overview test: confirmed wrong",
    ]);

    // Campaign 3: a draft that was never funded.
    const third = await createCampaign(db, brandA, { title: "Overview draft" });
    draftCampaign = third.id;
  });

  it("reports a closed campaign from the ledger", async () => {
    const o = await campaignOverview(IDS.brandAOwner, "authenticated", closedCampaign);
    expect(o).toMatchObject({ funded: true, closed: true });
    expect(Number(o!["budget"])).toBe(1_000_000);
    expect(Number(o!["spent"])).toBe(40_000);
    expect(Number(o!["fee"])).toBe(6_000);
    expect(Number(o!["net"])).toBe(34_000);
    expect(Number(o!["verified_views"])).toBe(10_000);
    expect(Number(o!["returned"])).toBe(960_000);
    expect(Number(o!["in_escrow"])).toBe(0);
    expect(Number(o!["released_count"])).toBe(1);
    expect(Number(o!["held_count"])).toBe(0);
  });

  it("excludes a reversed accrual from spent and fee, and counts it", async () => {
    const o = await campaignOverview(IDS.brandAOwner, "authenticated", reversedCampaign);
    expect(o).toMatchObject({ funded: true, closed: false });
    expect(Number(o!["spent"])).toBe(0);
    expect(Number(o!["fee"])).toBe(0);
    expect(Number(o!["verified_views"])).toBe(0);
    expect(Number(o!["reversed_count"])).toBe(1);
    expect(Number(o!["in_escrow"])).toBe(500_000);
  });

  it("shows an unfunded draft as not funded, with zeros", async () => {
    const o = await campaignOverview(IDS.brandAOwner, "authenticated", draftCampaign);
    expect(o).toMatchObject({ funded: false, closed: false });
    expect(Number(o!["spent"])).toBe(0);
    expect(Number(o!["in_escrow"])).toBe(0);
    expect(Number(o!["returned"])).toBe(0);
  });

  it("adds up the brand wallet from the same figures", async () => {
    const o = await brandOverview(IDS.brandAOwner, brandA);
    expect(Number(o!["total_funded"])).toBe(1_500_000);
    expect(Number(o!["spent"])).toBe(40_000);
    expect(Number(o!["fee"])).toBe(6_000);
    expect(Number(o!["returned"])).toBe(960_000);
    expect(Number(o!["in_escrow"])).toBe(500_000);
    expect(Number(o!["available"])).toBe(660_000);
  });

  it("matches the live wallet balance", async () => {
    const o = await brandOverview(IDS.brandAOwner, brandA);
    await actAs(db, IDS.brandAOwner, "authenticated");
    const live = await one<{ b: Num }>(
      db,
      "select public.brand_wallet_summary($1::uuid) as b",
      [brandA],
    );
    expect(Number(o!["available"])).toBe(Number(live!.b));
  });

  it("refuses other brands and creators", async () => {
    const otherBrand = await refused(() => brandOverview(IDS.brandBOwner, brandA));
    expect(otherBrand).toMatch(/not allowed/i);
    const otherCampaign = await refused(() =>
      campaignOverview(IDS.brandBOwner, "authenticated", closedCampaign),
    );
    expect(otherCampaign).toMatch(/not allowed/i);
    const creatorBrand = await refused(() => brandOverview(IDS.creator1, brandA));
    expect(creatorBrand).toMatch(/not allowed/i);
    const creatorCampaign = await refused(() =>
      campaignOverview(IDS.creator1, "authenticated", closedCampaign),
    );
    expect(creatorCampaign).toMatch(/not allowed/i);
  });

  it("refuses signed-out callers", async () => {
    const brand = await refused(async () => {
      await actAs(db, null, "anon");
      await one(db, "select * from public.brand_wallet_overview($1::uuid)", [brandA]);
    });
    expect(brand).toMatch(/permission denied|not allowed/i);
    const campaign = await refused(() => campaignOverview(null, "anon", closedCampaign));
    expect(campaign).toMatch(/permission denied|not allowed/i);
  });

  it("gives another brand its own empty overview", async () => {
    const o = await brandOverview(IDS.brandBOwner, brandB);
    expect(Number(o!["total_funded"])).toBe(0);
    expect(Number(o!["spent"])).toBe(0);
    expect(Number(o!["available"])).toBe(0);
  });
});