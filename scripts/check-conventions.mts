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
if (signedFolds.length > 1)
  problems.push(
    `credits − debits is folded in ${signedFolds.length} places (${signedFolds.join(", ")}); use signedSum from src/core/journal.ts`,
  );
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("conventions ok");
