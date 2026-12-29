import { afterEach, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { createFakeComposioClient } from "@agenteschat/adapters";
import { eq, schema } from "@agenteschat/db";
import {
  acceptCustomSuggestion,
  addAgentRule,
  type ConnectorDeps,
  type CustomDeps,
  completeOAuth,
  composioToolkitUrl,
  connectCustomServer,
  connectorMediaLinks,
  createConnectorToolSource,
  createFileArtifact,
  createNativeConnectorToolSource,
  createToolGateway,
  getAgentAccess,
  handleMetaCallback,
  listCustomServers,
  mcpPreset,
  openConnectorMedia,
  refreshNativeTokens,
  startOAuth,
  syncCustomTools,
  type ToolContext,
  withComposio,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const APPS = {
  threads: { clientId: "fake-threads-app", clientSecret: "fake-threads-secret" },
  "meta-ads": { clientId: "fake-meta-app", clientSecret: "fake-meta-secret", configId: "fake-config" },
  tiktok: { clientId: "fake-tiktok-key", clientSecret: "fake-tiktok-secret" },
};
const SECRET = "fake-fixture-agentes-secret-0123456789";
const DAY = 24 * 3600;

type Answer = (req: { url: URL; body: Record<string, string> }) => Response | undefined;

/** Meta's and TikTok's APIs, in memory: every call kept, an answer by "METHOD host/path". */
function fakeVendors(extra: Record<string, Answer> = {}) {
  const calls: { key: string; url: URL; body: Record<string, string>; headers: Headers }[] = [];
  const http = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const key = `${init?.method ?? "GET"} ${url.host}${url.pathname}`;
    const raw = init?.body;
    const body: Record<string, string> =
      raw instanceof URLSearchParams
        ? Object.fromEntries(raw)
        : typeof raw === "string"
          ? (() => {
              try {
                return JSON.parse(raw);
              } catch {
                return Object.fromEntries(new URLSearchParams(raw));
              }
            })()
          : {};
    calls.push({ key, url, body, headers: new Headers(init?.headers) });
    const own = extra[key]?.({ url, body });
    if (own) return own;
    switch (key) {
      case "POST graph.threads.com/oauth/access_token":
        return Response.json({ access_token: "short-threads", user_id: 77 });
      case "GET graph.threads.com/access_token":
        return Response.json({ access_token: "long-threads", expires_in: 60 * DAY });
      case "GET graph.threads.com/refresh_access_token":
        return Response.json({ access_token: "renewed-threads", expires_in: 60 * DAY });
      case "GET graph.threads.com/v1.0/me":
        return Response.json({ id: "77", username: "acme" });
      case "POST graph.threads.com/v1.0/me/threads":
        return Response.json({ id: "c1" });
      case "POST graph.threads.com/v1.0/me/threads_publish":
        return Response.json({ id: "p1" });
      case "GET graph.threads.com/v1.0/p1":
        return Response.json({ permalink: "https://www.threads.com/@acme/post/p1" });
      case "POST graph.facebook.com/v27.0/oauth/access_token":
        return Response.json({ access_token: "meta-system-user" });
      case "GET graph.facebook.com/v27.0/me":
        return Response.json({ id: "88", name: "Acme Ltd" });
      case "POST graph.facebook.com/v27.0/act_1/campaigns":
        return Response.json({ id: "123" });
      case "POST open.tiktokapis.com/v2/oauth/token/":
        return Response.json({ access_token: "tt", refresh_token: "tt-r", expires_in: 7200, open_id: "o1" });
      case "GET open.tiktokapis.com/v2/user/info/":
        return Response.json({ data: { user: { open_id: "o1", username: "acme" } }, error: { code: "ok" } });
    }
    return Response.json({ error: { message: `no fake for ${key}`, code: 100 } }, { status: 400 });
  }) as typeof fetch;
  return { http, calls };
}

const deps = (http: typeof fetch): ConnectorDeps => ({
  db: f.db,
  keyWrappers: [f.keyWrapper],
  publicUrl: "https://chat.example.com",
  oauthApps: APPS,
  http,
  resolveHost: async () => ["93.184.216.34"],
});

