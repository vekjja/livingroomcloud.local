// Lets the charts package import Material UI without a file extension.
// Create React App otherwise rejects those imports during the production build.
const Module = require("module");

const original = Module.prototype.require;

function allowExtensionlessImports(config) {
  const visit = (rule) => {
    if (!rule) return;
    if (Array.isArray(rule)) {
      rule.forEach(visit);
      return;
    }
    if (rule.oneOf) visit(rule.oneOf);
    if (rule.rules) visit(rule.rules);
    const test = rule.test && rule.test.toString();
    if (test && test.includes("mjs")) {
      rule.resolve = { ...(rule.resolve || {}), fullySpecified: false };
    }
  };
  visit(config.module && config.module.rules);
}

Module.prototype.require = function (id) {
  const exported = original.apply(this, arguments);
  if (typeof exported !== "function" || exported.__chartsPatched || typeof id !== "string") {
    return exported;
  }
  if (!id.includes("webpack.config")) return exported;
  let resolved = "";
  try {
    resolved = Module._resolveFilename(id, this);
  } catch {
    return exported;
  }
  if (!resolved.replace(/\\/g, "/").endsWith("/config/webpack.config.js")) return exported;
  const factory = exported;
  const wrapped = function (env) {
    const config = factory(env);
    allowExtensionlessImports(config);
    return config;
  };
  wrapped.__chartsPatched = true;
  if (require.cache[resolved]) require.cache[resolved].exports = wrapped;
  return wrapped;
};
