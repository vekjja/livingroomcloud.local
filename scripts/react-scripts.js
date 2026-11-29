// Runs the Create React App command with the charts import fix loaded first.
// The react-scripts shim has to stay in front so its module path is set.
const { spawnSync } = require("child_process");
const path = require("path");

const command = process.argv[2];
if (command !== "build" && command !== "start") {
  console.error("Usage: node scripts/react-scripts.js <build|start>");
  process.exit(1);
}

const env = { ...process.env };
const preload = `--require ${path.join(__dirname, "patch-charts.js")}`;
env.NODE_OPTIONS = env.NODE_OPTIONS ? `${env.NODE_OPTIONS} ${preload}` : preload;

const result = spawnSync("react-scripts", [command], { stdio: "inherit", env });
if (result.error) {
  console.error(result.error);
  process.exit(1);
}
process.exit(result.status === null ? 1 : result.status);
