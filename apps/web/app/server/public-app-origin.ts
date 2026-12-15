export function publicAppOrigin() {
  return process.env.PUBLIC_APP_ORIGIN ?? "http://127.0.0.1:3001";
}

export function developmentPublicAlias(authority: string | null) {
  if (process.env.NODE_ENV !== "development") return null;

  const origin = URL.parse(publicAppOrigin());
  if (!origin || origin.protocol !== "http:" || origin.href !== origin.origin + "/") return null;

  const { hostname, port } = origin;
  if (hostname !== "localhost" && hostname !== "127.0.0.1") return null;
  const alias = hostname === "localhost" ? "127.0.0.1" : "localhost";
  const aliasAuthority = port ? `${alias}:${port}` : alias;
  return authority?.toLowerCase() === aliasAuthority ? origin.origin : null;
}
