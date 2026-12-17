export const ORGANIZER_REJECTION_BAN_MONTHS = 6;

export function addCalendarMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  const originalDay = result.getUTCDate();
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDayOfTargetMonth = new Date(
    Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0),
  ).getUTCDate();
  result.setUTCDate(Math.min(originalDay, lastDayOfTargetMonth));
  return result;
}

export function resolveOrganizerReapplyBlockedUntil(profile: {
  status: string;
  reapplyBlockedUntil: Date | null;
  reviewedAt: Date | null;
  updatedAt: Date;
}): Date | null {
  if (profile.status !== 'REJECTED') {
    return null;
  }
  if (profile.reapplyBlockedUntil) {
    return profile.reapplyBlockedUntil;
  }
  return addCalendarMonths(profile.reviewedAt ?? profile.updatedAt, ORGANIZER_REJECTION_BAN_MONTHS);
}

export function formatJakartaLongDate(date: Date): string {
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  }).format(date);
}
