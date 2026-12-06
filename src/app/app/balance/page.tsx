import { requireRole } from "@/auth/session";
import { explainBreakdown, type FigureName } from "@/core/explain";
import { formatUsd } from "@/core/money";
import { scopedTo } from "@/db/scoped";
import { Card, HeroAmount, PageHeader } from "../../_components/ui";
import { ExplainList, FIGURE_WORDS, When } from "../_components/owner-words";

const PARTS: readonly { figure: FigureName; sign: "" | "−" }[] = [
  { figure: "recorded", sign: "" },
  { figure: "cardHolds", sign: "−" },
  { figure: "outboundHolds", sign: "−" },
  { figure: "notYetAvailable", sign: "−" },
];

export default async function BalancePage() {
  const session = await requireRole("owner");
  const home = await scopedTo(session).home();
  if (home === null) {
    return <p role="alert">We could not find your business.</p>;
  }
  const result = explainBreakdown(home.balance, home.facts);
  if (!result.ok) {
    throw new Error(`the explanation of ${result.figure} does not add up`);
  }
  const { explanations } = result;
  return (
    <>
      <PageHeader
        title="How your balance adds up"
        subtitle={
          <>
            Available = recorded balance, minus anything held or still on its
            way. Each total lists the entries behind it. As of{" "}
            <When at={home.facts.now} />.
          </>
        }
        back={{ href: "/app", label: "Home" }}
      />
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        <div className="flex flex-col gap-5">
          {PARTS.map(({ figure }) => (
            <Card key={figure} labelledBy={`${figure}-heading`}>
              <div id={figure} className="scroll-mt-8">
                <h2
                  id={`${figure}-heading`}
                  className="text-[16px] font-semibold"
                >
                  {FIGURE_WORDS[figure].name}
                </h2>
                <p className="mb-2 text-[13px] text-ink-muted">
                  {FIGURE_WORDS[figure].question}
                </p>
                <ExplainList explanation={explanations[figure]} />
              </div>
            </Card>
          ))}
        </div>
        <Card labelledBy="sum-heading" className="lg:sticky lg:top-[42px]">
          <h2
            id="sum-heading"
            className="text-[14px] font-medium text-ink-muted"
          >
            {FIGURE_WORDS.available.name}
          </h2>
          <p className="mb-5 mt-2">
            <HeroAmount cents={home.balance.available} size="large" />
          </p>
          <dl className="flex flex-col gap-2 text-[14px]">
            {PARTS.map(({ figure, sign }) => (
              <div key={figure} className="flex justify-between gap-4">
                <dt>
                  <a href={`#${figure}`} className="text-link">
                    {FIGURE_WORDS[figure].name}
                  </a>
                </dt>
                <dd className="font-medium">
                  {sign}
                  {formatUsd(explanations[figure].total)}
                </dd>
              </div>
            ))}
            <div className="flex justify-between border-t border-border-strong pt-2 font-semibold">
              <dt>{FIGURE_WORDS.available.name}</dt>
              <dd>{formatUsd(home.balance.available)}</dd>
            </div>
          </dl>
        </Card>
      </div>
    </>
  );
}
