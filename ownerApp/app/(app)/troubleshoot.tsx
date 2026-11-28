import React, { useCallback, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";

import { BoardCanvas, HoleView, cellStyle, useModuleView } from "../../src/ui/board/Board";
import { AppText, Banner, ErrorState, Header, ListRow, Screen, Skeleton } from "../../src/ui/kit";
import { radius } from "../../src/ui/theme/colors";

/** Test hub for one module: pick the LED test or the sensor test. */
export default function TroubleshootScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ macAddress: string; hardwareId: string; moduleIndex: string }>();
  const { macAddress, hardwareId } = params;
  const view = useModuleView(macAddress, hardwareId);
  const moduleNo = view.module?.index ?? (Number(params.moduleIndex) || 1);

  // Coming back from the layout editor: show the new map.
  const firstFocus = useRef(true);
  const { reload } = view;
  useFocusEffect(
    useCallback(() => {
      if (firstFocus.current) firstFocus.current = false;
      else reload();
    }, [reload])
  );

  const open = (pathname: "/(app)/led-test" | "/(app)/sensor-test") =>
    router.push({ pathname, params: { macAddress, hardwareId, moduleIndex: String(moduleNo) } });

  return (
    <Screen scroll header={<Header title={`Test peg board ${moduleNo}`} onBack={() => router.back()} />}>
      {view.loading && !view.module ? (
        <Skeleton height={240} rounded={radius.lg} />
      ) : view.error ? (
        <ErrorState message={view.error} onRetry={view.reload} />
      ) : (
        <>
          {!view.mapped ? (
            <Banner
              tone="info"
              message="This peg board's holes aren't mapped yet, so the tests show its 12 sensors in order. Map the layout to see them where they sit on the wall."
            />
          ) : null}

          <BoardCanvas cols={view.cols} rows={view.rows} cell={view.cell} others={view.others}>
            {view.holes.map((h) => (
              <View key={h.index} style={cellStyle(h.x, h.y, view.cell, view.holeSize)} pointerEvents="none">
                <HoleView label={String(h.index + 1)} size={view.holeSize} tone={view.mapped ? "default" : "muted"} />
              </View>
            ))}
          </BoardCanvas>

          <AppText variant="overline" tone="muted" style={s.section}>
            Tests
          </AppText>
          <View style={s.group}>
            <ListRow
              icon="bulb"
              title="LED test"
              subtitle="Light each hole one at a time, step through them, or turn them all on."
              onPress={() => open("/(app)/led-test")}
            />
            <ListRow
              icon="radio"
              title="Sensor test"
              subtitle="Live readings from every sensor, shown where each hole sits."
              onPress={() => open("/(app)/sensor-test")}
            />
          </View>

          <AppText variant="overline" tone="muted" style={s.section}>
            Layout
          </AppText>
          <ListRow
            icon="grid"
            title={view.mapped ? "Edit hole layout" : "Map hole layout"}
            subtitle={view.mapped ? `${view.holes.length} holes mapped` : "Place each hole where it is on the wall"}
            onPress={() => router.push({ pathname: "/(app)/edit-layout", params: { macAddress, hardwareId } })}
          />
        </>
      )}
    </Screen>
  );
}

const s = StyleSheet.create({
  section: { marginTop: 24, marginBottom: 10, paddingHorizontal: 4 },
  group: { gap: 10 },
});
