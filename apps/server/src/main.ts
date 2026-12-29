import { startApp } from "./app.js";
import { loadDotEnv } from "./config.js";

loadDotEnv();

const app = await startApp();
console.log(`LaxeLore server on :${app.port} (${app.database.kind})`);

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
