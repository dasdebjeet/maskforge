import { useEffect, type ReactNode } from "react";

/**
 * MaskForge uses a single dark appearance. Keeping this provider ensures the
 * document theme is applied consistently across dashboard and standalone routes.
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    document.documentElement.dataset.theme = "dark";
    document.documentElement.style.colorScheme = "dark";
  }, []);

  return <>{children}</>;
}
