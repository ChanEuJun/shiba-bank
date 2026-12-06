import { readFileSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { hashPassword } from "../src/auth/password";
import { activityOf } from "../src/core/activity";
import { formatUsd } from "../src/core/money";
import { pool } from "../src/db/client";
import { listOpenBreaks } from "../src/db/recon";
import { scopedTo } from "../src/db/scoped";

type Check = { id: string; ok: boolean; detail: string };
type Timing = {
  role: string;
  path: string;
  status: number;
  medianMs: number;
  bytes: number;
};
type Report = {
  label: string;
  base: string;
  at: string;
  checks: Check[];
  timings: Timing[];
};
type Reply = {
  status: number;
  location: string;
  text: string;
  setCookie: string;
  ms: number;
};
type Field = { name: string; value: string; kind: "input" | "select" };
type Form = {
  action: string;
  method: string;
  multipart: boolean;
  fields: Field[];
  options: Record<string, { value: string; text: string }[]>;
  buttons: string[];
};

const OWNER = "owner@shiba.test";
const OPS = "ops-alice";
const RUNS = 7;

function decode(text: string): string {
  return text
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&nbsp;", " ");
}

function visibleText(html: string): string {
  return decode(
    html
      .replace(/<script\b[\s\S]*?<\/script>/g, " ")
      .replace(/<style\b[\s\S]*?<\/style>/g, " ")
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<[^>]+>/g, ""),
  )
    .replaceAll("−", "-")
    .replace(/\s+/g, " ");
}

function attrs(source: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const match of source.matchAll(/([\w:$.-]+)(?:="([^"]*)")?/g)) {
    const name = match[1];
    if (name !== undefined) {
      out[name.toLowerCase()] = decode(match[2] ?? "");
    }
  }
  return out;
}

function parseForms(html: string): Form[] {
  const forms: Form[] = [];
  for (const match of html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/g)) {
    const head = attrs(match[1] ?? "");
    const body = match[2] ?? "";
    const fields: Field[] = [];
    const options: Form["options"] = {};
    for (const input of body.matchAll(/<input\b([^>]*?)\/?>/g)) {
      const a = attrs(input[1] ?? "");
      if (a.name !== undefined && a.type !== "submit") {
        fields.push({ name: a.name, value: a.value ?? "", kind: "input" });
      }
    }
    for (const select of body.matchAll(
      /<select\b([^>]*)>([\s\S]*?)<\/select>/g,
    )) {
      const a = attrs(select[1] ?? "");
      const list = [
        ...(select[2] ?? "").matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/g),
      ].map((option) => ({
        value: attrs(option[1] ?? "").value ?? "",
        text: visibleText(option[2] ?? "").trim(),
      }));
      if (a.name !== undefined) {
        options[a.name] = list;
        fields.push({
          name: a.name,
          value: list[0]?.value ?? "",
          kind: "select",
        });
      }
    }
    const buttons = [
      ...body.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/g),
    ].map((button) => visibleText(button[1] ?? "").trim());
    forms.push({
      action: head.action ?? "",
      method: (head.method ?? "get").toLowerCase(),
      multipart: (head.enctype ?? "").includes("multipart"),
      fields,
      options,
      buttons,
    });
  }
  return forms;
}

function formWithButton(forms: Form[], label: RegExp): Form | undefined {
  return forms.find((form) => form.buttons.some((text) => label.test(text)));
}

function cookieFrom(setCookie: string): string {
  const match = /shiba_session=([^;]*)/.exec(setCookie);
  return match?.[1] ? `shiba_session=${match[1]}` : "";
}

