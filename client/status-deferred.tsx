// The deferred line of the status popover: what the session's last prompt kept out of the prompt.
import type { ReactNode } from "react";
import type { LiveSession } from "../shared/deferred";
import { Badge, Row, Stack, Txt } from "./ui";

export function DeferredStatus({ state, title }: { state: LiveSession; title: ReactNode }) {
  const out = state.items.length + state.off.length + state.user.length;
  if (!state.prompted || (!out && !state.loaded.length)) return null;
  const tokens = state.tokensKeptOut >= 1000 ? `${(state.tokensKeptOut / 1000).toFixed(1)}k` : String(state.tokensKeptOut);
  return (
    <Stack gap={6}>
      {title}
      <Txt size="xs" tone="muted">
        {`${out} item${out === 1 ? "" : "s"} out of the prompt, about ${tokens} tokens${state.auto ? ", some by auto" : ""}.`}
      </Txt>
      {state.loaded.length ? (
        <Row gap={4} wrap>
          <Txt size="xs" tone="muted">
            Loaded by the model
          </Txt>
          {state.loaded.slice(0, 12).map((name) => (
            <Badge key={name} label={name} tone="success" />
          ))}
          {state.loaded.length > 12 ? <Badge label={`+${state.loaded.length - 12}`} /> : null}
        </Row>
      ) : null}
    </Stack>
  );
}
