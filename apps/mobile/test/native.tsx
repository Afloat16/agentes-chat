/**
 * What the app takes from the phone, as plain HTML a test can read: the stand-ins behind `render.tsx`, which is what a
 * test imports. Each keeps what a person gets (role, name, state, press) and drops how it looks. What the app imports and
 * has no stand-in here throws, named, once a screen uses it: give it one then.
 */
import { mock } from "bun:test";
import { readFileSync } from "node:fs";
import { plugin } from "bun";
import type { ReactNode } from "react";
import * as React from "../../../packages/ui/node_modules/react";
import app from "../package.json";

// biome-ignore lint/suspicious/noExplicitAny: a native component takes whatever the app hands it
type Any = any;
type Props = Record<string, Any>;

// Metro gives the app and the shared packages one copy of each of these (`SINGLETONS`, metro.config.js); here the copy
// is the one React DOM and the web's fakes use.
mock.module("react", () => ({ ...React, default: React }));
const query = await import(Bun.resolveSync("@tanstack/react-query", `${import.meta.dir}/../../web`));
mock.module("@tanstack/react-query", () => ({ ...query }));

// A picture the app carries is only its address.
plugin({
  name: "phone-assets",
  setup(build) {
    build.onLoad({ filter: /apps\/mobile\/assets\/.*\.(png|jpg)$/ }, ({ path }) => ({
      contents: `export default ${JSON.stringify(path)}`,
      loader: "js",
    }));
  },
});

const { createElement: h, useCallback, useEffect, useImperativeHandle, useRef, useState, useSyncExternalStore } = React;

