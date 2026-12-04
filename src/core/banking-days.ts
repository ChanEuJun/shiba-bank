const DAY_MS = 86_400_000;
const FUNDS_AVAILABILITY_BANKING_DAYS = 2;

export function isBankingDay(at: Date): boolean {
  const weekday = at.getUTCDay();
  return weekday !== 0 && weekday !== 6;
}

export function addBankingDays(at: Date, days: number): Date {
  if (!Number.isInteger(days) || days < 0) {
    throw new RangeError("days must be a non-negative integer");
  }
  let cursor = at.getTime();
  let remaining = days;
  while (remaining > 0) {
    cursor += DAY_MS;
    if (isBankingDay(new Date(cursor))) {
      remaining -= 1;
    }
  }
  return new Date(cursor);
}

export function fundsAvailableAt(settledAt: Date): Date {
  return addBankingDays(settledAt, FUNDS_AVAILABILITY_BANKING_DAYS);
}
