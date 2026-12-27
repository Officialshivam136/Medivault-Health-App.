export async function api(path: string, body?: unknown) {
  const res = await fetch("/api/v1/" + path, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    if (res.status === 401 && path !== "me" && path !== "patients/me/privacy" && !path.startsWith("auth/"))
      window.location.reload();
    throw Error((await res.json()).message || "Service unavailable");
  }
  return res.json();
}