async function world(http: typeof fetch, reachable = true) {
  f = await setup({
    toolSources: [
      {
        name: "native",
        tools: (ctx) =>
          createNativeConnectorToolSource({
            ...deps(http),
            artifacts: f.artifactDeps,
            media: connectorMediaLinks({
              secret: SECRET,
              publicUrl: reachable ? "https://chat.example.com" : "http://localhost:3000",
              resolveHost: async () => ["93.184.216.34"],
            }),
          }).tools(ctx),
      },
    ],
  });
  return runContext(f);
}

async function connect(http: typeof fetch, connector: string) {
  const { authorizeUrl, state } = await startOAuth(deps(http), f.owner.id, f.org.id, connector);
  const { connection } = await completeOAuth(deps(http), { id: f.owner.id }, { state, code: "fake-code" });
  return { authorizeUrl: new URL(authorizeUrl), connection };
}

async function call(ctx: ToolContext, name: string, input: Record<string, unknown>) {
  const r = await f.tools?.invoke(ctx, { toolUseId: `tu_${Math.random()}`, name, input });
  if (!r) throw new Error("no answer");
  return r;
}
const result = async (ctx: ToolContext, name: string, input: Record<string, unknown>) => {
  const r = await call(ctx, name, input);
  if (r.type !== "result") throw new Error(`expected a result, got ${r.type}`);
  return r.output;
};

const picture = () =>
  createFileArtifact(f.artifactDeps, { type: "person", userId: f.owner.id }, f.org.id, {
    title: "launch.png",
    name: "launch.png",
    bytes: new Uint8Array([137, 80, 78, 71]),
    contentType: "image/png",
    channelId: f.general.id,
  });

test("Threads: no PKCE, the code's token swapped for the 60-day one, renewed a week before it ends", async () => {
  const v = fakeVendors();
  await world(v.http);
  const { authorizeUrl, connection } = await connect(v.http, "threads");
  expect(authorizeUrl.searchParams.get("code_challenge")).toBeNull();
  expect(authorizeUrl.searchParams.get("scope")).toContain("threads_basic,threads_content_publish");
  expect(v.calls.find((c) => c.key === "GET graph.threads.com/access_token")?.url.searchParams.get("grant_type")).toBe(
    "th_exchange_token",
  );
  expect(connection).toMatchObject({ accountLabel: "@acme", accountId: "77" });
  const days = ((connection.tokenExpiresAt?.getTime() ?? 0) - Date.now()) / 86_400_000;
  expect(Math.round(days)).toBe(60);
  // 53 days on, the sweep renews it.
  expect(await refreshNativeTokens(deps(v.http), new Date(Date.now() + 54 * DAY * 1000))).toBe(1);
  expect(v.calls.at(-1)?.key).toBe("GET graph.threads.com/refresh_access_token");
});

test("Threads: a post is a container, then a publish; a picture goes by our link, which works for an hour", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http);
  await connect(v.http, "threads");
  const text = await result(ctx, "threads_create_post", { text: "Novidade!" });
  expect(text.content).toBe("Posted on Threads: https://www.threads.com/@acme/post/p1.");
  const file = await picture();
  await result(ctx, "threads_create_post", { text: "Com foto", media: [`${file.id}.png`] });
  const container = v.calls.filter((c) => c.key === "POST graph.threads.com/v1.0/me/threads").at(-1);
  expect(container?.body.media_type).toBe("IMAGE");
  const link = container?.body.image_url ?? "";
  expect(link).toStartWith("https://chat.example.com/api/connector-media/");
  const token = link.split("/").at(-1) ?? "";
  expect((await openConnectorMedia({ ...f.artifactDeps, secret: SECRET }, token))?.filename).toBe("launch.png");
  expect(await openConnectorMedia({ ...f.artifactDeps, secret: SECRET }, token, Date.now() + 2 * 3600_000)).toBeNull();
  expect(await openConnectorMedia({ ...f.artifactDeps, secret: SECRET }, `${token}x`)).toBeNull();
});

test("Threads on a server the internet doesn't reach: text goes, a picture says why it can't", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http, false);
  await connect(v.http, "threads");
  const file = await picture();
  const out = await result(ctx, "threads_create_post", { text: "Com foto", media: [file.id] });
  expect(out).toMatchObject({ isError: true, data: { code: "connector.refused" } });
  expect(out.content).toContain("the internet can't reach this server");
});

