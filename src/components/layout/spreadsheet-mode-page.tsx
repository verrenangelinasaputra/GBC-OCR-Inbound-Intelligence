import { hasDatabase } from "@/lib/db";
import { isSheetOnlyMode } from "@/lib/config/app-mode";
import { AppShell } from "@/components/layout/app-shell";
import { SpreadsheetModeFallback } from "@/components/layout/spreadsheet-mode-fallback";

export function spreadsheetModeActive(): boolean {
  return isSheetOnlyMode() || !hasDatabase();
}

export function SpreadsheetModePage({ title }: { title: string }) {
  return (
    <AppShell title={title}>
      <SpreadsheetModeFallback moduleTitle={title} />
    </AppShell>
  );
}
