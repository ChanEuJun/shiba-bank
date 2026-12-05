import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import ts from "typescript";

const roots = ["src", "tests", "scripts"];
const extensions = [".ts", ".tsx", ".mts"];
const vocabularyBanned = [
  /customer(?!_deposits)/i,
  /\btransactions?\b/i,
  /posting/i,
  /reservation/i,
  /wallet/i,
  /discrepanc/i,
  /beneficiar/i,
  /vendor/i,
];
const vocabularyRoots = ["src/core/", "src/db/", "src/app/"];
const ledgerVocabularyBanned = [/\bpending\b/i];
const ledgerRoots = ["src/core/", "src/db/"];
const signedFold = /direction === "(credit|debit)" \?/g;
const coreBanned = [
  /from "next/,
  /from "pg"/,
  /from "drizzle-orm/,
  /from "@\/db/,
  /from "@\/providers/,
  /Date\.now\(\)/,
  /new Date\(\)/,
  /Math\.random\(\)/,
  /\bprocess\./,
];

const guardedRoots = [
  "src/app/app/",
  "src/app/ops/",
  "src/app/api/app/",
  "src/app/api/ops/",
];
const ownerRoots = ["src/app/app/", "src/app/api/app/"];
const guardedEntry = /\.(ts|tsx|js)$/;
const guardCall = /^requireRole(ForRequest)?$/;
const ownerBanned = [
  /from "@\/db\/client"/,
  /from "@\/db\/schema"/,
  /from "drizzle-orm/,
  /from "pg"/,
];

function callsGuard(node: ts.Node): boolean {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    guardCall.test(node.expression.text)
  )
    return true;
  return ts.forEachChild(node, callsGuard) ?? false;
}

function unguardedExports(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  let exportedFunctions = 0;
  for (const statement of source.statements) {
    const exported = ts
      .getModifiers(statement as ts.HasModifiers)
      ?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) continue;
    const line =
      source.getLineAndCharacterOfPosition(statement.getStart()).line + 1;
    if (ts.isFunctionDeclaration(statement)) {
      exportedFunctions++;
      if (!statement.body || !callsGuard(statement.body))
        found.push(
          `${path}:${line} exported function must call requireRole or requireRoleForRequest`,
        );
    } else if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations)
        if (
          d.initializer &&
          (ts.isArrowFunction(d.initializer) ||
            ts.isFunctionExpression(d.initializer))
        )
          found.push(
            `${path}:${line} export a guarded function declaration, not a function value`,
          );
    }
  }
  if (/\/(page|route)\.(ts|tsx|js)$/.test(path) && exportedFunctions === 0)
    found.push(`${path} exports no function`);
  return found;
}

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === "node_modules" ? [] : files(path);
    return extensions.some((e) => path.endsWith(e)) && !path.endsWith(".d.ts")
      ? [path]
      : [];
  });
}

function comments(path: string, text: string): number[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  const found = new Set<number>();
  const collect = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? [])
      found.add(source.getLineAndCharacterOfPosition(r.pos).line + 1);
  };
  const visit = (node: ts.Node) => {
    collect(ts.getLeadingCommentRanges(text, node.getFullStart()));
    collect(ts.getTrailingCommentRanges(text, node.getEnd()));
    node.getChildren(source).forEach(visit);
  };
  visit(source);
  return [...found].sort((a, b) => a - b);
}

function arrowConstants(path: string, text: string): number[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  return source.statements.flatMap((statement) => {
    if (!ts.isVariableStatement(statement)) return [];
    return statement.declarationList.declarations
      .filter(
        (d) =>
          d.initializer !== undefined &&
          (ts.isArrowFunction(d.initializer) ||
            ts.isFunctionExpression(d.initializer)),
      )
      .map((d) => source.getLineAndCharacterOfPosition(d.getStart()).line + 1);
  });
}

const rootConfigs = readdirSync(".").filter(
  (name) => extensions.some((e) => name.endsWith(e)) && !name.endsWith(".d.ts"),
);

const problems: string[] = [];
const signedFolds: string[] = [];
for (const path of [...rootConfigs, ...roots.flatMap((r) => files(r))]) {
  const text = readFileSync(path, "utf8");
  for (const line of comments(path, text))
    problems.push(`${path}:${line} comment`);
  for (const line of arrowConstants(path, text))
    problems.push(`${path}:${line} top-level function must be a declaration`);
  if (vocabularyRoots.some((root) => path.startsWith(root))) {
    text.split("\n").forEach((l, i) => {
      for (const re of vocabularyBanned)
        if (re.test(l))
          problems.push(
            `${path}:${i + 1} use the CONVENTIONS vocabulary (${re.source})`,
          );
    });
  }
  if (ledgerRoots.some((root) => path.startsWith(root))) {
    text.split("\n").forEach((l, i) => {
      for (const re of ledgerVocabularyBanned)
        if (re.test(l))
          problems.push(`${path}:${i + 1} a hold is a hold (${re.source})`);
    });
  }
  if (
    guardedRoots.some((root) => path.startsWith(root)) &&
    guardedEntry.test(path) &&
    !path.endsWith("/layout.tsx") &&
    !path.endsWith("/error.tsx") &&
    !path.includes("/_")
  )
    problems.push(...unguardedExports(path, text));
  if (
    guardedRoots.some((root) => path.startsWith(root)) &&
    path.endsWith("/error.tsx") &&
    /from\s+["']@\/(db|auth|core|providers)/.test(text)
  )
    problems.push(
      `${path} an error page is exempt from requireRole only while it reads no data: no imports from @/db, @/auth, @/core or @/providers`,
    );
  if (ownerRoots.some((root) => path.startsWith(root))) {
    text.split("\n").forEach((l, i) => {
      for (const re of ownerBanned)
        if (re.test(l))
          problems.push(
            `${path}:${i + 1} owner code reads through scopedTo(session) from @/db/scoped, never the raw database (${re.source})`,
          );
    });
  }
  if (path.startsWith("src/core/")) {
    for (const _ of text.matchAll(signedFold)) signedFolds.push(path);
    const test = `tests/unit/${basename(path).replace(/\.ts$/, ".test.ts")}`;
    if (!existsSync(test)) problems.push(`${path} has no ${test}`);
    text.split("\n").forEach((l, i) => {
      for (const re of coreBanned)
        if (re.test(l))
          problems.push(
            `${path}:${i + 1} src/core must stay pure (${re.source})`,
          );
    });
  }
}
for (const name of readdirSync("src/db/migrations").filter((f) =>
  f.endsWith(".sql"),
)) {
  const path = `src/db/migrations/${name}`;
  readFileSync(path, "utf8")
    .split("\n")
    .forEach((l, i) => {
      if (/(?<!NO KEY )FOR UPDATE/i.test(l))
        problems.push(
          `${path}:${i + 1} use FOR NO KEY UPDATE (FOR UPDATE deadlocks against foreign-key checks)`,
        );
    });
}
for (const path of files("tests")) {
  readFileSync(path, "utf8")
    .split("\n")
    .forEach((l, i) => {
      if (
        /\.not\.(toContain|toMatch|toBe|toEqual)\([^)]*(password|secret|key|token|host)/i.test(
          l,
        )
      )
        problems.push(
          `${path}:${i + 1} a failing negative assertion prints the secret; use expect(x.includes(secret)).toBe(false)`,
        );
    });
}
if (signedFolds.length > 1)
  problems.push(
    `credits − debits is folded in ${signedFolds.length} places (${signedFolds.join(", ")}); use signedSum from src/core/journal.ts`,
  );
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("conventions ok");
