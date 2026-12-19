export function consentStatus(
  grant: { status: string; expiry: string },
  today: string,
): string;
export function permitted(
  grants: import("./model").Grant[],
  doctor: string,
  record: import("./model").HealthRecord,
  purpose: string,
  today: string,
): boolean;
