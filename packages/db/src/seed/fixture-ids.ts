import type { EntityKind } from "@myfinancespace/core/types";
import { newId } from "../ids";

/**
 * Fixture ids ("hdfc-sb", "t0042") mapped to fresh UUIDv7s, the only ids the
 * database accepts (Article 6). Each namespace is separate, because fixtures
 * reuse strings across kinds: "cash" is both an account and a category.
 */
export class FixtureIds {
  private readonly ids = new Map<string, string>();
  /** The fixture id behind each UUID, for comparing what was stored with the fixtures. */
  readonly fixtureIdOf = new Map<string, string>();

  /** `fixtureId` is what the UUID maps back to, when the lookup key is scoped (a tranche "t1" of one plan). */
  get(namespace: string, key: string, fixtureId = key): string {
    const scoped = `${namespace}:${key}`;
    let id = this.ids.get(scoped);
    if (!id) {
      id = newId();
      this.ids.set(scoped, id);
      this.fixtureIdOf.set(id, fixtureId);
    }
    return id;
  }

  opt(namespace: string, fixtureId: string | undefined): string | undefined {
    return fixtureId === undefined ? undefined : this.get(namespace, fixtureId);
  }
}

/** The namespace of an `EntityRef` kind. Accounts and cards share one: both are ledger accounts. */
export function namespaceOf(kind: EntityKind): string {
  return kind === "account" || kind === "card" ? "ledger" : kind;
}

/** `value` with every UUID, in keys and values alike, swapped back for its fixture id. */
export function toFixtureIds<T>(value: T, fixtureIdOf: ReadonlyMap<string, string>): T {
  const swap = (v: unknown): unknown => {
    if (typeof v === "string") return fixtureIdOf.get(v) ?? v;
    if (Array.isArray(v)) return v.map(swap);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [fixtureIdOf.get(k) ?? k, swap(x)]));
    return v;
  };
  return swap(value) as T;
}