/** The names the app takes from each module, by its own imports: `{ X }`, a default, and each `X.y` of a `* as X`. */
const taken = new Map<string, Set<string>>();
for (const file of new Bun.Glob("{src,app}/**/*.{ts,tsx}").scanSync(`${import.meta.dir}/..`)) {
  const code = readFileSync(`${import.meta.dir}/../${file}`, "utf8");
  for (const [, clause = "", module = ""] of code.matchAll(/^import (?!type )([^;"]+) from "([^"]+)"/gm)) {
    const names = taken.get(module) ?? new Set();
    taken.set(module, names);
    for (const [, name = ""] of clause.replace(/^[^{]*/, "").matchAll(/(?:\{|,)\s*(?!type )(\w+)/g)) names.add(name);
    const all = /^\* as (\w+)/.exec(clause)?.[1];
    if (all) for (const [, name = ""] of code.matchAll(new RegExp(`\\b${all}\\.(\\w+)`, "g"))) names.add(name);
    else if (!clause.startsWith("{")) names.add("default");
  }
}

/** Puts these parts in a module's place. The rest of what the app takes from it can be imported, and throws when used. */
function standIn(module: string, parts: () => Props = () => ({})) {
  const lacking = [...(taken.get(module) ?? [])].map((name) => {
    function fail(): never {
      throw new Error(`${module}: "${name}" has no stand-in. Add one to apps/mobile/test/native.tsx`);
    }
    return [name, new Proxy(fail, { get: (_, key) => (typeof key === "symbol" ? undefined : fail()) })];
  });
  mock.module(module, () => ({ ...Object.fromEntries(lacking), ...parts() }));
}

for (const name of Object.keys(app.dependencies))
  if (/^(expo-|react-native-|@livekit\/react-native)/.test(name)) standIn(name);

/** A stand-in with these parts; asking it for another one throws, named. */
const only = (name: string, parts: Props): Props =>
  new Proxy(parts, {
    get(_, key) {
      if (key in parts || typeof key === "symbol" || key === "then" || key === "toJSON") return parts[key as string];
      throw new Error(`"${name}.${key}" has no stand-in. Add one to apps/mobile/test/native.tsx`);
    },
  });

/** What only draws or moves (a path, an animation's settings): any call or property gives itself back. */
const inert: Any = new Proxy(function inert() {}, {
  get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : key === "then" ? undefined : inert),
  apply: () => inert,
  construct: () => inert,
});
const inertAll = (names: string[]) => Object.fromEntries(names.map((name) => [name, inert]));
const nothing = () => null;
const noop = () => {};

// ---------------------------------------------------------------- what the phone did, for the test to read

/** The screens opened, the links followed, what was copied, shared, said aloud: what left the app, in order. */
export const phone = {
  opened: [] as unknown[],
  links: [] as string[],
  /** A text the system may show in its preview of the copy, or `secret`, one it may not. */
  copied: [] as (string | { secret: string })[],
  /** The system refuses to copy. */
  refusesCopy: false,
  said: [] as string[],
  back: 0,
  /** The window's width: a phone's held upright; a large screen's shows two panes. */
  width: 390,
  /** The screen's address parameters (`useLocalSearchParams`). */
  params: {} as Record<string, string>,
};

interface SystemAlert {
  title: string;
  text?: string | undefined;
  buttons: { text?: string; style?: string; onPress?: (typed?: string) => void }[];
  /** `Alert.prompt`: it takes a line of text, handed to the button pressed. */
  field?: boolean;
}
let alert: SystemAlert | null = null;
const alertChanged = new Set<() => void>();
const setAlert = (next: SystemAlert | null) => {
  alert = next;
  for (const tell of alertChanged) tell();
};

/** The system's alert, over the screen until a button is pressed. */
export function SystemAlerts() {
  const shown = useSyncExternalStore(
    (tell) => {
      alertChanged.add(tell);
      return () => void alertChanged.delete(tell);
    },
    () => alert,
  );
  const typed = useRef("");
  if (!shown) return null;
  const buttons = shown.buttons.length ? shown.buttons : [{ text: "OK" }];
  return (
    <div role="alertdialog" aria-label={shown.title}>
      <p>{shown.text}</p>
      {shown.field ? <input aria-label={shown.title} onChange={(e) => (typed.current = e.target.value)} /> : null}
      {buttons.map((b) => (
        <button
          key={b.text}
          type="button"
          onClick={() => {
            setAlert(null);
            b.onPress?.(shown.field ? typed.current : undefined);
          }}
        >
          {b.text}
        </button>
      ))}
    </div>
  );
}

export function resetPhone() {
  Object.assign(phone, {
    opened: [],
    links: [],
    copied: [],
    refusesCopy: false,
    said: [],
    back: 0,
    width: 390,
    params: {},
  });
  Object.assign(session, { asked: [], answer: null });
  setAlert(null);
}

// ---------------------------------------------------------------- views

const ROLES: Record<string, string> = { header: "heading", image: "img", adjustable: "slider", none: "presentation" };

/** A native view's accessibility as the page's: what a screen reader is told is what a test finds. */
function aria(p: Props): Props {
  const state = { ...p.accessibilityState };
  const role = p.role ?? p.accessibilityRole;
  const style = flatten(p.style);
  return {
    // Not drawn, its state kept: `words`, `field` and Testing Library's queries pass over it.
    ...(style.display === "none" ? { hidden: true, style: { display: "none" } } : {}),
    // No finger reaches it, nor anything in it (`isOff`, render.tsx).
    "data-untouchable": (p.pointerEvents ?? style.pointerEvents) === "none" ? "" : undefined,
    // A mark that loops by itself: "running", or "paused" where it is.
    "data-loops": style.animationName ? style.animationPlayState : undefined,
    role: role && (ROLES[role] ?? role),
    id: p.nativeID ?? p.id,
    "data-testid": p.testID,
    "aria-label": p["aria-label"] ?? p.accessibilityLabel,
    "aria-describedby": undefined,
    "aria-description": p.accessibilityHint,
    "aria-valuetext": p.accessibilityValue?.text,
    "aria-hidden":
      p["aria-hidden"] || p.accessibilityElementsHidden || p.importantForAccessibility === "no-hide-descendants"
        ? true
        : undefined,
    // Kept from a screen reader on both systems: each has its own prop, and `aria-hidden` above takes either.
    "data-unread":
      p["aria-hidden"] || (p.accessibilityElementsHidden && p.importantForAccessibility === "no-hide-descendants")
        ? ""
        : undefined,
    // As React Native says it: the `disabled` prop over the state.
    "aria-disabled": (p.disabled ?? p["aria-disabled"] ?? state.disabled) ? true : undefined,
    "aria-checked": p["aria-checked"] ?? state.checked,
    "aria-selected": p["aria-selected"] ?? state.selected,
    "aria-expanded": p["aria-expanded"] ?? state.expanded,
    "aria-busy": p["aria-busy"] ?? state.busy,
    "aria-live": p.accessibilityLiveRegion === "none" ? undefined : p.accessibilityLiveRegion,
  };
}

const press = () => ({
  nativeEvent: { locationX: 0, locationY: 0, pageX: 0, pageY: 0 },
  stopPropagation: noop,
  preventDefault: noop,
});

const native = (el: HTMLElement | null) =>
  el &&
  Object.assign(el, {
    measure: noop,
    measureInWindow: noop,
    measureLayout: noop,
    setNativeProps: noop,
    scrollToEnd: noop,
    scrollToOffset: noop,
    scrollToIndex: noop,
    scrollResponderScrollTo: noop,
    reportContentInset: noop,
    getScrollableNode: () => el,
    flashScrollIndicators: noop,
  });

function useNative(ref: Any) {
  const own = useRef<HTMLElement | null>(null);
  useImperativeHandle(ref, () => native(own.current) as HTMLElement);
  return own as Any;
}

/** The actions a screen reader offers on an element (`accessibilityActions`): its rotor on iOS. */
export const spokenActions = new WeakMap<Element, { labels: string[]; run: (label: string) => void }>();
function useSpokenActions(own: React.RefObject<Any>, p: Props) {
  useEffect(() => {
    const actions: { name: string; label?: string }[] = p.accessibilityActions ?? [];
    spokenActions.set(own.current, {
      labels: actions.map((a) => a.label ?? a.name),
      run: (label) => {
        const action = actions.find((a) => (a.label ?? a.name) === label);
        if (action && !p.disabled) p.onAccessibilityAction?.({ nativeEvent: { actionName: action.name } });
      },
    });
  });
}

function View({ ref, children, ...p }: Props) {
  const own = useNative(ref);
  useSpokenActions(own, p);
  // A part pressed by a gesture (a toast's Undo) says so to screen readers: their double tap is its press here.
  const activates = p.accessibilityActions?.some((a: { name: string }) => a.name === "activate");
  const activate = () => p.onAccessibilityAction({ nativeEvent: { actionName: "activate" } });
  // Laid out once, as wide as the window: a part that waits to be measured draws then. One that fills its parent is as
  // tall as the window too (so is one that only fills a row's width: `flex` alone doesn't tell them apart); any other has
  // no height, so nothing that measures its own text takes it for a long one.
  useEffect(() => {
    const height = flatten(p.style).flex ? WINDOW.height : 0;
    p.onLayout?.({ nativeEvent: { layout: { x: 0, y: 0, width: WINDOW.width, height } } });
  }, []);
  return (
    // biome-ignore lint: the stand-in of a native view, whose role is the app's own
    <div ref={own} {...aria(p)} onTouchStart={p.onTouchStart} onClick={activates ? activate : undefined}>
      {children}
    </div>
  );
}

function Text({ ref, children, onPress, ...p }: Props) {
  return (
    // biome-ignore lint: the stand-in of a native text, pressable or not
    <span
      ref={useNative(ref)}
      {...aria(p)}
      data-selectable={p.selectable ? "" : undefined}
      onClick={onPress && !p.disabled ? () => onPress(press()) : undefined}
    >
      {children}
    </span>
  );
}

/**
 * The finger's landing, lifting, press and long press, each as the page's own event. Off, none of them runs: that is the
 * `disabled` prop alone, so one only said to be off (`accessibilityState`) throws, named: a finger still presses it.
 */
function Pressable({ ref, children, onPress, onPressIn, onPressOut, onLongPress, ...p }: Props) {
  const own = useNative(ref);
  const saidOff = p["aria-disabled"] ?? p.accessibilityState?.disabled;
  if (saidOff && p.disabled == null && (onPress || onPressIn || onLongPress))
    throw new Error(`"${p["aria-label"] ?? p.accessibilityLabel}" is said to be off and can be pressed: set disabled`);
  const finger = (run?: (e: unknown) => void) => (e: { stopPropagation: () => void }) => {
    e.stopPropagation();
    if (!p.disabled) run?.(press());
  };
  useSpokenActions(own, p);
  return (
    // biome-ignore lint: the stand-in of a native button, whose role is the app's own
    <div
      ref={own}
      {...aria(typeof p.style === "function" ? { ...p, style: p.style({ pressed: false }) } : p)}
      onMouseDown={finger(onPressIn)}
      onMouseUp={finger(onPressOut)}
      onClick={finger(onPress)}
      onContextMenu={finger(onLongPress)}
    >
      {typeof children === "function" ? children({ pressed: false }) : children}
    </div>
  );
}

function TextInput({ ref, value, defaultValue, onChangeText, onSubmitEditing, editable = true, ...p }: Props) {
  const own = useRef<Any>(null);
  useImperativeHandle(ref, () =>
    Object.assign(native(own.current) as object, {
      isFocused: () => own.current === document.activeElement,
      clear: () => onChangeText?.(""),
      setSelection: noop,
    }),
  );
  const shared = {
    ...aria(p),
    ref: own,
    value,
    defaultValue,
    placeholder: p.placeholder,
    maxLength: p.maxLength,
    autoFocus: p.autoFocus,
    disabled: !editable,
    onChange: (e: Any) => onChangeText?.(e.target.value),
    onFocus: () => p.onFocus?.(press()),
    onBlur: () => p.onBlur?.(press()),
    onKeyDown: (e: Any) => {
      if (e.key === "Enter") onSubmitEditing?.({ nativeEvent: { text: e.target.value } });
    },
  };
  return p.multiline ? <textarea {...shared} /> : <input type={p.secureTextEntry ? "password" : "text"} {...shared} />;
}

function ScrollView({ children, refreshControl, stickyHeaderIndices: _s, ...p }: Props) {
  return (
    <View {...p}>
      {refreshControl}
      {children}
    </View>
  );
}

const part = (value: Any) => (typeof value === "function" ? h(value) : (value ?? null));

function FlatList({ data, renderItem, keyExtractor, ItemSeparatorComponent: _i, ...p }: Props) {
  const items: unknown[] = [...(data ?? [])];
  return (
    <ScrollView {...p}>
      {part(p.ListHeaderComponent)}
      {items.length === 0 ? part(p.ListEmptyComponent) : null}
      {items.map((item, index) => (
        <React.Fragment key={keyExtractor?.(item, index) ?? (item as Props).key ?? index}>
          {renderItem({ item, index, separators: {}, extraData: p.extraData })}
        </React.Fragment>
      ))}
      {part(p.ListFooterComponent)}
    </ScrollView>
  );
}

const flatten = (style: Any): Props =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style && typeof style === "object" ? style : {};

/** Less motion is asked of the phone, so nothing plays in a test unless it says otherwise. */
export const motion = { less: true };
/** A pull down the list on screen, which asks for it again. */
let refresh: (() => void) | null = null;
export const pullDown = () => {
  if (!refresh) throw new Error("nothing on screen reads its list again on a pull");
  refresh();
};

const WINDOW = {
  get width() {
    return phone.width;
  },
  height: 844,
  scale: 3,
  fontScale: 1,
};
const listener = () => ({ remove: noop });

standIn("react-native", () => ({
  View,
  Text,
  Pressable,
  TextInput,
  ScrollView,
  FlatList,
  KeyboardAvoidingView: View,
  RefreshControl: ({ onRefresh }: Props) => {
    useEffect(() => {
      refresh = onRefresh;
      return () => {
        refresh = null;
      };
    });
    return null;
  },
  ActivityIndicator: (p: Props) => <div {...aria(p)} role="progressbar" />,
  Image: (p: Props) => <div {...aria(p)} role={p.accessibilityLabel ? "img" : undefined} />,
  Modal: ({ visible = true, children, ...p }: Props) =>
    visible ? (
      <div {...aria(p)} role="dialog">
        {children}
      </div>
    ) : null,
  StyleSheet: only("StyleSheet", {
    create: (styles: unknown) => styles,
    flatten,
    hairlineWidth: 0.33,
    absoluteFill: {},
  }),
  Platform: only("Platform", {
    OS: "ios",
    Version: "26.0",
    isPad: false,
    isTV: false,
    constants: {},
    select: (o: Props) => (o.ios !== undefined ? o.ios : (o.native ?? o.default)),
  }),
  Alert: {
    alert: (title: string, text?: string, buttons: SystemAlert["buttons"] = []) => setAlert({ title, text, buttons }),
    prompt: (title: string, text?: string, buttons: SystemAlert["buttons"] = []) =>
      setAlert({ title, text, buttons, field: true }),
  },
  Linking: only("Linking", {
    openURL: async (url: string) => void phone.links.push(url),
    openSettings: async () => void phone.links.push("settings"),
    getInitialURL: async () => null,
    addEventListener: listener,
  }),
  Share: { share: async (what: unknown) => void phone.opened.push(what) },
  // Closing it leaves the field it was open on.
  Keyboard: only("Keyboard", {
    dismiss: () => (document.activeElement as HTMLElement | null)?.blur(),
    addListener: listener,
    isVisible: () => false,
  }),
  AppState: { currentState: "active", addEventListener: listener },
  AccessibilityInfo: only("AccessibilityInfo", {
    announceForAccessibility: (text: string) => void phone.said.push(text),
    isReduceMotionEnabled: async () => motion.less,
    isScreenReaderEnabled: async () => false,
    isReduceTransparencyEnabled: async () => false,
    isDarkerSystemColorsEnabled: async () => false,
    getRecommendedTimeoutMillis: async (ms: number) => ms,
    addEventListener: listener,
    sendAccessibilityEvent: noop,
  }),
  BackHandler: { addEventListener: listener, exitApp: noop },
  Dimensions: only("Dimensions", { get: () => WINDOW, addEventListener: listener }),
  PixelRatio: only("PixelRatio", {
    get: () => 3,
    roundToNearestPixel: (n: number) => n,
  }),
  Appearance: { getColorScheme: () => "light", setColorScheme: noop, addChangeListener: listener },
  I18nManager: { isRTL: false },
  useWindowDimensions: () => WINDOW,
  useColorScheme: () => "light",
  processColor: (c: unknown) => c,
}));

// ---------------------------------------------------------------- navigation

/** What holds a screen with something not saved (`usePreventRemove`): it is asked before the screen is left. */
let holds: ((leaving: { repeat: () => void }) => void) | null = null;
const leaving = (go: () => void) => (holds ? holds({ repeat: go }) : go());

type Href = string | { pathname: string; params?: Record<string, string> };
/** What `Stacked` holds over its first screen. */
let stack: ((move: (over: Href[]) => Href[]) => void) | null = null;
const open = (to: Href, under: (over: Href[]) => Href[]) => {
  phone.opened.push(to);
  stack?.((over) => [...under(over), to]);
};
/** Back, by the bar's button or the edge's swipe. */
export const back = (screens = 1) =>
  leaving(() => {
    phone.back++;
    stack?.((over) => over.slice(0, -screens));
  });

/** A screen in `Stacked`: whether it is the one on top, and its own address parameters. */
const Placed = React.createContext<{ top: boolean; params?: Record<string, string> | undefined } | null>(null);
const useOnTop = () => React.useContext(Placed)?.top ?? true;
const useParams = () => React.useContext(Placed)?.params ?? phone.params;
/**
 * A flow's screens as the phone stacks them: what one pushes covers it, its state kept, and back uncovers it. `screens`:
 * each by its route's path; one that isn't there is only told (`phone.opened`).
 */
export function Stacked({ first, screens }: { first: ReactNode; screens: Record<string, React.ComponentType> }) {
  const [over, setOver] = useState<Href[]>([]);
  useEffect(() => {
    stack = setOver;
    return () => {
      stack = null;
    };
  }, []);
  const path = (to: Href) => (typeof to === "string" ? (to.split("?")[0] ?? to) : to.pathname);
  const drawn = over.filter((to) => screens[path(to)]);
  return [null, ...drawn].map((to, i) => (
    <Placed key={to ? `${i} ${path(to)}` : "first"} value={{ top: i === drawn.length, params: paramsOf(to) }}>
      <div hidden={i < drawn.length}>{to ? h(screens[path(to)] as React.ComponentType) : first}</div>
    </Placed>
  ));
}
const paramsOf = (to: Href | null) => (to && typeof to === "object" ? to.params : undefined);

const router = only("router", {
  push: (to: Href) => open(to, (over) => over),
  navigate: (to: Href) => open(to, (over) => over),
  replace: (to: Href) => leaving(() => open(to, (over) => over.slice(0, -1))),
  dismissTo: (to: Href) => open(to, () => []),
  back,
  dismiss: (screens = 1) => back(screens),
  dismissAll: () => back(),
  canGoBack: () => true,
  canDismiss: () => true,
  setParams: (params: Record<string, string>) => void Object.assign(phone.params, params),
});

/** The system's menu: its choices are there once its button is pressed, until one is picked. */
function Menu({ name, disabled, children }: { name: string; disabled?: boolean | undefined; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={name} aria-haspopup="menu" disabled={disabled} onClick={() => setOpen(!open)} />
      {open ? (
        // biome-ignore lint: a pick, on any choice in it, closes the menu
        <div role="menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      ) : null}
    </>
  );
}

interface BarItem {
  type: string;
  title?: string;
  label?: string;
  subtitle?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  onPress?: () => void;
  element?: ReactNode;
  menu?: { items: BarItem[] };
  items?: BarItem[];
}
function BarItems({ items, role }: { items: BarItem[]; role?: string }) {
  return items.map((item, i) => {
    const name = item.accessibilityLabel || item.title || item.label || "";
    const key = `${i} ${name}`;
    if (item.type === "custom") return <React.Fragment key={key}>{item.element}</React.Fragment>;
    if (item.items) return <BarItems key={key} items={item.items} {...(role ? { role } : {})} />;
    if (item.menu)
      return (
        <Menu key={key} name={name} disabled={item.disabled}>
          <BarItems items={item.menu.items} role="menuitem" />
        </Menu>
      );
    return (
      <button key={key} type="button" role={role} disabled={item.disabled} onClick={() => item.onPress?.()}>
        {name}
        {item.subtitle}
      </button>
    );
  });
}
/** A screen's native bar: its title a heading, its items buttons and menus. */
function Bar({ options: o = {} }: { options?: Props }) {
  const slot = (render: Any) => (typeof render === "function" ? render({}) : null);
  return (
    <div data-bar="">
      {slot(o.headerLeft)}
      <BarItems items={o.unstable_headerLeftItems?.({}) ?? []} />
      {o.headerTitle && typeof o.headerTitle === "function" ? slot(o.headerTitle) : o.title ? <h1>{o.title}</h1> : null}
      {slot(o.headerRight)}
      <BarItems items={o.unstable_headerRightItems?.({}) ?? []} />
    </div>
  );
}
const inContext = (name: string) => Object.assign(React.createContext<Any>(undefined), { displayName: name });
let setBar: (options: Props) => void = noop;
/** The bar a screen sets through `navigation.setOptions`. */
export function ScreenBar() {
  const [options, set] = useState<Props>({});
  useEffect(() => {
    setBar = (next) => set((now) => ({ ...now, ...next }));
    return () => {
      setBar = noop;
    };
  }, []);
  return Object.keys(options).length ? (
    <>
      <Bar options={options} />
      {typeof options.header === "object" ? options.header : null}
    </>
  ) : null;
}
const navigation = only("navigation", {
  setOptions: (options: Props) => queueMicrotask(() => setBar(options)),
  addListener: () => noop,
  dispatch: noop,
  goBack: router.back,
  getParent: () => undefined,
  getState: () => ({ routes: [], index: 0 }),
  isFocused: () => true,
  canGoBack: () => true,
});
standIn("expo-router", () => ({
  router,
  useRouter: () => router,
  useLocalSearchParams: useParams,
  useGlobalSearchParams: useParams,
  usePathname: () => "/",
  useSegments: () => [],
  useRoute: () => ({ key: "screen", name: "screen", params: phone.params }),
  useNavigation: () => navigation,
  useRootNavigationState: () => ({ routes: [], index: 0 }),
  useIsFocused: useOnTop,
  useIsPreview: () => false,
  useFocusEffect: (effect: () => (() => void) | undefined) => useEffect(effect, [effect]),
  usePreventRemove: (on: boolean, ask: NonNullable<typeof holds>) => {
    const top = useOnTop();
    useEffect(() => {
      if (!on || !top) return;
      holds = ask;
      return () => {
        holds = null;
      };
    });
  },
  Redirect: ({ href }: Props) => {
    useEffect(() => router.replace(href), [href]);
    return null;
  },
  // Its press is its row's own; its menu's actions are the row's `accessibilityActions` too.
  Link: Object.assign(({ children }: Props) => <>{children}</>, {
    Trigger: ({ children }: Props) => <>{children}</>,
    Preview: nothing,
    Menu: nothing,
    MenuAction: nothing,
  }),
  Stack: Object.assign(({ children }: Props) => <>{children}</>, { Screen: Bar }),
  ThemeProvider: ({ children }: Props) => <>{children}</>,
  DarkTheme: { colors: {} },
  DefaultTheme: { colors: {} },
}));
standIn("expo-router/react-navigation", () => ({
  useHeaderHeight: () => 0,
  HeaderHeightContext: inContext("HeaderHeight"),
  NavigationContext: inContext("Navigation"),
  NavigationRouteContext: inContext("NavigationRoute"),
}));
standIn("expo-router/build/link/preview/native", () => ({
  NativeLinkPreview: View,
  NativeLinkPreviewContent: nothing,
  NativeLinkPreviewAction: nothing,
}));

/** SwiftUI's views (iOS), as far as a menu of actions and a bar button need them. */
const MODIFIERS = ["accessibilityLabel", "disabled", "onTapGesture"];
const LOOKS = ["accessibilityAddTraits", "accessibilityRemoveTraits", "background", "buttonStyle", "contentShape"];
const LOOKS_MORE = ["font", "foregroundStyle", "frame", "glassEffect", "imageScale", "menuIndicator", "menuStyle"];
standIn("@expo/ui/swift-ui/modifiers", () => ({
  ...Object.fromEntries(MODIFIERS.map((name) => [name, (value: unknown) => ({ [name]: value })])),
  ...Object.fromEntries([...LOOKS, ...LOOKS_MORE, "opacity"].map((name) => [name, () => ({})])),
  shapes: inert,
}));
const modified = (p: Props): Props => Object.assign({}, ...(p.modifiers ?? []));
standIn("@expo/ui/swift-ui", () => ({
  Host: View,
  HStack: View,
  VStack: View,
  Section: View,
  Label: View,
  Text,
  Spacer: nothing,
  Image: (p: Props) => {
    const { accessibilityLabel, onTapGesture } = modified(p);
    return accessibilityLabel ? (
      <button type="button" aria-label={accessibilityLabel} disabled={!onTapGesture} onClick={() => onTapGesture()} />
    ) : null;
  },
  Button: (p: Props) => (
    <button
      type="button"
      aria-label={modified(p).accessibilityLabel ?? p.label}
      disabled={modified(p).disabled}
      onClick={() => p.onPress?.()}
    >
      {p.label}
      {p.children}
    </button>
  ),
  Menu: (p: Props) => <Menu name={modified(p).accessibilityLabel}>{p.children}</Menu>,
}));

/** A native sheet: on screen between `present` and `dismiss`, or from its start with `initialDetentIndex`. */
class TrueSheet extends React.Component<Props, { up: boolean }> {
  override state = { up: false };
  override componentDidMount() {
    if (this.props.initialDetentIndex >= 0) void this.present();
  }
  present = async () => {
    this.setState({ up: true }, () => this.props.onDidPresent?.({ nativeEvent: {} }));
  };
  resize = async () => {};
  dismiss = async () => {
    this.setState({ up: false }, () => {
      this.props.onWillDismiss?.({ nativeEvent: {} });
      this.props.onDidDismiss?.({ nativeEvent: {} });
    });
  };
  override render() {
    if (!this.state.up) return null;
    return (
      <div role="dialog">
        {part(this.props.header)}
        {this.props.children}
        {part(this.props.footer)}
      </div>
    );
  }
}
standIn("@lodev09/react-native-true-sheet", () => ({
  TrueSheet,
  TrueSheetOverlay: ({ children }: Props) => <>{children}</>,
}));
standIn("@lodev09/react-native-true-sheet/navigation/expo-router", () => ({
  useTrueSheetNavigation: () => navigation,
}));

// ---------------------------------------------------------------- movement: everything stands where it ends

const shared = (start: unknown) => {
  const box = {
    value: start,
    get: () => box.value,
    set: (next: unknown) => {
      box.value = typeof next === "function" ? next(box.value) : next;
    },
    modify: noop,
    addListener: noop,
    removeListener: noop,
  };
  return box;
};
const useShared = (start: unknown) => useState(() => shared(start))[0];
/** An animation is where it ends, and says it finished. */
const ends = (to: unknown, _how?: unknown, done?: (finished: boolean) => void) => {
  if (typeof _how === "function") _how(true);
  else done?.(true);
  return to;
};
/** An animated part is its own plain one. */
const Animated = { View, Text, ScrollView, FlatList, Image: nothing, createAnimatedComponent: (c: unknown) => c };
standIn("react-native-reanimated", () => ({
  default: Animated,
  ...Animated,
  useSharedValue: useShared,
  makeMutable: shared,
  useDerivedValue: (compute: () => unknown) => ({
    get value() {
      return compute();
    },
    get: () => compute(),
  }),
  useAnimatedStyle: () => ({}),
  useAnimatedProps: () => ({}),
  useAnimatedRef: () => useRef(null),
  useAnimatedReaction: noop,
  useAnimatedScrollHandler: () => noop,
  useEvent: () => noop,
  useFrameCallback: () => ({ setActive: noop, isActive: false }),
  useScrollOffset: () => useShared(0),
  useReducedMotion: () => motion.less,
  LayoutAnimationConfig: ({ children }: Props) => <>{children}</>,
  withTiming: ends,
  withSpring: ends,
  withDecay: () => 0,
  withDelay: (_ms: number, to: unknown) => to,
  withSequence: (...to: unknown[]) => to.at(-1),
  withRepeat: (to: unknown) => to,
  cancelAnimation: noop,
  scrollTo: noop,
  setNativeProps: noop,
  measure: () => null,
  interpolate: () => 0,
  interpolateColor: () => "transparent",
  runOnJS: (f: unknown) => f,
  cubicBezier: () => "ease",
  css: { create: (styles: unknown) => styles, keyframes: (frames: unknown) => frames },
  Extrapolation: { CLAMP: "clamp" },
  ReduceMotion: { Never: "never", System: "system", Always: "always" },
  ...inertAll(["Easing", "FadeIn", "FadeOut", "FadeInUp", "FadeInDown", "FadeInRight", "FadeOutRight", "FadeOutUp"]),
  ...inertAll(["LinearTransition", "SlideInDown", "SlideOutDown", "Keyframe"]),
}));
standIn("react-native-worklets", () => ({
  scheduleOnRN: (f: (...args: unknown[]) => void, ...args: unknown[]) => f(...args),
  scheduleOnUI: (f: (...args: unknown[]) => void, ...args: unknown[]) => f(...args),
}));

const gesture = () => ({});
standIn("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: Props) => <>{children}</>,
  GestureHandlerRootView: View,
  ScrollView,
  Gesture: inert,
  usePanGesture: gesture,
  useTapGesture: gesture,
  useLongPressGesture: gesture,
  usePinchGesture: gesture,
  useManualGesture: gesture,
  useExclusiveGestures: gesture,
  useSimultaneousGestures: gesture,
  useCompetingGestures: gesture,
  GestureStateManager: inert,
}));
standIn("react-native-gesture-handler/ReanimatedSwipeable", () => ({
  default: ({ children, renderLeftActions, renderRightActions }: Props) => (
    <div>
      {renderLeftActions?.(shared(0), shared(0), { close: noop })}
      {children}
      {renderRightActions?.(shared(0), shared(0), { close: noop })}
    </div>
  ),
  SwipeDirection: { LEFT: "left", RIGHT: "right" },
}));

// ---------------------------------------------------------------- drawings: nothing to read in them

const SKIA = ["Path", "Group", "Picture", "Rect", "Fill", "LinearGradient", "Shader", "Image", "DashPathEffect"];
const SKIA_MORE = ["RoundedRect", "Mask", "Circle", "Blur", "Line", "SweepGradient", "ImageShader"];
const SKIA_VALUES = ["Skia", "createPicture", "vec", "rect", "rrect", "ImageFormat", "FilterMode", "MipmapMode"];
const SKIA_ENUMS = [
  "PaintStyle",
  "ClipOp",
  "TileMode",
  "AlphaType",
  "ColorType",
  "StrokeCap",
  "StrokeJoin",
  "BlendMode",
];
standIn("@shopify/react-native-skia", () => ({
  Canvas: nothing,
  ...Object.fromEntries([...SKIA, ...SKIA_MORE].map((name) => [name, nothing])),
  ...inertAll([...SKIA_VALUES, ...SKIA_ENUMS, "makeImageFromView", "usePathValue"]),
}));
const SVG = ["Path", "Rect", "G", "Defs", "Circle", "ClipPath", "Line", "Ellipse", "Polygon", "LinearGradient", "Stop"];
standIn("react-native-svg", () => ({
  default: nothing,
  Svg: nothing,
  SvgXml: nothing,
  ...Object.fromEntries(SVG.map((name) => [name, nothing])),
}));
/** `data-picture`: what it loads and how, as no one reads it on the screen. */
const picture = ({ source, cachePolicy, recyclingKey, transition, ...p }: Props) => (
  <div
    {...aria(p)}
    role={p.accessibilityLabel ? "img" : undefined}
    data-picture={JSON.stringify({ source, cachePolicy, recyclingKey, transition })}
  />
);
standIn("expo-image", () => ({
  Image: Object.assign(picture, {
    prefetch: async () => true,
    clearMemoryCache: noop,
    getCachePathAsync: async () => null,
  }),
  useImage: () => null,
}));
standIn("expo-linear-gradient", () => ({ LinearGradient: View }));
standIn("expo-blur", () => ({ BlurView: View }));
standIn("expo-glass-effect", () => ({ GlassView: View, isLiquidGlassAvailable: () => true }));

// ---------------------------------------------------------------- the window and the keyboard

standIn("react-native-safe-area-context", () => ({
  SafeAreaProvider: View,
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  useSafeAreaFrame: () => ({ x: 0, y: 0, width: WINDOW.width, height: WINDOW.height }),
}));
/** The keyboard's Next, and ‹ › of the bar over it: the field after the one being typed in. */
const nextField = () => {
  const fields = [...document.querySelectorAll<HTMLElement>("input, textarea")];
  fields[fields.indexOf(document.activeElement as HTMLElement) + 1]?.focus();
};
standIn("react-native-keyboard-controller", () => ({
  KeyboardProvider: ({ children }: Props) => <>{children}</>,
  KeyboardAwareScrollView: ScrollView,
  KeyboardAvoidingView: View,
  KeyboardStickyView: View,
  KeyboardGestureArea: View,
  // The system's bar over the keyboard (‹ ›, Done): whether the screen has it.
  KeyboardToolbar: Object.assign(() => <div role="toolbar" />, { Prev: nothing, Next: nothing, Done: nothing }),
  OverKeyboardView: ({ visible, children }: Props) => (visible ? children : null),
  KeyboardController: { dismiss: async () => {}, setFocusTo: nextField, isVisible: () => false, preload: noop },
  KeyboardEvents: { addListener: listener },
  useKeyboardHandler: noop,
  useKeyboardState: () => false,
  useKeyboardContext: () => ({ enabled: true, setEnabled: noop }),
  useReanimatedKeyboardAnimation: () => ({ height: shared(0), progress: shared(0) }),
}));
standIn("react-native-screens/experimental", () => ({ ScrollToTopGuard: View }));

// ---------------------------------------------------------------- the phone's own services

standIn("expo", () => ({
  requireOptionalNativeModule: () => null,
  requireNativeView: () => View,
  useEventListener: noop,
}));
standIn("expo-constants", () => ({ default: { expoConfig: { version: "1.0.0", extra: {} }, platform: {} } }));
standIn("expo-localization", () => ({ getLocales: () => [{ languageTag: "en" }] }));
standIn("expo-system-ui", () => ({ setBackgroundColorAsync: async () => {} }));
standIn("expo-haptics", () => ({
  ImpactFeedbackStyle: {},
  NotificationFeedbackType: {},
  AndroidHaptics: {},
  impactAsync: async () => {},
  selectionAsync: async () => {},
  notificationAsync: async () => {},
  performAndroidHapticsAsync: async () => {},
}));
standIn("expo-clipboard", () => ({
  setStringAsync: async (text: string, options?: { android?: { isSensitive?: boolean } }) => {
    if (phone.refusesCopy) return false;
    phone.copied.push(options?.android?.isSensitive ? { secret: text } : text);
    return true;
  },
}));
const openBrowserAsync = async (url: string) => {
  phone.links.push(url);
  return { type: "cancel" };
};
standIn("expo-web-browser", () => ({
  openBrowserAsync,
  openAuthSessionAsync: openBrowserAsync,
  dismissBrowser: noop,
  WebBrowserPresentationStyle: {},
}));
standIn("expo-crypto", () => ({
  randomUUID: () => crypto.randomUUID(),
  getRandomBytes: (n: number) => crypto.getRandomValues(new Uint8Array(n)),
  getRandomValues: (a: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(a),
}));
standIn("expo-status-bar", () => ({ StatusBar: () => null }));
standIn("expo-system-ui", () => ({ setBackgroundColorAsync: async () => undefined }));
standIn("expo-network", () => ({
  useNetworkState: () => ({ isConnected: true, isInternetReachable: true }),
  addNetworkStateListener: listener,
  getNetworkStateAsync: async () => ({ isConnected: true, isInternetReachable: true }),
}));
const kept = new Map<string, string>();
standIn("expo-secure-store", () => ({
  getItem: (key: string) => kept.get(key) ?? null,
  setItem: (key: string, value: string) => void kept.set(key, value),
  getItemAsync: async (key: string) => kept.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void kept.set(key, value),
  deleteItemAsync: async (key: string) => void kept.delete(key),
}));
type Refusal = { status: number; code?: string } | null;
/**
 * Signed in as the made-up workspace's person (`render.tsx` says who), each server's cookie by its address (`cookies`).
 * Another person is there once the app reads its session again (`read`: a session that came by itself). `asked`: what
 * the app asked of the sign-in's server, and `answer`, its refusal of one (null: done).
 */
export const session = {
  user: null as { id: string; name: string; email: string } | null,
  cookies: {} as Record<string, string | Promise<string>>,
  asked: [] as [what: string, input: unknown][],
  answer: null as ((what: string) => Refusal | Promise<Refusal>) | null,
  read: async () => {},
};
const signInRequest = (what: string) => async (input: unknown) => {
  session.asked.push([what, input]);
  const error = (await session.answer?.(what)) ?? null;
  return { data: error ? null : {}, error };
};
standIn("expo-apple-authentication", () => ({ isAvailableAsync: async () => false }));
standIn("@better-auth/expo/client", () => ({ expoClient: nothing }));
standIn("better-auth/react", () => ({
  createAuthClient: ({ baseURL }: { baseURL: string }) =>
    only("authClient", {
      useSession: () => {
        const [, setReads] = useState(0);
        const refetch = useCallback(async () => setReads((n) => n + 1), []);
        session.read = refetch;
        return { data: session.user && { user: session.user }, isPending: false, refetch };
      },
      $store: { listen: noop },
      $fetch: (path: string, { body }: { body: unknown }) => signInRequest(path)(body),
      getCookie: () => session.cookies[baseURL] ?? "",
      signOut: async () => {},
      signIn: only("authClient.signIn", {
        email: signInRequest("signIn"),
        social: signInRequest("signIn.social"),
      }),
      getSession: async () => ({ data: session.user && { user: session.user } }),
      signUp: only("authClient.signUp", { email: signInRequest("signUp") }),
      requestPasswordReset: signInRequest("requestPasswordReset"),
      resetPassword: signInRequest("resetPassword"),
    }),
}));

standIn("@legendapp/list/react-native", () => ({ useSyncLayout: () => noop }));
/**
 * A conversation's list: every row drawn, at its end (`gap` points short of it when a test says so). `moves`: where it
 * was sent, in order. `props`: what the screen handed it, for a test to scroll it (`onStartReached`).
 */
export const chatList = { gap: 0, ready: true, moves: [] as Props[], props: {} as Props };
function LegendList({ ref, refScrollView: _s, ...props }: Props) {
  chatList.props = props;
  const indexByKey = (key: string) => {
    const at = chatList.props.data.findIndex((row: unknown, i: number) => props.keyExtractor(row, i) === key);
    return at < 0 ? undefined : at;
  };
  const move = (to: string) => async (how: Props) => void chatList.moves.push({ to, ...how });
  useImperativeHandle(ref, () =>
    only("the list", {
      getState: () =>
        only("the list's state", {
          distanceFromEnd: chatList.gap,
          isAtEnd: chatList.gap === 0,
          isFollowingEnd: chatList.gap === 0,
          scroll: 0,
          scrollLength: WINDOW.height,
          start: 0,
          end: chatList.props.data.length - 1,
          indexByKey,
          positionByKey: () => 0,
          sizeAtIndex: () => 72,
          listen: () => noop,
        }),
      scrollToEnd: move("end"),
      scrollToIndex: move("index"),
      scrollToOffset: move("offset"),
      anchorVisibleContent: () => null,
      reportContentInset: noop,
    }),
  );
  useEffect(() => void (chatList.ready && props.onReady?.()), []);
  return <FlatList {...props} />;
}
standIn("@legendapp/list/keyboard", () => ({ KeyboardAwareLegendList: LegendList }));

standIn("expo-router/native-tabs", () => ({ NativeTabs: ({ children }: Props) => <>{children}</> }));
/** A permission the person was never asked for. */
const unasked = async () => ({ status: "undetermined", granted: false, canAskAgain: true });
standIn("expo-audio", () => ({
  RecordingPresets: { HIGH_QUALITY: {} },
  getRecordingPermissionsAsync: unasked,
}));
standIn("expo-notifications", () => ({
  setNotificationHandler: noop,
  addNotificationResponseReceivedListener: listener,
  addPushTokenListener: listener,
  setBadgeCountAsync: async () => true,
  getPermissionsAsync: unasked,
}));
