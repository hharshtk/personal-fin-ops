import type { Insight } from "@myfinancespace/core/insights";
import { space, type } from "@myfinancespace/tokens";
import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { StyleSheet, View } from "react-native";
import { recordHref } from "@/links";
import { type ColorToken, usePalette } from "@/theme";
import { AppText } from "./AppText";
import { Row, RowLink } from "./Section";

const SEVERITY: Record<string, { icon: SymbolViewProps["name"]; color: ColorToken; label: string }> = {
  critical: { icon: { ios: "exclamationmark.circle.fill", android: "error" }, color: "red", label: "Critical" },
  warning: { icon: { ios: "exclamationmark.triangle.fill", android: "warning" }, color: "amber", label: "Warning" },
  info: { icon: { ios: "info.circle", android: "info" }, color: "ink3", label: "For your information" },
  opportunity: { icon: { ios: "lightbulb", android: "lightbulb" }, color: "green", label: "Opportunity" },
  positive: { icon: { ios: "checkmark.circle", android: "check_circle" }, color: "green", label: "Good news" },
};

/** One insight from the core's attention layer: the same list, order and wording as the web. */
export function InsightRow({ insight, first }: { insight: Insight; first: boolean }) {
  const palette = usePalette();
  // Severities can grow (Article 5), so an unknown one reads as information.
  const severity = SEVERITY[insight.severity] ?? SEVERITY.info;
  const ref = insight.refs[0];
  return (
    <Row first={first}>
      <RowLink href={ref ? recordHref(ref) : null} chevron={Boolean(ref)}>
        <SymbolView name={severity.icon} size={type.xl.size} tintColor={palette[severity.color]} accessibilityLabel={severity.label} />
        <View style={styles.text}>
          <AppText weight="600">{insight.headline}</AppText>
          {insight.evidence[0] ? (
            <AppText size="base" color="ink2">
              {insight.evidence[0]}
            </AppText>
          ) : null}
        </View>
      </RowLink>
    </Row>
  );
}

const styles = StyleSheet.create({ text: { flex: 1, gap: space[1] } });
