"use client";

import { useActionState } from "react";
import { Icon } from "../../../_components/icons";
import { BUTTON_PRIMARY } from "../../../_components/ui";
import { addCard, type CardActionState } from "../actions";

const IDLE: CardActionState = { status: "idle" };

export function AddCard({ align = "end" }: { align?: "center" | "end" }) {
  const [state, action, isPending] = useActionState(addCard, IDLE);
  return (
    <form
      action={action}
      className={`flex flex-col gap-2 ${align === "end" ? "items-end" : "items-center"}`}
    >
      <button type="submit" disabled={isPending} className={BUTTON_PRIMARY}>
        <Icon name="plus" size={16} />
        {isPending ? "Adding card…" : "Add card"}
      </button>
      <p
        aria-live="polite"
        className={`text-[12px] ${state.status === "error" ? "text-problem" : "text-ink-muted"}`}
      >
        {state.status === "idle" ? null : state.message}
      </p>
    </form>
  );
}
