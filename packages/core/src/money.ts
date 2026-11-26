/**
 * Money in minor units (CONSTITUTION.md, Article 6). Storage and the wire carry
 * amounts as integers in minor units: paise for INR. The core still computes in
 * rupees until Decision 2 is made, and these two functions are the only place
 * the two representations meet.
 *
 * Every `CurrencyCode` the ledger accepts has two decimal places. Employee
 * equity amounts are in any currency and travel as decimal strings instead.
 */

export const MINOR_UNITS_PER_MAJOR = 100;

/** Rupees to paise, rounding half away from zero. `toMinorUnits(18640.5)` is `1864050`. */
export function toMinorUnits(amount: number): number {
  if (!Number.isFinite(amount)) throw new RangeError(`Not a finite amount: ${amount}`);
  // toPrecision(15) drops binary noise first, so 2.675 becomes 267.5 rather than 267.49999.
  const scaled = Number((Math.abs(amount) * MINOR_UNITS_PER_MAJOR).toPrecision(15));
  const minor = Math.sign(amount) * Math.round(scaled);
  if (!Number.isSafeInteger(minor)) throw new RangeError(`Amount out of range: ${amount}`);
  return minor + 0; // never -0
}

/** Paise to rupees. */
export function fromMinorUnits(minor: number): number {
  if (!Number.isSafeInteger(minor)) throw new RangeError(`Not a whole number of minor units: ${minor}`);
  return minor / MINOR_UNITS_PER_MAJOR;
}
