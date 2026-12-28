import { Redirect, useLocalSearchParams } from "expo-router";
import { WhoSeesScreen } from "@/features/shared/WhoSees";
import { wikiSlugOf } from "@/features/wiki/logic";

/** "Quem vê" a wiki page (`?slug=`). */
export default function WhoSeesRoute() {
  const page = wikiSlugOf(useLocalSearchParams<{ slug?: string }>().slug);
  return page === null ? <Redirect href="/wiki" /> : <WhoSeesScreen slug={page} />;
}
