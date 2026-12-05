import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";

// Pass-through observer for Search's PDF extraction worker.
export function observePdfWorkers(t, onPdf) {
    const fork = childProcess.fork;
    const mock = t.mock.method(childProcess, "fork", (...args) => {
        const child = fork(...args);
        if (String(args[0]).endsWith("search-corpus-pdf-worker.mjs")) onPdf(child);
        return child;
    });
    syncBuiltinESMExports();
    t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
}