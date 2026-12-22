import { describe, expect, mock, test } from "bun:test";
import { controls, field, on, press, pressable, show, type, words } from "./render";

const { Pressable, Text, TextInput, View } = await import("react-native");
const { Locked } = await import("../src/ui/Locked");

const pay = mock();
const typed = mock();
const Form = ({ editable = true }: { editable?: boolean }) => (
  <>
    <Pressable accessibilityRole="button" accessibilityLabel="Pay" onPress={pay} />
    <TextInput accessibilityLabel="Amount" editable={editable} onChangeText={typed} />
    <Text>Due today</Text>
  </>
);

describe("a drawn screen gives a test what a finger gets", () => {
  test.each([
    [
      "locked while it saves",
      <Locked key="l" when>
        <Form />
      </Locked>,
      [],
    ],
    [
      "locked but read",
      <Locked key="r" when readable>
        <Form />
      </Locked>,
      ["Pay (off)"],
    ],
    [
      "under a view that takes no touch",
      <View key="v" style={[{ pointerEvents: "none" }]}>
        <Form />
      </View>,
      ["Pay (off)"],
    ],
    [
      "folded away",
      <View key="f" style={[{ display: "none" }]}>
        <Form />
      </View>,
      [],
    ],
  ])("%s, nothing is pressed or typed in", async (_, ui, shown) => {
    pay.mockClear();
    typed.mockClear();
    await show(ui);
    expect(controls()).toEqual(shown);
    expect(pressable("Pay")).toBeNull();
    await expect(press("Pay")).rejects.toThrow("nothing to press is named Pay");
    await expect(type("Amount", "10")).rejects.toThrow("named Amount");
    expect([pay.mock.calls, typed.mock.calls]).toEqual([[], []]);
  });

  test("what is folded away is not on screen", async () => {
    await show(
      <View style={{ display: "none" }}>
        <Form />
      </View>,
    );
    expect(words()).not.toContain("Due today");
    expect(on().queryByText("Due today")).toBeNull();
    expect(() => field("Amount")).toThrow("no field on screen is named Amount");
  });

  test("a field that can't be edited takes no typing, and what isn't locked works", async () => {
    await show(<Form editable={false} />);
    await expect(type("Amount", "10")).rejects.toThrow("the field named Amount is off");
    await show(
      <Locked when={false}>
        <Form />
      </Locked>,
    );
    await type("Amount", "10");
    await press("Pay");
    expect([pay.mock.calls.length, typed.mock.calls]).toEqual([1, [["10"]]]);
  });

  test("a button only said to be off fails by its name: a finger still presses it", async () => {
    const half = (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Pay"
        accessibilityState={{ disabled: true }}
        onPress={pay}
      />
    );
    await expect(show(half)).rejects.toThrow('"Pay" is said to be off and can be pressed');
    await show(<Pressable accessibilityRole="button" accessibilityLabel="Pay" disabled onPress={pay} />);
    expect(controls()).toEqual(["Pay (off)"]);
  });
});

test("what the app takes from the phone and nothing stands in for can be imported, and fails by its name when used", async () => {
  const { File, FileMode } = await import("expo-file-system");
  const { getDocumentAsync } = await import("expo-document-picker");
  for (const [name, use] of [
    ["File", () => new File("a.txt")],
    ["FileMode", () => FileMode.ReadOnly],
    ["getDocumentAsync", () => getDocumentAsync()],
  ] as const)
    expect(use).toThrow(`"${name}" has no stand-in. Add one to apps/mobile/test/native.tsx`);
});
