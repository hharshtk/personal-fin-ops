/**
 * Employee equity: ESOP grants and ESPP periods, saved whole with their
 * tranches, purchase dates and activity (the `equityPlans.save` command), and
 * the share prices and exchange rates the user enters.
 */
import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import type { EquityActivity, EquityMarketInput, EquityPlan } from "@myfinancespace/core/types";
import type { Database } from "../client";
import { StorageError, idConflict, notFound } from "../errors";
import { newId } from "../ids";
import { compact, decimal, nul, num, opt } from "../mapping";
import { equityActivities, equityMarketInputs, equityPlans, equityPurchaseDates, equityVestingTranches } from "../schema";
import { byPosition, withoutKeys } from "./records";

type PlanRow = typeof equityPlans.$inferSelect;
type TrancheRow = typeof equityVestingTranches.$inferSelect;
type PurchaseDateRow = typeof equityPurchaseDates.$inferSelect;
type ActivityRow = typeof equityActivities.$inferSelect;
type ChildTable = typeof equityVestingTranches | typeof equityPurchaseDates | typeof equityActivities;

/** `excluded.<column>` for each key, so a multi-row upsert takes each row's own values. */
function fromExcluded(table: ChildTable, keys: string[]) {
  const columns = getTableColumns(table) as Record<string, PgColumn>;
  return Object.fromEntries(keys.map((key) => [key, sql.raw(`excluded."${columns[key].name}"`)]));
}

function activityRow(a: EquityActivity, userId: string, planId: string, position: number) {
  return {
    id: a.id,
    userId,
    planId,
    kind: a.kind,
    occurredOn: a.date,
    trancheId: a.kind === "exercise" ? a.trancheId : null,
    purchaseDateId: a.kind === "purchase" ? a.purchaseDateId : null,
    options: a.kind === "exercise" ? decimal(a.options) : null,
    shares: a.kind === "purchase" || a.kind === "sale" ? decimal(a.shares) : null,
    price: a.kind === "contribution" ? null : decimal(a.price),
    amount: a.kind === "contribution" ? decimal(a.amount) : null,
    position,
  };
}

function activityFromRow(r: ActivityRow): EquityActivity {
  const base = { id: r.id, date: r.occurredOn };
  switch (r.kind) {
    case "exercise":
      return { ...base, kind: "exercise", trancheId: r.trancheId!, options: num(r.options!), price: num(r.price!) };
    case "contribution":
      return { ...base, kind: "contribution", amount: num(r.amount!) };
    case "purchase":
      return { ...base, kind: "purchase", purchaseDateId: r.purchaseDateId!, shares: num(r.shares!), price: num(r.price!) };
    case "sale":
      return { ...base, kind: "sale", shares: num(r.shares!), price: num(r.price!) };
    default:
      throw new StorageError("invalid_record", `Unknown equity activity kind ${r.kind as string}`);
  }
}

function planFromRows(p: PlanRow, tranches: TrancheRow[], purchaseDates: PurchaseDateRow[], activity: ActivityRow[]): EquityPlan {
  const base = compact({
    id: p.id,
    employer: p.employer,
    name: p.name,
    ticker: opt(p.ticker),
    exchange: opt(p.exchange),
    market: p.market,
    currency: p.currency,
  });
  if (p.kind === "esop") {
    return {
      ...base,
      kind: "esop",
      grantedOn: p.grantedOn!,
      strikePrice: num(p.strikePrice!),
      tranches: tranches.map((t) => ({ id: t.id, vestsOn: t.vestsOn, expiresOn: t.expiresOn, options: num(t.options) })),
      activity: activity.map(activityFromRow) as Extract<EquityPlan, { kind: "esop" }>["activity"],
    };
  }
  return {
    ...base,
    kind: "espp",
    startsOn: p.startsOn!,
    endsOn: p.endsOn!,
    purchaseDates: purchaseDates.map((d) => ({ id: d.id, scheduledOn: d.scheduledOn })),
    activity: activity.map(activityFromRow) as Extract<EquityPlan, { kind: "espp" }>["activity"],
  };
}

