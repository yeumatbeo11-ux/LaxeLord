import { startApp } from "./app.js";
import { editorWarning, loadDotEnv } from "./config.js";

loadDotEnv();

const app = await startApp();
console.log(`LaxeLore server on :${app.port} (${app.database.kind})`);
if (app.ctx.config.spawnEditorToken) console.log("spawn editor is on, for this machine only: pnpm dev, then http://localhost:5173/editor.html");
const warning = editorWarning(app.ctx.config);
if (warning) console.warn(warning);

let stopping = false;
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    if (stopping) return;
    stopping = true;
    console.log(`${sig}: saving and exiting`);
    app.stop().then(
      () => process.exit(0),
      (e: unknown) => {
        console.error(e);
        process.exit(1);
      },
    );
  });
}