test("Meta Ads: Login for Business by its configuration; created paused; spend always asks, archive may be remembered", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http);
  const { authorizeUrl, connection } = await connect(v.http, "meta-ads");
  expect(authorizeUrl.searchParams.get("config_id")).toBe("fake-config");
  expect(authorizeUrl.searchParams.get("scope")).toBeNull();
  expect(connection).toMatchObject({ accountLabel: "Acme Ltd", accountId: "88", tokenExpiresAt: null });
  const made = await result(ctx, "meta_ads_create_campaign", {
    account: "1",
    name: "Black Friday",
    objective: "OUTCOME_SALES",
  });
  expect(made.content).toContain("paused");
  expect(v.calls.find((c) => c.key === "POST graph.facebook.com/v27.0/act_1/campaigns")?.body).toMatchObject({
    status: "PAUSED",
    special_ad_categories: "[]",
  });
  const sneaky = await result(ctx, "meta_ads_update", { id: "123", fields: { status: "ACTIVE" } });
  expect(sneaky).toMatchObject({ isError: true });
  const why = "The person asked to start the Black Friday campaign today at the budget they approved.";
  expect((await call(ctx, "meta_ads_activate", { id: "123", why })).type).toBe("approval");
  const tools = await createNativeConnectorToolSource(deps(v.http)).tools(ctx);
  const byName = new Map(tools.map((t) => [t.name, t]));
  expect(byName.get("meta_ads_activate")?.rememberAs).toBeUndefined();
  expect(byName.get("meta_ads_set_budget")?.rememberAs).toBeUndefined();
  expect(byName.get("meta_ads_archive")?.rememberAs).toBe("archive");
  // Approved for good on the agent's page, by the name the gateway reads for each: the next call has no card.
  const tree = await getAgentAccess(f.db, f.owner.id, f.org.id, f.agent.id);
  const asks = tree.connectors.flatMap((c) => c.scopes.flatMap((s) => s.tools)).filter((t) => t.sensitive);
  expect(asks.length).toBeGreaterThan(0);
  for (const { name, rule } of asks) {
    const built = byName.get(name);
    expect(rule).toBe(built?.rememberAs ?? built?.name ?? "");
  }
  const connectionId = connection.id;
  expect((await call(ctx, "meta_ads_archive", { id: "123", why })).type).toBe("approval");
  await addAgentRule(f.db, f.owner.id, f.org.id, f.agent.id, { connectionId, tool: "archive" });
  expect((await call(ctx, "meta_ads_archive", { id: "124", why })).type).toBe("result");
});

