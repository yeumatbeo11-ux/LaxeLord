import type { ServerContext } from "./context.js";
import { registerLogin } from "./login.js";
import { registerSelect } from "./select.js";
import { registerEnter } from "./enter.js";
import { registerProcess } from "./process.js";
import { registerAutosave } from "./saves.js";

export function registerCore(ctx: ServerContext): void {
  registerLogin(ctx);
  registerSelect(ctx);
  registerEnter(ctx);
  registerProcess(ctx);
  registerAutosave(ctx);
}
