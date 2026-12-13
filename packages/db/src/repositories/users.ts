/**
 * People and their account-level preferences (Article 11). Sign-in identities
 * come with the auth decision and will link to `users.id`.
 */
import { and, eq, isNull, sql } from "drizzle-orm";
import { DEFAULT_ACCOUNT_PREFERENCES, type AccountPreferences } from "@myfinancespace/core/preferences";
import type { CurrencyCode } from "@myfinancespace/core/types";
import type { Database } from "../client";
import { idConflict, notFound } from "../errors";
import { compact, nul, opt } from "../mapping";
import { userPreferences, users } from "../schema";
import { withoutKeys } from "./records";

export interface UserProfile {
  id: string;
  displayName: string;
  email?: string;
  city?: string;
  employer?: string;
  jobTitle?: string;
  baseCurrency: CurrencyCode;
  /** IANA time zone in which the user's "today" is computed. */
  timeZone: string;
}

export type NewUser = Omit<UserProfile, "baseCurrency" | "timeZone"> & Partial<Pick<UserProfile, "baseCurrency" | "timeZone">>;

type UserRow = typeof users.$inferSelect;
type PreferencesRow = typeof userPreferences.$inferSelect;

const profileFromRow = (r: UserRow): UserProfile =>
  compact({
    id: r.id,
    displayName: r.displayName,
    email: opt(r.email),
    city: opt(r.city),
    employer: opt(r.employer),
    jobTitle: opt(r.jobTitle),
    baseCurrency: r.baseCurrency as CurrencyCode,
    timeZone: r.timeZone,
  });

const preferencesFromRow = (r: PreferencesRow): AccountPreferences => ({
  numberSystem: r.numberSystem,
  compactFigures: r.compactFigures,
  fyStartMonth: r.fyStartMonth,
  weekStart: r.weekStart,
  billReminderDays: r.billReminderDays,
  budgetAlertAt: r.budgetAlertAt,
  defaultTxnPeriod: r.defaultTxnPeriod,
  showPaise: r.showPaise,
  transcriptionModel: r.transcriptionModel,
  importModel: r.importModel,
  importDecisionModel: r.importDecisionModel,
});

export function userRepository(db: Database) {
  const live = (id: string) => and(eq(users.id, id), isNull(users.deletedAt));

  return {
    /** Creates the user with default preferences, overridden by `preferences`. A retried create returns the same user. */
    async create(user: NewUser, preferences: Partial<AccountPreferences> = {}): Promise<UserProfile> {
      return db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(users)
          .values({
            id: user.id,
            displayName: user.displayName,
            email: nul(user.email?.toLowerCase()),
            city: nul(user.city),
            employer: nul(user.employer),
            jobTitle: nul(user.jobTitle),
            ...(user.baseCurrency ? { baseCurrency: user.baseCurrency } : {}),
            ...(user.timeZone ? { timeZone: user.timeZone } : {}),
          })
          .onConflictDoNothing({ target: users.id })
          .returning();
        if (!inserted) {
          const [existing] = await tx.select().from(users).where(live(user.id));
          if (!existing) throw idConflict("user", user.id);
          return profileFromRow(existing);
        }
        await tx.insert(userPreferences).values({ userId: inserted.id, ...DEFAULT_ACCOUNT_PREFERENCES, ...preferences });
        return profileFromRow(inserted);
      });
    },

    async get(id: string): Promise<UserProfile | undefined> {
      const [row] = await db.select().from(users).where(live(id));
      return row ? profileFromRow(row) : undefined;
    },

    async findByEmail(email: string): Promise<UserProfile | undefined> {
      const [row] = await db
        .select()
        .from(users)
        .where(and(eq(users.email, email.toLowerCase()), isNull(users.deletedAt)));
      return row ? profileFromRow(row) : undefined;
    },

    async update(id: string, patch: Partial<Omit<UserProfile, "id">>): Promise<UserProfile> {
      const values = Object.fromEntries(
        Object.entries({ ...patch, email: patch.email?.toLowerCase() }).filter(([, value]) => value !== undefined),
      );
      const [row] = await db
        .update(users)
        .set({ ...values, updatedAt: sql`now()` })
        .where(live(id))
        .returning();
      if (!row) throw notFound("user", id);
      return profileFromRow(row);
    },

    /**
     * Erases the user and everything they own, at once. Unlike records, people
     * are deleted for real: removing their data is the point.
     */
    async erase(id: string): Promise<void> {
      const deleted = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
      if (!deleted.length) throw notFound("user", id);
    },

    preferences: {
      async get(userId: string): Promise<AccountPreferences> {
        const [row] = await db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
        if (!row) throw notFound("user", userId);
        return preferencesFromRow(row);
      },

      async update(userId: string, patch: Partial<AccountPreferences>): Promise<AccountPreferences> {
        const [row] = await db
          .update(userPreferences)
          .set({ ...withoutKeys(patch as Record<string, unknown>, ["userId"]), updatedAt: sql`now()` })
          .where(eq(userPreferences.userId, userId))
          .returning();
        if (!row) throw notFound("user", userId);
        return preferencesFromRow(row);
      },
    },
  };
}
