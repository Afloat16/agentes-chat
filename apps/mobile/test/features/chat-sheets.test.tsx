import { describe, expect, test } from "bun:test";
import { useState } from "react";
import { act } from "../../../../packages/ui/node_modules/@testing-library/react";
import { openChat, pass } from "../chat";
import { now } from "../native";
import { ENG_ID, GENERAL_ID, on, phone, press, settle, show } from "../render";

const { SheetHostProvider, useSheet } = await import("../../src/features/shared/SheetHost");
const { Sheet } = await import("../../src/ui");

const sheets = () =>
  on()
    .queryAllByRole("dialog")
    .map((el) => el.textContent);

test("another conversation picked: once the sheet is gone, with nothing of the one before in its address", async () => {
  const sheetsThen: number[] = [];
  const params = new Proxy({ channelId: ENG_ID, thread: "t-1", handoff: "h-1", m: "m-1" } as Record<string, string>, {
    set(to, key: string, value: string) {
      sheetsThen.push(sheets().length);
      to[key] = value;
      return true;
    },
  });
  await openChat({ params });
  await press(/See who is here/, { hold: 500 });
  await press("general");
  await pass();
  expect({ ...params }).toEqual({ channelId: GENERAL_ID, thread: "", handoff: "", m: "" });
  expect(new Set(sheetsThen)).toEqual(new Set([0]));
});

describe("a screen's sheets", () => {
  let host: ReturnType<typeof useSheet>;
  function Screen() {
    host = useSheet();
    return null;
  }
  const open = () =>
    show(
      <SheetHostProvider>
        <Screen />
      </SheetHostProvider>,
    );
  /** What a person does, one thing right after another, then what is left on screen. */
  async function after(...steps: (() => void)[]) {
    for (const step of steps) act(step);
    await settle();
    return sheets();
  }

  test("opened while the last one still slides away, the next comes up once that is gone", async () => {
    await open();
    expect(await after(() => host.open("first"))).toEqual(["first"]);
    expect(
      await after(
        () => host.close(),
        () => host.open("second"),
      ),
    ).toEqual(["second"]);
    expect(await after(() => host.push("over it"))).toEqual(["second", "over it"]);
    expect(await after(() => host.back())).toEqual(["second"]);
    expect(await after(() => host.close())).toEqual([]);
  });

  test("closed before it came up, a sheet goes as it lands", async () => {
    await open();
    await after(() => host.open("first"));
    await after(
      () => host.close(),
      () => host.open("second"),
      () => host.close(),
    );
    expect(sheets()).toEqual([]);
  });

  test("the keyboard leaves for a sheet, after the screen under it had its look at it", async () => {
    await open();
    const up: boolean[] = [];
    host.subscribe((opens) => opens && up.push(now.keyboard));
    now.keyboard = true;
    await after(() => host.open("first"));
    expect([up, now.keyboard]).toEqual([[true], false]);
  });

  test("one the phone couldn't show counts as closed: its owner hears it, and it opens the next time", async () => {
    let turn = (_open: boolean) => {};
    const heard: string[] = [];
    function Owner() {
      const [shown, setShown] = useState(false);
      turn = setShown;
      return (
        <Sheet
          open={shown}
          onClose={() => {
            heard.push("closed");
            setShown(false);
          }}
          onGone={() => heard.push("gone")}
        >
          the choices
        </Sheet>
      );
    }
    await show(<Owner />);
    phone.noSheets = true;
    expect(await after(() => turn(true))).toEqual([]);
    expect(heard).toEqual(["closed", "gone"]);
    phone.noSheets = false;
    expect(await after(() => turn(true))).toEqual(["the choices"]);
  });
});
