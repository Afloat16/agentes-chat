import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { IconButton, SheetTitle, Text } from "@/ui";
import { addMonths, monthStartOf, monthTitle, pagerMonths } from "./logic";
import { MonthGrid } from "./MonthGrid";

const NONE: ReadonlyMap<string, never[]> = new Map();

/**
 * Any day, picked on a month's grid, inside a sheet: an event's dates, a reminder's day. The arrows page the months a
 * swipe does. `min` and `max`: the first and last day that may be picked.
 */
export function DayPick({
  title,
  value,
  min,
  max,
  onPick,
}: {
  title: string;
  value: Date;
  min?: Date | undefined;
  max?: Date | undefined;
  onPick: (day: Date) => void;
}) {
  const { t, i18n } = useTranslation();
  const [today] = useState(() => new Date());
  const [month, setMonth] = useState(() => monthStartOf(value));
  // Centred on the day it opens on, so a day years away pages like one of this month.
  const [months] = useState(() =>
    pagerMonths(value).filter((m) => (!min || m >= monthStartOf(min)) && (!max || m <= monthStartOf(max))),
  );
  const bounds = useMemo(() => ({ min, max }), [min, max]);
  const at = months.findIndex((m) => m.getTime() === month.getTime());
  const page = useCallback((by: number) => setMonth((m) => addMonths(m, by)), []);
  return (
    <>
      <SheetTitle title={title} />
      <View>
        <View style={styles.head}>
          <Text variant="title3" accessibilityLiveRegion="polite" style={styles.month}>
            {monthTitle(i18n.language, month, today)}
          </Text>
          <IconButton icon="back" label={t("common.previousMonth")} disabled={at <= 0} onPress={() => page(-1)} />
          <IconButton
            icon="right"
            label={t("common.nextMonth")}
            disabled={at >= months.length - 1}
            onPress={() => page(1)}
          />
        </View>
        <MonthGrid
          months={months}
          month={month}
          today={today}
          selected={value}
          kinds={NONE}
          bounds={bounds}
          onMonth={setMonth}
          onDay={onPick}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", paddingLeft: 16 },
  month: { flex: 1 },
});
