export async function tryIssueLithicCard(
  _businessId: string,
): Promise<{ lastFour: string; providerToken: string } | null> {
  return null;
}

export async function issueLithicCard(
  businessId: string,
): Promise<{ lastFour: string; providerToken: string } | null> {
  return tryIssueLithicCard(businessId);
}
