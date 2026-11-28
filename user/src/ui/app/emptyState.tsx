import React from "react";

import { StateView } from "../kit";

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return <StateView icon="file-tray-outline" title={title} message={hint} />;
}