test("Meta Ads while this server's own Meta app waits for its review: through Composio, and both ways side by side once it is approved", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http);
  const fake = createFakeComposioClient();
  const tool = (slug: string, tags: string[] = []) => ({
    slug,
    description: slug,
    inputSchema: { type: "object" },
    tags,
  });
  fake.addTools("metaads", mcpPreset("meta-ads")?.composio?.version ?? "", [
    tool("METAADS_LIST_CAMPAIGNS", ["readOnlyHint"]),
    tool("METAADS_CREATE_CAMPAIGN"),
  ]);
  fake.answer("METAADS_GET_USER", { id: "42", name: "Acme Ads" });
  fake.answer("METAADS_LIST_CAMPAIGNS", { data: [] });
  const composio = { client: fake.client };
  const noServer = async () => {
    throw new Error("no MCP server in this test");
  };
  const approved: CustomDeps = {
    ...deps(v.http),
    composio,
    connect: withComposio(noServer, composio),
    composioPollMs: 0,
  };
  const waiting: CustomDeps = { ...approved, inReview: ["meta-ads"] };
  const throughComposio = async (d: CustomDeps, connectionId?: string) => {
    const serverUrl = composioToolkitUrl("metaads");
    const started = await connectCustomServer(d, f.owner.id, f.org.id, { serverUrl, connectionId });
    if (started.status !== "oauth") throw new Error(`expected oauth, got ${started.status}`);
    const state = new URL(started.authorizeUrl).searchParams.get("state") ?? "";
    const code = fake.state.links.at(-1)?.connectedAccountId ?? "";
    fake.activate(code, "", null);
    const { connection } = await completeOAuth(d, { id: f.owner.id }, { state, code });
    await syncCustomTools(d, connection);
    await acceptCustomSuggestion(d, f.owner.id, f.org.id, connection.id);
    return connection;
  };

  // No sign-in starts at Meta with an app it would refuse: "coming soon" only where Composio isn't there.
  const atMeta = (d: CustomDeps) => startOAuth(d, f.owner.id, f.org.id, "meta-ads");
  await expect(atMeta({ ...waiting, composio: null })).rejects.toThrow("coming soon");
  await expect(atMeta(waiting)).rejects.toThrow("not configured");
  const before = await throughComposio(waiting);
  expect(before).toMatchObject({ toolPrefix: "meta_ads", accountId: "42" });
  // The apps know its service by its id: its address isn't the catalog's once the app is approved.
  expect(await listCustomServers(f.db, f.owner.id, f.org.id)).toMatchObject([
    { id: before.id, via: "composio", preset: "meta-ads" },
  ]);

  // Approved: a new sign-in is Meta's own, and its tools' names never meet those of the connection from before.
  const { authorizeUrl, connection: own } = await connect(v.http, "meta-ads");
  expect(authorizeUrl.searchParams.get("client_id")).toBe(APPS["meta-ads"].clientId);
  const custom = createConnectorToolSource(approved);
  const named = await custom.tools(ctx);
  expect(named.map((x) => x.name).sort()).toEqual(["meta_ads_create_campaign", "meta_ads_list_campaigns"]);
  const native = (await createNativeConnectorToolSource(approved).tools(ctx)).filter((x) => x.connectionId === own.id);
  expect(native.map((x) => x.name)).toContain("meta_ads_2_list_campaigns");
  const gateway = createToolGateway({ sources: [custom] });
  const ask = (name: string) =>
    gateway.invoke(ctx, {
      toolUseId: `tu_${name}`,
      name,
      input: { why: "The person asked for the spring campaign to be set up in this account today." },
    });
  expect((await ask("meta_ads_list_campaigns")).type).toBe("result");
  expect((await ask("meta_ads_create_campaign")).type).toBe("approval");

  // Reconectar signs in again where it was made: the same connection, its name and its tools.
  expect(await throughComposio(approved, before.id)).toMatchObject({
    id: before.id,
    label: before.label,
    toolPrefix: "meta_ads",
    serverUrl: composioToolkitUrl("metaads"),
  });
});

test("Meta's deauthorize callback drops that account's connections; an unsigned one is nobody", async () => {
  const v = fakeVendors();
  await world(v.http);
  const { connection } = await connect(v.http, "threads");
  const payload = Buffer.from(JSON.stringify({ user_id: "77", algorithm: "HMAC-SHA256" })).toString("base64url");
  const sign = (secret: string) => `${createHmac("sha256", secret).update(payload).digest("base64url")}.${payload}`;
  await expect(handleMetaCallback(deps(v.http), sign("someone-else"))).rejects.toThrow("Not a request");
  expect((await handleMetaCallback(deps(v.http), sign(APPS.threads.clientSecret))).removed).toBe(1);
  const [row] = await f.db
    .select()
    .from(schema.connectorConnections)
    .where(eq(schema.connectorConnections.id, connection.id));
  expect(row?.revokedAt).not.toBeNull();
});

test("TikTok: its client is client_key, no PKCE on the web; each draft upload asks", async () => {
  const v = fakeVendors();
  const ctx = await world(v.http);
  const { authorizeUrl, connection } = await connect(v.http, "tiktok");
  expect(authorizeUrl.searchParams.get("client_key")).toBe("fake-tiktok-key");
  expect(authorizeUrl.searchParams.get("client_id")).toBeNull();
  expect(authorizeUrl.searchParams.get("code_challenge")).toBeNull();
  expect(v.calls.find((c) => c.key === "POST open.tiktokapis.com/v2/oauth/token/")?.body).toMatchObject({
    client_key: "fake-tiktok-key",
    client_secret: "fake-tiktok-secret",
  });
  expect(connection).toMatchObject({ accountLabel: "@acme", accountId: "o1" });
  const why = "The person asked to send the launch video to their TikTok drafts to post tonight.";
  expect((await call(ctx, "tiktok_upload_draft", { file: crypto.randomUUID(), why })).type).toBe("approval");
});
