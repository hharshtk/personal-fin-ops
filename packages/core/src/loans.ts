/**
 * Loan repayment rules. Pure: the schedule depends only on the loan's terms.
 */
import { addMonths } from "./format";
import type { Loan, ScheduleRow } from "./types";

/**
 * The installment table for a loan: a standard reducing-balance EMI, with the
 * last installment trimmed to clear the balance.
 */
export function buildSchedule(loan: Loan): ScheduleRow[] {
  const r = loan.rate / 12 / 100;
  let balance = loan.principal;
  const rows: ScheduleRow[] = [];
  for (let n = 1; n <= loan.tenureMonths; n++) {
    const interest = Math.round(balance * r);
    let emi = loan.emi;
    let principal = emi - interest;
    if (n === loan.tenureMonths || principal > balance) {
      principal = Math.round(balance);
      emi = principal + interest;
    }
    balance = Math.max(0, balance - principal);
    rows.push({
      n,
      date: addMonths(loan.firstEmi, n - 1, loan.emiDay),
      emi,
      principal,
      interest,
      balance: Math.round(balance),
    });
    if (balance <= 0) break;
  }
  return rows;
}

/**
 * The standard reducing-balance EMI for a loan, rounded to the rupee: what
 * lenders quote for `principal` at `rate` % a year over `months`. Interest-free
 * loans divide the principal evenly.
 */
export function standardEmi(principal: number, rate: number, months: number): number {
  if (!(principal > 0) || !(months > 0)) return 0;
  const r = rate / 12 / 100;
  if (r <= 0) return Math.round(principal / months);
  const f = (1 + r) ** months;
  return Math.round((principal * r * f) / (f - 1));
}
