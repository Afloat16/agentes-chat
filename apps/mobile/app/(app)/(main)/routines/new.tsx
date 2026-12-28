import { useLocalSearchParams } from "expo-router";
import { RoutineForm } from "@/features/routines/RoutineForm";
import { isSafeId } from "@/features/shared/logic";

/**
 * "Nova rotina", pushed over Rotinas; `?edit=<id>` is "Editar rotina", `?agent=<id>` one already for that agent
 * (presentation set in `_layout`).
 */
export default function NewRoutineRoute() {
  const { edit, agent } = useLocalSearchParams<{ edit?: string; agent?: string }>();
  return <RoutineForm editId={isSafeId(edit) ? edit : null} forAgent={isSafeId(agent) ? agent : null} />;
}
