import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");

test("photos and workspace marks load through expo-image, cached, with no fade", () => {
  for (const file of ["agent/PersonAvatar.tsx", "features/shared/OrgAvatar.tsx"]) {
    const face = src(file);
    for (const piece of [
      'import { Image } from "expo-image";',
      'cachePolicy="memory-disk"',
      "recyclingKey=",
      "transition={0}",
    ])
      expect({ file, piece, there: face.includes(piece) }).toEqual({ file, piece, there: true });
    expect({ file, rn: /import \{[^}]*\bImage\b[^}]*\} from "react-native"/.test(face) }).toEqual({
      file,
      rn: false,
    });
  }
  // The backend's photos still go with the session's headers, asked once the session's cookie is known (a launch reads
  // it a moment after its first screen).
  const avatar = src("features/shared/OrgAvatar.tsx");
  expect(avatar).toContain("const cookie = useSessionCookie(on);");
  expect(avatar).toContain('photoSource(logo, serverOf(on), appHeaders(cookie ?? ""))');
});