function median(values: number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function createClient(base: string) {
  async function call(
    path: string,
    init: {
      cookie?: string;
      method?: string;
      body?: FormData | URLSearchParams;
    } = {},
  ): Promise<Reply> {
    const headers: Record<string, string> = { origin: base };
    if (init.cookie) headers.cookie = init.cookie;
    const started = performance.now();
    const response = await fetch(new URL(path, base), {
      method: init.method ?? "GET",
      headers,
      body: init.body,
      redirect: "manual",
    });
    const text = await response.text();
    return {
      status: response.status,
      location: response.headers.get("location") ?? "",
      text,
      setCookie: response.headers.get("set-cookie") ?? "",
      ms: performance.now() - started,
    };
  }

  async function submit(
    pagePath: string,
    form: Form,
    values: Record<string, string>,
    cookie: string,
  ): Promise<Reply> {
    const entries = form.fields.map(
      (field) => [field.name, values[field.name] ?? field.value] as const,
    );
    const target = form.action === "" ? pagePath : form.action;
    if (form.multipart) {
      const body = new FormData();
      for (const [name, value] of entries) body.append(name, value);
      return call(target, { cookie, method: "POST", body });
    }
    return call(target, {
      cookie,
      method: "POST",
      body: new URLSearchParams(entries.map(([name, value]) => [name, value])),
    });
  }

  async function signIn(handle: string, password: string): Promise<Reply> {
    return call("/api/sign-in", {
      method: "POST",
      body: new URLSearchParams({ handle, password }),
    });
  }

  return { call, submit, signIn };
}

async function run(base: string, label: string, out: string): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1):/.test(url)) {
    throw new Error("ui-benchmark only runs against a local database");
  }
  const client = createClient(base);
  const checks: Check[] = [];
  const timings: Timing[] = [];
  function check(id: string, ok: boolean, detail = ""): boolean {
    checks.push({ id, ok, detail });
    console.log(`${ok ? "ok  " : "FAIL"} ${id}${detail ? `  ${detail}` : ""}`);
    return ok;
  }

  check("gate.app-redirects", (await client.call("/app")).status === 307);
  check("gate.ops-redirects", (await client.call("/ops")).status === 307);
  check("gate.sign-in-open", (await client.call("/sign-in")).status === 200);
  check("gate.health-open", (await client.call("/api/health")).status === 200);

  const badLogin = await client.signIn(OWNER, "wrong-password");
  check(
    "auth.bad-password-rejected",
    badLogin.location.includes("error"),
    badLogin.location,
  );
  const owner = cookieFrom((await client.signIn(OWNER, OWNER)).setCookie);
  const ops = cookieFrom((await client.signIn(OPS, OPS)).setCookie);
  check("auth.owner-signs-in", owner !== "");
  check("auth.ops-signs-in", ops !== "");
  check(
    "auth.owner-kept-out-of-ops",
    (await client.call("/ops", { cookie: owner })).status === 307,
  );
  check(
    "auth.ops-kept-out-of-app",
    (await client.call("/app", { cookie: ops })).status === 307,
  );

  async function createScenarioBusiness(): Promise<string> {
    const page = await client.call("/ops/scenario", { cookie: ops });
    const form = formWithButton(parseForms(page.text), /Create and fund/);
    if (!form) {
      check("scenario.create-and-fund", false, "no create form");
      return "";
    }
    const reply = await client.submit(
      "/ops/scenario",
      form,
      { name: `Bench Bakery ${Date.now()}`, amount: "500.00" },
      ops,
    );
    const match = /\/ops\/scenario\/(\d+)\?.*outcome=applied/.exec(
      reply.location,
    );
    check(
      "scenario.create-and-fund",
      match !== null,
      `${reply.status} ${decodeURIComponent(reply.location)}`,
    );
    return match?.[1] ?? "";
  }

  const businessId = await createScenarioBusiness();
  const benchOwner = `bench-owner-${businessId}`;
  await pool().query(
    "INSERT INTO users (business_id, role, handle, display_name, password_hash) VALUES ($1, 'owner', $2, 'Bench owner', $3)",
    [businessId, benchOwner, await hashPassword(benchOwner)],
  );
  const scenarioOwner = cookieFrom(
    (await client.signIn(benchOwner, benchOwner)).setCookie,
  );
  check("auth.scenario-owner-signs-in", scenarioOwner !== "");
  const scenarioPath = `/ops/scenario/${businessId}`;

  async function step(
    id: string,
    pagePath: string,
    button: RegExp,
    values: Record<string, string>,
    expect: (location: string) => boolean,
  ): Promise<Reply | null> {
    const page = await client.call(pagePath, { cookie: ops });
    const form = formWithButton(parseForms(page.text), button);
    if (!form) {
      check(id, false, `no form with button ${button}`);
      return null;
    }
    const reply = await client.submit(pagePath, form, values, ops);
    check(
      id,
      reply.status >= 300 && reply.status < 400 && expect(reply.location),
      `${reply.status} ${decodeURIComponent(reply.location)}`,
    );
    return reply;
  }

  function outcome(name: string) {
    return (location: string) => location.includes(`outcome=${name}`);
  }

  async function tokenFor(amountText: string): Promise<string> {
    const page = await client.call(scenarioPath, { cookie: ops });
    const form = formWithButton(parseForms(page.text), /^Reverse$/);
    const match = form?.options.authorizationToken?.find((option) =>
      option.text.includes(amountText),
    );
    return match?.value ?? "";
  }

  await step(
    "scenario.authorise",
    scenarioPath,
    /^Authorise$/,
    { amount: "80.00" },
    outcome("applied"),
  );
  await step(
    "scenario.clear",
    scenarioPath,
    /^Clear$/,
    { authorizationToken: await tokenFor("$80.00"), amount: "65.00" },
    outcome("applied"),
  );
  await step(
    "scenario.resend-is-duplicate",
    scenarioPath,
    /^Send again$/,
    {},
    outcome("duplicate"),
  );
  await step(
    "scenario.authorise-second",
    scenarioPath,
    /^Authorise$/,
    { amount: "30.00" },
    outcome("applied"),
  );
  await step(
    "scenario.reverse",
    scenarioPath,
    /^Reverse$/,
    { authorizationToken: await tokenFor("$80.00"), amount: "65.00" },
    outcome("applied"),
  );
  await step(
    "scenario.advance-clock",
    scenarioPath,
    /Advance/,
    { days: "0", hours: "1", minutes: "0" },
    (location) => location.includes("step=advance"),
  );

  const session = { role: "owner" as const, businessId };
  async function ownerFigures(id: string, paths: string[]): Promise<void> {
    const home = await scopedTo(session).home();
    if (home === null) {
      check(id, false, "no home data");
      return;
    }
    const texts = await Promise.all(
      paths.map(async (path) => {
        const reply = await client.call(path, { cookie: scenarioOwner });
        return reply.status === 200 ? visibleText(reply.text) : "";
      }),
    );
    const all = texts.join(" ");
    const required = {
      available: home.balance.available,
      recorded: home.balance.recorded,
      cardHolds: home.balance.cardHolds,
      notYetAvailable: home.balance.notYetAvailable,
    };
    const missing = Object.entries(required)
      .filter(([, cents]) => !all.includes(formatUsd(cents)))
      .map(([name, cents]) => `${name}=${formatUsd(cents)}`);
    check(id, missing.length === 0, missing.join(", "));
    const items = activityOf(home.facts);
    const linked = new Set<string>();
    for (const path of paths) {
      const reply = await client.call(path, { cookie: scenarioOwner });
      for (const match of reply.text.matchAll(
        /href="\/app\/activity\/([^"]+)"/g,
      )) {
        if (match[1]) linked.add(decode(match[1]));
      }
    }
    const unlinked = items.filter(
      (item) =>
        !linked.has(item.key) && !linked.has(encodeURIComponent(item.key)),
    );
    check(
      `${id}.every-activity-item-linked`,
      unlinked.length === 0,
      `${items.length} items, ${unlinked.length} unlinked`,
    );
    for (const item of items) {
      const reply = await client.call(
        `/app/activity/${encodeURIComponent(item.key)}`,
        { cookie: scenarioOwner },
      );
      check(
        `${id}.detail.${item.title}.${item.status}`,
        reply.status === 200 && visibleText(reply.text).includes(item.title),
        `${reply.status}`,
      );
    }
  }

  const ownerPaths = ["/app", "/app/activity", "/app/balance"];
  await ownerFigures("owner.after-card-flow", ownerPaths);

  const timelinePath = `/ops/timeline/${businessId}`;
  const timelineHome = await scopedTo(session).home();
  const timelineText = visibleText(
    (await client.call(timelinePath, { cookie: ops })).text,
  );
  check(
    "ops.timeline-shows-recorded",
    timelineHome !== null &&
      timelineText.includes(formatUsd(timelineHome.balance.recorded)),
  );

  await step(
    "fault.arm-skew",
    scenarioPath,
    /Skew next/,
    { skewDollars: "1.00" },
    (location) => location.includes("step=fault"),
  );
  await step(
    "fault.skewed-clear",
    scenarioPath,
    /^Clear$/,
    { authorizationToken: await tokenFor("$30.00"), amount: "30.00" },
    outcome("applied"),
  );
  await step(
    "fault.arm-drop",
    scenarioPath,
    /Drop next webhook/,
    {},
    (location) => location.includes("step=fault"),
  );
  await step(
    "fault.dropped-authorise",
    scenarioPath,
    /^Authorise$/,
    { amount: "5.00" },
    outcome("dropped_by_fault"),
  );

  const events = await client.call("/ops/events", { cookie: ops });
  for (const name of ["accepted", "duplicate", "dropped_by_fault"]) {
    check(
      `ops.events-labels-${name}`,
      events.text.includes(`data-outcome="${name}"`),
    );
  }
  const eventLinks = [
    ...new Set(
      [...events.text.matchAll(/href="(\/ops\/events\/\d+)"/g)].map(
        (match) => match[1] ?? "",
      ),
    ),
  ];
  let trailFailures = 0;
  let authorisationLink = "";
  for (const link of eventLinks) {
    const reply = await client.call(link, { cookie: ops });
    if (reply.status !== 200) trailFailures += 1;
    const auth = /href="(\/ops\/authorisations\/[^"]+)"/.exec(reply.text);
    if (auth?.[1] && authorisationLink === "") authorisationLink = auth[1];
  }
  check(
    "ops.event-trails-render",
    eventLinks.length > 0 && trailFailures === 0,
    `${eventLinks.length} trails, ${trailFailures} failed`,
  );
  check(
    "ops.authorisation-trail-renders",
    authorisationLink !== "" &&
      (await client.call(decode(authorisationLink), { cookie: ops })).status ===
        200,
    authorisationLink,
  );

  await step("recon.run", "/ops/breaks", /Run recon now/, {}, (location) =>
    location.includes("/ops/breaks"),
  );
  const breaks = await listOpenBreaks();
  const breaksText = visibleText(
    (await client.call("/ops/breaks", { cookie: ops })).text,
  );
  check(
    "recon.found-missing-and-mismatch",
    breaks.some((row) => row.kind === "missing_internally") &&
      breaks.some((row) => row.kind === "amount_mismatch"),
    breaks.map((row) => row.kind).join(", "),
  );
  check(
    "recon.page-lists-every-break",
    breaks.every((row) => breaksText.includes(row.providerRef)),
  );
  const missing = breaks.find((row) => row.kind === "missing_internally");
  if (missing) {
    const page = await client.call("/ops/breaks", { cookie: ops });
    const form = parseForms(page.text).find((candidate) =>
      candidate.fields.some(
        (field) =>
          field.name === "eventId" && field.value === missing.providerRef,
      ),
    );
    const reply = form
      ? await client.submit("/ops/breaks", form, {}, ops)
      : null;
    const after = await listOpenBreaks();
    check(
      "recon.replay-resolves-missing",
      reply !== null && !after.some((row) => row.id === missing.id),
      reply ? decodeURIComponent(reply.location) : "no replay form",
    );
  } else {
    check("recon.replay-resolves-missing", false, "no missing break");
  }

  await ownerFigures("owner.after-faults", ownerPaths);

  const payments = await client.call("/app/payments", { cookie: owner });
  const payForm = parseForms(payments.text).find(
    (form) => form.action === "/api/app/payments",
  );
  if (payForm) {
    const good = {
      amount: "25.00",
      amount_cents: "2500",
      payee_name: "Harness Payee",
      routing_number: "021000021",
      account_number: "123456789",
    };
    const sent = await client.submit("/app/payments", payForm, good, owner);
    const error = new URL(sent.location || "/", base).searchParams.get("error");
    check(
      "payments.valid-form-reaches-provider-step",
      sent.status === 303 &&
        ![
          "invalid_amount",
          "invalid_payee",
          "invalid_routing",
          "missing_key",
        ].includes(error ?? ""),
      decodeURIComponent(sent.location),
    );
    const bad = await client.submit(
      "/app/payments",
      payForm,
      { ...good, amount: "abc", amount_cents: "abc" },
      owner,
    );
    check(
      "payments.bad-amount-rejected",
      bad.location.includes("error=invalid_amount"),
      decodeURIComponent(bad.location),
    );
    const badRouting = await client.submit(
      "/app/payments",
      payForm,
      { ...good, routing_number: "12" },
      owner,
    );
    check(
      "payments.bad-routing-rejected",
      badRouting.location.includes("error=invalid_routing"),
      decodeURIComponent(badRouting.location),
    );
    const shown = await client.call(
      new URL(bad.location || "/app/payments", base).pathname +
        new URL(bad.location || "/app/payments", base).search,
      { cookie: owner },
    );
    check(
      "payments.error-shown-to-owner",
      /dollars|amount/i.test(
        visibleText(shown.text).replace(visibleText(payments.text), ""),
      ) || shown.text.includes('role="alert"'),
    );
  } else {
    check("payments.form-present", false);
  }

  const signUpPage = await client.call("/sign-up");
  const signUpForm = parseForms(signUpPage.text).find(
    (form) => form.action === "/api/sign-up",
  );
  const handle = `bench-${Date.now()}`;
  const name = `Bench Cafe ${Date.now()}`;
  if (signUpForm) {
    const created = await client.submit(
      "/sign-up",
      signUpForm,
      { name, handle, password: handle },
      "",
    );
    const fresh = cookieFrom(created.setCookie);
    check(
      "signup.creates-and-signs-in",
      created.status === 303 &&
        created.location.endsWith("/app") &&
        fresh !== "",
      `${created.status} ${created.location}`,
    );
    const freshHome = visibleText(
      (await client.call("/app", { cookie: fresh })).text,
    );
    check(
      "signup.new-home-shows-zero",
      freshHome.includes(name) && freshHome.includes("$0.00"),
    );
    const taken = await client.submit(
      "/sign-up",
      signUpForm,
      { name, handle, password: handle },
      "",
    );
    check(
      "signup.duplicate-handle-rejected",
      taken.location.includes("error"),
      taken.location,
    );
  } else {
    check("signup.form-present", false);
  }

  const signOut = await client.call("/api/sign-out", {
    cookie: owner,
    method: "POST",
  });
  check("auth.sign-out-clears-cookie", signOut.setCookie.includes("Max-Age=0"));
  const ownerAgain = cookieFrom((await client.signIn(OWNER, OWNER)).setCookie);

  const timed: [string, string, string][] = [
    ["owner", scenarioOwner, "/app"],
    ["owner", ownerAgain, "/app/payments"],
    ["owner", scenarioOwner, "/app/activity"],
    ["owner", scenarioOwner, "/app/balance"],
    ["owner", ownerAgain, "/app/account"],
    ["ops", ops, "/ops"],
    ["ops", ops, "/ops/events"],
    ["ops", ops, "/ops/breaks"],
    ["ops", ops, "/ops/timeline"],
    ["ops", ops, timelinePath],
    ["ops", ops, "/ops/scenario"],
    ["ops", ops, scenarioPath],
    ["ops", ops, eventLinks[0] ?? "/ops/events"],
    ["public", "", "/sign-in"],
  ];
  for (const [role, cookie, path] of timed) {
    await client.call(path, { cookie });
    const samples: number[] = [];
    let last: Reply | null = null;
    for (let index = 0; index < RUNS; index += 1) {
      last = await client.call(path, { cookie });
      samples.push(last.ms);
    }
    const generic = path
      .replace(businessId, ":businessId")
      .replace(/\/ops\/events\/\d+/, "/ops/events/:eventRow");
    timings.push({
      role,
      path: generic,
      status: last?.status ?? 0,
      medianMs: Math.round(median(samples)),
      bytes: last?.text.length ?? 0,
    });
  }

  const report: Report = {
    label,
    base,
    at: new Date().toISOString(),
    checks,
    timings,
  };
  writeFileSync(out, JSON.stringify(report, null, 2));
  const failed = checks.filter((item) => !item.ok).length;
  console.log(`\n${checks.length - failed}/${checks.length} checks passed`);
  console.table(timings);
  await pool().end();
}

