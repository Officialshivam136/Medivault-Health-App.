export function consentStatus(grant, today) {
  if (["Approved", "Pending"].includes(grant.status) && grant.expiry < today)
    return "Expired";
  return grant.status;
}
export function permitted(grants, doctor, record, purpose, today) {
  return grants.some(
    (g) =>
      g.doctor === doctor &&
      g.purpose === purpose &&
      consentStatus(g, today) === "Approved" &&
      g.categories.includes(record.category) &&
      g.from <= record.date &&
      record.date <= g.until,
  );
}
