-- Read-only overview figures for the wallet and campaign screens.
-- Every number is read from the ledger tables, so the browser never computes money.
-- "spent" and "fee" count accruals that are held, flagged or released;
-- reversed and void accruals never became payouts and are excluded.

create or replace function public.brand_wallet_overview(p_brand_id uuid)
returns table (
  available bigint,
  in_escrow bigint,
  total_funded bigint,
  spent bigint,
  fee bigint,
  returned bigint
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null
    or not (public.is_brand_member(p_brand_id) is true or public.is_admin() is true)
  then
    raise exception 'not allowed to view this brand''s wallet'
      using errcode = 'insufficient_privilege';
  end if;

  return query
  select
    coalesce((
      select w.balance
      from ledger.accounts w
      where w.brand_id = p_brand_id and w.kind = 'brand_wallet'
    ), 0)::bigint,
    coalesce((
      select sum(e.balance)
      from ledger.accounts e
      join public.campaigns c on c.id = e.campaign_id
      where e.kind = 'campaign_escrow' and c.brand_id = p_brand_id
    ), 0)::bigint,
    coalesce((
      select sum(f.budget)
      from ledger.campaign_funding f
      where f.brand_id = p_brand_id
    ), 0)::bigint,
    coalesce((
      select sum(x.gross)
      from ledger.checkpoint_accruals x
      join public.campaigns c on c.id = x.campaign_id
      where c.brand_id = p_brand_id
        and x.status in ('held', 'flagged', 'released')
    ), 0)::bigint,
    coalesce((
      select sum(x.fee)
      from ledger.checkpoint_accruals x
      join public.campaigns c on c.id = x.campaign_id
      where c.brand_id = p_brand_id
        and x.status in ('held', 'flagged', 'released')
    ), 0)::bigint,
    coalesce((
      select sum(cl.returned)
      from ledger.campaign_closures cl
      join public.campaigns c on c.id = cl.campaign_id
      where c.brand_id = p_brand_id
    ), 0)::bigint;
end;
$function$;

create or replace function public.campaign_overview(p_campaign_id uuid)
returns table (
  funded boolean,
  closed boolean,
  budget bigint,
  in_escrow bigint,
  spent bigint,
  fee bigint,
  net bigint,
  verified_views bigint,
  held_count integer,
  flagged_count integer,
  released_count integer,
  reversed_count integer,
  returned bigint
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
#variable_conflict use_column
begin
  if auth.uid() is null
    or not (public.can_manage_campaign(p_campaign_id) is true or public.is_admin() is true)
  then
    raise exception 'not allowed to view this campaign''s figures'
      using errcode = 'insufficient_privilege';
  end if;

  return query
  select
    exists (select 1 from ledger.campaign_funding f where f.campaign_id = p_campaign_id),
    exists (select 1 from ledger.campaign_closures cl where cl.campaign_id = p_campaign_id),
    coalesce((select c.budget from public.campaigns c where c.id = p_campaign_id), 0)::bigint,
    coalesce((
      select e.balance
      from ledger.accounts e
      where e.kind = 'campaign_escrow' and e.campaign_id = p_campaign_id
    ), 0)::bigint,
    coalesce((
      select sum(x.gross) from ledger.checkpoint_accruals x
      where x.campaign_id = p_campaign_id and x.status in ('held', 'flagged', 'released')
    ), 0)::bigint,
    coalesce((
      select sum(x.fee) from ledger.checkpoint_accruals x
      where x.campaign_id = p_campaign_id and x.status in ('held', 'flagged', 'released')
    ), 0)::bigint,
    coalesce((
      select sum(x.net) from ledger.checkpoint_accruals x
      where x.campaign_id = p_campaign_id and x.status in ('held', 'flagged', 'released')
    ), 0)::bigint,
    coalesce((
      select sum(x.views) from ledger.checkpoint_accruals x
      where x.campaign_id = p_campaign_id and x.status in ('held', 'flagged', 'released')
    ), 0)::bigint,
    (select count(*) from ledger.checkpoint_accruals x
      where x.campaign_id = p_campaign_id and x.status = 'held')::integer,
    (select count(*) from ledger.checkpoint_accruals x
      where x.campaign_id = p_campaign_id and x.status = 'flagged')::integer,
    (select count(*) from ledger.checkpoint_accruals x
      where x.campaign_id = p_campaign_id and x.status = 'released')::integer,
    (select count(*) from ledger.checkpoint_accruals x
      where x.campaign_id = p_campaign_id and x.status = 'reversed')::integer,
    coalesce((
      select cl.returned from ledger.campaign_closures cl where cl.campaign_id = p_campaign_id
    ), 0)::bigint;
end;
$function$;

revoke all on function public.brand_wallet_overview(uuid) from public, anon;
revoke all on function public.campaign_overview(uuid) from public, anon;

grant execute on function public.brand_wallet_overview(uuid) to authenticated, service_role;
grant execute on function public.campaign_overview(uuid) to authenticated, service_role;