export function equityRepository(db: Database) {
  async function loadPlans(userId: string, ids?: string[]): Promise<EquityPlan[]> {
    const plans = await db
      .select()
      .from(equityPlans)
      .where(and(eq(equityPlans.userId, userId), isNull(equityPlans.deletedAt), ids ? inArray(equityPlans.id, ids) : undefined))
      .orderBy(...byPosition(equityPlans));
    if (!plans.length) return [];
    const planIds = plans.map((p) => p.id);
    const children = <T extends ChildTable>(table: T) =>
      db
        .select()
        .from(table as ChildTable)
        .where(and(eq(table.userId, userId), isNull(table.deletedAt), inArray(table.planId, planIds)))
        .orderBy(asc(table.position), asc(table.id));
    const [tranches, purchaseDates, activity] = (await Promise.all([
      children(equityVestingTranches),
      children(equityPurchaseDates),
      children(equityActivities),
    ])) as [TrancheRow[], PurchaseDateRow[], ActivityRow[]];
    const of = <R extends { planId: string }>(rows: R[], planId: string) => rows.filter((r) => r.planId === planId);
    return plans.map((p) => planFromRows(p, of(tranches, p.id), of(purchaseDates, p.id), of(activity, p.id)));
  }

  /** Upserts this plan's children of one kind and soft-deletes the ones no longer in the list. */
  async function upsertChildren(tx: Database, table: ChildTable, userId: string, planId: string, rows: Record<string, unknown>[]) {
    if (rows.length) {
      const keys = Object.keys(withoutKeys(rows[0], ["id", "userId", "planId"]));
      const saved = await tx
        .insert(table)
        .values(rows as never)
        .onConflictDoUpdate({
          target: table.id,
          set: { ...fromExcluded(table, keys), deletedAt: null, updatedAt: sql`now()` },
          setWhere: and(eq(table.userId, userId), eq(table.planId, planId)),
        })
        .returning({ id: table.id });
      if (saved.length !== rows.length) {
        const ok = new Set(saved.map((r) => r.id));
        throw idConflict("equity record", String(rows.find((r) => !ok.has(r.id as string))?.id));
      }
    }
  }

  async function removeStale(tx: Database, table: ChildTable, userId: string, planId: string, keepIds: string[]) {
    await tx
      .update(table)
      .set({ deletedAt: sql`now()` })
      .where(
        and(
          eq(table.userId, userId),
          eq(table.planId, planId),
          isNull(table.deletedAt),
          keepIds.length ? notInArray(table.id, keepIds) : undefined,
        ),
      );
  }

  const plans = {
    list: (userId: string) => loadPlans(userId),

    async get(userId: string, id: string): Promise<EquityPlan | undefined> {
      return (await loadPlans(userId, [id]))[0];
    },

    /** Creates or replaces a plan with everything in it, in one transaction. Saving a deleted plan restores it. */
    async save(userId: string, plan: EquityPlan, options: { position?: number } = {}): Promise<EquityPlan> {
      return db.transaction(async (tx) => {
        const values = {
          id: plan.id,
          userId,
          kind: plan.kind,
          employer: plan.employer,
          name: plan.name,
          ticker: nul(plan.ticker),
          exchange: nul(plan.exchange),
          market: plan.market,
          currency: plan.currency,
          grantedOn: plan.kind === "esop" ? plan.grantedOn : null,
          strikePrice: plan.kind === "esop" ? decimal(plan.strikePrice) : null,
          startsOn: plan.kind === "espp" ? plan.startsOn : null,
          endsOn: plan.kind === "espp" ? plan.endsOn : null,
          position:
            options.position ??
            sql`(select coalesce(max(${equityPlans.position}), -1) + 1 from ${equityPlans} where ${equityPlans.userId} = ${userId})`,
        };
        const saved = await tx
          .insert(equityPlans)
          .values(values)
          .onConflictDoUpdate({
            target: equityPlans.id,
            set: { ...withoutKeys(values, ["id", "userId", "position"]), deletedAt: null, updatedAt: sql`now()` },
            setWhere: eq(equityPlans.userId, userId),
          })
          .returning({ id: equityPlans.id });
        if (!saved.length) throw idConflict("equity plan", plan.id);

        const tranches = plan.kind === "esop" ? plan.tranches : [];
        const purchaseDates = plan.kind === "espp" ? plan.purchaseDates : [];
        // Tranches and purchase dates first: activity rows refer to them.
        await upsertChildren(
          tx,
          equityVestingTranches,
          userId,
          plan.id,
          tranches.map((t, position) => ({
            id: t.id,
            userId,
            planId: plan.id,
            vestsOn: t.vestsOn,
            expiresOn: t.expiresOn,
            options: decimal(t.options),
            position,
          })),
        );
        await upsertChildren(
          tx,
          equityPurchaseDates,
          userId,
          plan.id,
          purchaseDates.map((d, position) => ({ id: d.id, userId, planId: plan.id, scheduledOn: d.scheduledOn, position })),
        );
        await upsertChildren(
          tx,
          equityActivities,
          userId,
          plan.id,
          plan.activity.map((a, position) => activityRow(a, userId, plan.id, position)),
        );
        await removeStale(
          tx,
          equityActivities,
          userId,
          plan.id,
          plan.activity.map((a) => a.id),
        );
        await removeStale(
          tx,
          equityVestingTranches,
          userId,
          plan.id,
          tranches.map((t) => t.id),
        );
        await removeStale(
          tx,
          equityPurchaseDates,
          userId,
          plan.id,
          purchaseDates.map((d) => d.id),
        );
        return plan;
      });
    },

    async delete(userId: string, id: string): Promise<void> {
      const deleted = await db
        .update(equityPlans)
        .set({ deletedAt: sql`now()` })
        .where(and(eq(equityPlans.userId, userId), eq(equityPlans.id, id), isNull(equityPlans.deletedAt)))
        .returning({ id: equityPlans.id });
      if (!deleted.length) throw notFound("equity plan", id);
    },

    async restore(userId: string, id: string): Promise<EquityPlan> {
      await db
        .update(equityPlans)
        .set({ deletedAt: null })
        .where(and(eq(equityPlans.userId, userId), eq(equityPlans.id, id), isNotNull(equityPlans.deletedAt)));
      const plan = (await loadPlans(userId, [id]))[0];
      if (!plan) throw notFound("equity plan", id);
      return plan;
    },
  };

  const m = equityMarketInputs;
  const naturalKey = (userId: string, input: Pick<EquityMarketInput, "kind" | "key" | "date">) =>
    and(eq(m.userId, userId), eq(m.kind, input.kind), eq(m.key, input.key), eq(m.observedOn, input.date), isNull(m.deletedAt));

  const marketInputs = {
    async list(userId: string): Promise<EquityMarketInput[]> {
      const rows = await db
        .select()
        .from(m)
        .where(and(eq(m.userId, userId), isNull(m.deletedAt)))
        .orderBy(asc(m.kind), asc(m.key), asc(m.observedOn));
      return rows.map((r) => ({ kind: r.kind, key: r.key, date: r.observedOn, value: num(r.value) }));
    },

    /** Records a price or rate. A second value for the same security or currency and day replaces the first. */
    async save(userId: string, input: EquityMarketInput): Promise<EquityMarketInput> {
      await db
        .insert(m)
        .values({ id: newId(), userId, kind: input.kind, key: input.key, observedOn: input.date, value: decimal(input.value) })
        .onConflictDoUpdate({
          target: [m.userId, m.kind, m.key, m.observedOn],
          targetWhere: isNull(m.deletedAt),
          set: { value: decimal(input.value), updatedAt: sql`now()` },
        });
      return input;
    },

    async delete(userId: string, input: Pick<EquityMarketInput, "kind" | "key" | "date">): Promise<void> {
      const deleted = await db.update(m).set({ deletedAt: sql`now()` }).where(naturalKey(userId, input)).returning({ id: m.id });
      if (!deleted.length) throw notFound("market input", `${input.kind}:${input.key}@${input.date}`);
    },
  };

  return { plans, marketInputs };
}
