import { expect, test } from "bun:test";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { controls, press, show } from "../render";

const { MenuHost } = await import("../../src/features/menu/MenuHost");
const { useMenu } = await import("../../src/features/menu/control");
const { BarContext, createBarControl } = await import("../../src/features/tabs/control");

test("a notice that opens another place, or a link to the search, comes whole over the open menu", async () => {
  // Any of the four places opens it from its own title.
  for (const from of ["chats", "agents"] as const)
    for (const comes of ["place", "search"] as const) {
      const bar = createBarControl();
      bar.arrive(from);
      function Title() {
        const menu = useMenu();
        return <button type="button" aria-label={`${from} ${comes}`} onClick={menu?.open} />;
      }
      await show(
        <BarContext.Provider value={bar}>
          <MenuHost>
            <Title />
          </MenuHost>
        </BarContext.Provider>,
      );
      await press(`${from} ${comes}`);
      expect(controls()).toContain("Close menu");
      await act(async () => (comes === "place" ? bar.arrive("activity") : bar.land()));
      expect(controls()).not.toContain("Close menu");
    }
});
