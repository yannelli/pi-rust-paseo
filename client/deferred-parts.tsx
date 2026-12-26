// Labels, tones, and the mode switch of the deferred manager.
import { Pressable, View } from "react-native";
import { MODE_HELP, modesFor, type DeferredKind, type DeferredMode, type Rule } from "../shared/deferred";
import { Txt, tint, toneColor, useUi, type Tone } from "./ui";

export const KIND_LABELS: Record<DeferredKind, string> = { tools: "Tools", skills: "Skills", context: "Context", sections: "Sections" };
export const KIND_SINGULAR: Record<DeferredKind, string> = { tools: "tool", skills: "skill", context: "context", sections: "section" };
export const KIND_HINTS: Record<DeferredKind, string> = {
  tools: "read, mcp__github__*, mcp__*",
  skills: "commit, release-*, *",
  context: "AGENTS.md, docs/AGENTS.md",
  sections: "mcp_servers",
};
export const MODE_TONES: Record<DeferredMode, Tone> = { on: "success", names: "accent", deferred: "warning", user: "accent", off: "danger" };

export function scopeLabel(rule: Pick<Rule, "scope" | "repo">): string {
  return rule.scope === "repo" ? `repo ${rule.repo}` : rule.scope === "project" ? "workspace" : "global";
}

/** Small segmented control of the modes a kind allows. */
export function ModeSwitch({ kind, value, onChange, disabled }: { kind: DeferredKind; value: DeferredMode; onChange: (mode: DeferredMode) => void; disabled?: boolean }) {
  const { theme } = useUi();
  return (
    <View style={{ flexDirection: "row", borderRadius: 7, padding: 2, gap: 2, backgroundColor: theme.colors.surface0, borderWidth: 1, borderColor: theme.colors.border, opacity: disabled ? 0.55 : 1 }}>
      {modesFor(kind).map((mode) => {
        const active = mode === value;
        const color = toneColor(theme, MODE_TONES[mode]);
        return (
          <Pressable
            key={mode}
            accessibilityRole="radio"
            accessibilityState={{ selected: active, disabled }}
            accessibilityLabel={`${mode}: ${MODE_HELP[mode]}`}
            disabled={disabled || active}
            onPress={() => onChange(mode)}
            style={{ paddingHorizontal: 7, height: 22, justifyContent: "center", borderRadius: 5, backgroundColor: active ? tint(color, mode === "names" || mode === "user" ? 0.55 : 0.22) : "transparent" }}
          >
            <Txt size="xs" weight={active ? "700" : "500"} tone={active ? (mode === "names" || mode === "user" ? "default" : MODE_TONES[mode]) : "muted"}>
              {mode}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}
