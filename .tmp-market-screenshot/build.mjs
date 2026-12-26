import * as esbuild from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const mockHost = {
  name: "mock-host",
  setup(build) {
    build.onResolve({ filter: /^@getpaseo\/plugin\/client$/ }, () => ({ path: path.join(here, "mock-client.ts") }));
    build.onResolve({ filter: /^@getpaseo\/plugin\/client\/ui$/ }, () => ({ path: path.join(here, "mock-ui.tsx") }));
    build.onResolve({ filter: /^react$/ }, () => ({ path: path.join(root, "node_modules/react/index.js") }));
    build.onResolve({ filter: /^react-native$/ }, () => ({ path: path.join(here, "mock-react-native.ts") }));
  },
};
await esbuild.build({
  entryPoints: [path.join(here, "entry.tsx")],
  outfile: path.join(here, "preview.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: "es2020",
  jsx: "automatic",
  resolveExtensions: [".tsx", ".ts", ".jsx", ".js", ".json"],
  plugins: [mockHost],
  logLevel: "info",
});
