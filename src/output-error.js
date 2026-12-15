import { FILE_ERROR_REASONS } from "./files.js";

// Called for an 'error' event on stdout/stderr or an uncaught exception in
// bin/story.js. A closed pipe (`story prose | head`) exits quietly, keeping
// any exit code already set, like `ls | head`; any other write failure (a
// full disk) gets one line on stderr instead of a stack trace. Anything that
// is not an output error is reported with its stack, as Node would.
export function handleOutputError(error, proc) {
  if (error?.code === "EPIPE") {
    proc.exit(proc.exitCode ?? 0);
    return;
  }
  const reason = FILE_ERROR_REASONS[error?.code];
  const message = error?.syscall === "write" && reason ? `Cannot write output: ${reason}` : error?.stack ?? String(error);
  proc.exitCode = 1;
  try {
    proc.stderr.write(`${message}\n`, () => proc.exit(1));
  } catch {
    // stderr is gone too; the exit code still reports the failure.
    proc.exit(1);
  }
}
