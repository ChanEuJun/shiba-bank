import type { Cents } from "@/core/money";

export type ProviderListRecord = {
  providerRef: string;
  amountCents: Cents;
  businessId: string | null;
  category: "standard" | "ach_transfer_intention";
  transferSettled: boolean;
};

export type OurAppliedRecord = {
  providerRef: string;
  ourRef: string;
  amountCents: Cents;
  businessId: string | null;
};

export type BreakKind = "missing_internally" | "amount_mismatch";

export type ClassifiedBreak = {
  kind: BreakKind;
  providerRef: string;
  ourRef: string | null;
  businessId: string | null;
  detail: {
    providerAmount: string;
    ourAmount?: string;
    reason?: "expected_timing";
  };
};

export function isExpectedTiming(record: ProviderListRecord): boolean {
  return (
    record.category === "ach_transfer_intention" && !record.transferSettled
  );
}

type ClassifyRule = {
  kind: BreakKind | "skip";
  when: (
    provider: ProviderListRecord,
    ours: OurAppliedRecord | undefined,
  ) => boolean;
};

const RULES: readonly ClassifyRule[] = [
  {
    kind: "skip",
    when: (provider, ours) => ours === undefined && isExpectedTiming(provider),
  },
  {
    kind: "missing_internally",
    when: (_provider, ours) => ours === undefined,
  },
  {
    kind: "amount_mismatch",
    when: (provider, ours) =>
      ours !== undefined && ours.amountCents !== provider.amountCents,
  },
];

function firstRule(
  provider: ProviderListRecord,
  ours: OurAppliedRecord | undefined,
): ClassifyRule {
  for (const rule of RULES) {
    if (rule.when(provider, ours)) {
      return rule;
    }
  }
  return { kind: "skip", when: () => true };
}

export function classify(
  providerRows: readonly ProviderListRecord[],
  ourRows: readonly OurAppliedRecord[],
): ClassifiedBreak[] {
  const byRef = new Map<string, OurAppliedRecord>();
  for (const row of ourRows) {
    byRef.set(row.providerRef, row);
  }
  const breaks: ClassifiedBreak[] = [];
  for (const provider of providerRows) {
    const ours = byRef.get(provider.providerRef);
    const rule = firstRule(provider, ours);
    if (rule.kind === "skip") {
      continue;
    }
    breaks.push({
      kind: rule.kind,
      providerRef: provider.providerRef,
      ourRef: ours?.ourRef ?? null,
      businessId: provider.businessId ?? ours?.businessId ?? null,
      detail: {
        providerAmount: provider.amountCents.toString(),
        ...(ours === undefined
          ? {}
          : { ourAmount: ours.amountCents.toString() }),
      },
    });
  }
  return breaks;
}
