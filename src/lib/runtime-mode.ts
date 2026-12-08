export function isPublicReadOnly(): boolean {
  return (
    process.env.TRADEBENCH_PUBLIC_MODE === "true" ||
    process.env.NEXT_PUBLIC_TRADEBENCH_PUBLIC_MODE === "true"
  );
}

export function isCliRunnerAllowed(): boolean {
  if (isPublicReadOnly()) return false;
  return process.env.TRADEBENCH_ALLOW_CLI_RUNNER === "true";
}

export function isDirectLocalhost(headers: Headers): boolean {
  if (headers.get("x-forwarded-for") || headers.get("cf-connecting-ip")) {
    return false;
  }
  const host = (headers.get("host") || "").toLowerCase();
  return host.startsWith("127.0.0.1:") || host.startsWith("localhost:") || host === "127.0.0.1" || host === "localhost";
}
