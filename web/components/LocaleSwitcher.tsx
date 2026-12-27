"use client";

import { setLocale, useLocale, type Locale } from "@/lib/i18n";

export default function LocaleSwitcher() {
  const locale = useLocale();

  return (
    <select
      data-testid="locale-switcher"
      aria-label="Language"
      value={locale}
      onChange={(event) => setLocale(event.target.value as Locale)}
      className="h-9 rounded-lg border border-line/20 bg-raised/50 px-2 text-xs font-medium text-muted hover:text-ink [color-scheme:dark]"
    >
      <option value="en">English</option>
      <option value="es">Español</option>
      <option value="de">Deutsch</option>
      <option value="fr">Français</option>
    </select>
  );
}
