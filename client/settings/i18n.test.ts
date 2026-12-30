import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";
import { translate } from "../../shared/core/i18n";

it("设置页中文词条均有英文翻译，包括动态注册表和多行说明", () => {
  const missing: string[] = [];
  for (const dir of ["client/settings", "client/settings/tabs"]) {
    for (const name of readdirSync(dir)) {
      if (!/\.tsx?$/.test(name) || name.includes(".test.")) continue;
      const path = join(dir, name);
      const file = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest);
      function visit(node: ts.Node) {
        if (
          ts.isStringLiteral(node) &&
          /\p{Script=Han}/u.test(node.text) &&
          translate("en-US", node.text) === node.text
        )
          missing.push(path + " " + node.text);
        ts.forEachChild(node, visit);
      }
      visit(file);
    }
  }
  expect(missing).toEqual([]);
});
