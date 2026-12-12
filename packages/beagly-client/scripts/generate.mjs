// Regenerates src/generated from idl/beagly.json. Run through `pnpm --filter @beagly/contract idl:sync`.
import { existsSync, readFileSync } from "node:fs";
import { rootNodeFromAnchor } from "@codama/nodes-from-anchor";
import { renderVisitor } from "@codama/renderers-js";
import { createFromRoot } from "codama";

const idlUrl = new URL("../idl/beagly.json", import.meta.url);
if (!existsSync(idlUrl)) {
  console.error("idl/beagly.json not found: run `anchor build` in contract/ then `pnpm idl:sync`.");
  process.exit(1);
}
const idl = JSON.parse(readFileSync(idlUrl, "utf8"));
// The renderer takes the package folder; it writes to src/generated and syncs package.json deps.
// `.ts` import extensions and erasable syntax let Node (type stripping) run the client directly,
// the same way @beagly/shared ships TypeScript source.
await createFromRoot(rootNodeFromAnchor(idl)).accept(
  renderVisitor(new URL("..", import.meta.url).pathname, {
    importExtension: "ts",
    erasableSyntax: true,
  }),
);
