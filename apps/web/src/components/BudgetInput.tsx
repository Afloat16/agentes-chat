import { usdSign } from "@agenteschat/client/lib/format";
import { readBudget } from "@agenteschat/client/lib/new-agent";
import { AffixInput } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/lib/toast";

/**
 * A monthly budget typed where it shows, in dollars: saved when the field is left or on Enter, empty for none. `save`
 * says its own error.
 */
export function BudgetInput({
  label,
  saved,
  pending,
  placeholder,
  size,
  className,
  save,
}: {
  label: string;
  saved: number | null;
  /** The amount on its way while a save is; undefined: none is. */
  pending?: number | null;
  placeholder?: string;
  size?: "md" | "sm";
  className?: string;
  save: (amount: number | null) => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  // Only what is typed here and not saved yet: an untouched field follows the saved budget.
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (saved === null ? "" : String(saved));
  const leave = () => {
    const { amount, invalid } = readBudget(text);
    // Undone back to the saved amount while a save is on its way, that amount goes too. First: a saved 0 left as it is
    // is no mistake.
    if (amount === (pending === undefined ? saved : pending)) {
      if (pending === undefined) setDraft(null);
      return;
    }
    if (invalid) return toast.show(t("agent.budgetInvalid"), "error");
    save(amount).then(
      () => setDraft((now) => (now === draft ? null : now)),
      () => {},
    );
  };
  return (
    <AffixInput
      aria-label={label}
      prefix={usdSign(i18n.language)}
      inputMode="decimal"
      size={size}
      className={className}
      value={text}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={leave}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}