function compare(baselinePath: string, candidatePath: string): void {
  const baseline: Report = JSON.parse(readFileSync(baselinePath, "utf8"));
  const candidate: Report = JSON.parse(readFileSync(candidatePath, "utf8"));
  const before = new Map(baseline.checks.map((item) => [item.id, item]));
  const after = new Map(candidate.checks.map((item) => [item.id, item]));
  const ids = [...new Set([...before.keys(), ...after.keys()])];
  const rows = ids.map((id) => ({
    check: id,
    baseline:
      before.get(id)?.ok === undefined
        ? "-"
        : before.get(id)?.ok
          ? "ok"
          : "FAIL",
    candidate:
      after.get(id)?.ok === undefined ? "-" : after.get(id)?.ok ? "ok" : "FAIL",
  }));
  console.table(rows);
  const regressions = rows.filter(
    (row) => row.baseline === "ok" && row.candidate !== "ok",
  );
  const times = new Map(baseline.timings.map((item) => [item.path, item]));
  console.table(
    candidate.timings.map((item) => {
      const old = times.get(item.path);
      return {
        path: item.path,
        baselineStatus: old?.status ?? "-",
        candidateStatus: item.status,
        baselineMs: old?.medianMs ?? "-",
        candidateMs: item.medianMs,
        baselineKb: old ? Math.round(old.bytes / 1024) : "-",
        candidateKb: Math.round(item.bytes / 1024),
      };
    }),
  );
  console.log(
    regressions.length === 0
      ? "No regressions: every check that passed on the baseline passes on the candidate."
      : `Regressions: ${regressions.map((row) => row.check).join(", ")}`,
  );
  process.exitCode = regressions.length === 0 ? 0 : 1;
}

const [mode, first, second, third] = process.argv.slice(2);
if (mode === "run" && first && second && third) {
  await run(first, second, third);
} else if (mode === "compare" && first && second) {
  compare(first, second);
} else {
  console.error(
    "usage: ui-benchmark.mts run <base-url> <label> <out.json> | compare <baseline.json> <candidate.json>",
  );
  process.exitCode = 2;
}
