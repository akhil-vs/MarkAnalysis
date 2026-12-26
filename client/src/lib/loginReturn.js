/** Address of the sign-in page that brings the person back to where they were. */
export function loginUrl(path = "/") {
  return path === "/" || path.startsWith("/login") ? "/login" : `/login?next=${encodeURIComponent(path)}`;
}

/** Page to open after sign-in. Only accepts pages inside this app. */
export function nextFromSearch(search) {
  const next = new URLSearchParams(search).get("next") || "";
  if (!next.startsWith("/") || /^\/[/\\]/.test(next) || next.startsWith("/login")) return null;
  return next;
}
