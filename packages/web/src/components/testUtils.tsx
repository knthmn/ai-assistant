import "@testing-library/jest-dom/vitest";
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach } from "vite-plus/test";

const i18n = setupI18n({
  locale: "en",
  messages: { en: {} },
});

export const ComponentTestingProvider = ({
  children,
}: {
  children: ReactNode;
}) => {
  return <I18nProvider i18n={i18n}>{children}</I18nProvider>;
};

afterEach(() => {
  cleanup();
});

export async function chooseOption(label: string, option: RegExp | string) {
  fireEvent.click(screen.getByRole("combobox", { name: label }));
  const item = await screen.findByRole("option", { name: option });
  fireEvent.pointerDown(item);
  fireEvent.click(item);
}
