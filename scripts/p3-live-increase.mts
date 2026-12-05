import { writeFileSync } from "node:fs";
import {
  createFundingPull,
  createIncreaseAccount,
  fetchAccountNumberForAccount,
  simulateAchTransfer,
  simulateInboundAchCredit,
} from "../src/providers/increase/client";

const lines: string[] = [];

function log(message: string): void {
  lines.push(message);
  console.log(message);
}

function finish(code: number): never {
  writeFileSync(".progress/P3-signup-increase.log", `${lines.join("\n")}\n`);
  process.exit(code);
}

try {
  log(`P3 live Increase evidence ${new Date().toISOString()}`);
  log(
    "Webhook target assumed: https://shiba-bank.vercel.app/api/webhooks/increase",
  );

  const deposit = await createIncreaseAccount("0", "P3 signup live evidence");
  log(`I1 create account ok accountId=${deposit.accountId}`);
  log(
    `I1 routing=${deposit.routingNumber} lastFour=${deposit.accountNumberLastFour} accountNumberId=${deposit.accountNumberId}`,
  );

  const fetched = await fetchAccountNumberForAccount(deposit.accountId);
  if (fetched === null) {
    throw new Error("fetch account number returned null");
  }
  log(
    `I1b fetch by account_id ok lastFour=${fetched.lastFour} matches=${fetched.lastFour === deposit.accountNumberLastFour}`,
  );

  const inbound = await simulateInboundAchCredit({
    accountNumberId: deposit.accountNumberId,
    amountCents: 50000,
  });
  log(`I2 inbound credit $500 simulated id=${inbound.id}`);

  const pull = await createFundingPull({
    accountId: deposit.accountId,
    amountCents: 10000,
    routingNumber: "101050001",
    accountNumber: "987654321",
  });
  log(`I3 funding pull created id=${pull.id} status=${pull.status}`);
  await simulateAchTransfer(pull.id, "submit");
  log("I3b submitted");
  try {
    await simulateAchTransfer(pull.id, "settle");
    log("I3c settle ok");
  } catch (error) {
    log(
      `I3c settle probe: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  log("LIVE_OK create+inbound+pull path completed without printing secrets");
  finish(0);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  log(`LIVE_FAIL ${message}`);
  if (/401|403|unauthorized|forbidden|invalid.?api.?key/i.test(message)) {
    log("ACTION: user should rotate INCREASE_API_KEY");
  }
  finish(1);
}
