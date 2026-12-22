import { and, eq, isNull, schema } from "@agenteschat/db";
import { isLiveArtifactKind, type LiveFileAccess, readersSee } from "../artifacts";
import { UUID } from "../authority";
import type { CallsDeps } from "./calls";
import { recorderAuth } from "./recordings";

const { artifacts, calls } = schema;

/**
 * The live file an agent shows on a call's stage, for a view with no person of its own (a recording's): that file
 * alone, read-only, while it is there (the stage lets go of it as its agent leaves the file or the call), and only one
 * everyone who reads the call's conversation reads too, since what the view shows ends up there. Null for any other.
 *
 * `lingering`: the view has it open already, and the apps keep a file on the stage a while after its agent left it, so
 * an empty stage doesn't take it away. Another file on the stage does.
 */
export async function callViewFile(
  db: CallsDeps["db"],
  call: typeof calls.$inferSelect,
  fileId: string,
  options: { lingering?: boolean } = {},
): Promise<LiveFileAccess | null> {
  if (!UUID.test(fileId) || call.state !== "live") return null;
  if (call.stageFileId !== fileId && !(options.lingering && call.stageFileId === null)) return null;
  const [artifact] = await db
    .select()
    .from(artifacts)
    .where(and(eq(artifacts.id, fileId), eq(artifacts.orgId, call.orgId), isNull(artifacts.deletedAt)));
  if (!artifact || !isLiveArtifactKind(artifact.kind)) return null;
  if (!(await readersSee(db, [fileId], call.channelId)).has(fileId)) return null;
  return { artifact, kind: artifact.kind, mode: "view" };
}

/** `callViewFile` for a recording's hidden viewer, by its secret (refused as `recorderAuth` refuses one). */
export async function recorderFile(
  deps: Pick<CallsDeps, "db" | "now">,
  token: string,
  fileId: string,
  options: { lingering?: boolean } = {},
) {
  const { recording, call } = await recorderAuth(deps, token);
  return { recording, call, file: await callViewFile(deps.db, call, fileId, options) };
}
