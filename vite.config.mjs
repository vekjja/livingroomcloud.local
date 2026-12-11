import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, transformWithOxc } from "vite";

// Vite looks for JSX only in files called .jsx, and ours are called .js.
const SOURCE = /\/src\/.*\.js$/;
const jsxInJs = () => {
  let development = false;
  return {
    name: "jsx-in-js",
    enforce: "pre",
    configResolved(config) {
      development = !config.isProduction;
    },
    transform: {
      filter: { id: SOURCE },
      handler: (code, id) => transformWithOxc(code, id, { lang: "jsx", jsx: { runtime: "automatic", development } }),
    },
  };
};

// The page of a shared link shows the logo before any script has loaded, so
// the drawing is in the page itself.
const logoInPage = {
  name: "logo-in-page",
  transformIndexHtml(html) {
    const paths = readFileSync(new URL("src/components/common/logoPaths.js", import.meta.url), "utf8");
    return html.replaceAll("%LOGO%", /LOGO =\s*"([^"]+)"/.exec(paths)[1]);
  },
};

export default defineConfig({
  plugins: [jsxInJs(), react(), logoInPage],
  // Looking for packages to prepare, the dev server reads the sources itself.
  optimizeDeps: { rolldownOptions: { moduleTypes: { ".js": "jsx" } } },
  server: {
    port: 3000,
    // A phone on the network can open it too, by address or by name.
    host: true,
    allowedHosts: [".local"],
  },
  build: {
    outDir: "build",
    // The dashboard, and the page that a shared link opens.
    rolldownOptions: { input: ["index.html", "share.html"] },
    // The server tells browsers to keep what is in here for good.
    assetsDir: "static",
    sourcemap: true,
    // The oldest browsers that the components still work in.
    target: ["chrome109", "edge121", "firefox115", "safari15.4"],
    // Three.js, for the logo behind the windows, is one file of about 580 kB,
    // which only a computer loads. The rest stays well under this.
    chunkSizeWarningLimit: 600,
  },
});
