import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const roots = ["src", "tests", "scripts"];
const extensions = [".ts", ".tsx", ".mts"];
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

const problems: string[] = [];
for (const path of roots.flatMap((r) => files(r))) {
  const text = readFileSync(path, "utf8");
  for (const line of comments(path, text))
    problems.push(`${path}:${line} comment`);
  for (const line of arrowConstants(path, text))
    problems.push(`${path}:${line} top-level function must be a declaration`);
  if (path.startsWith("src/core/")) {
    text.split("\n").forEach((l, i) => {
      for (const re of coreBanned)
        if (re.test(l))
          problems.push(
            `${path}:${i + 1} src/core must stay pure (${re.source})`,
          );
    });
  }
}
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("conventions ok");
