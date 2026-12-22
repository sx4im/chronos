import { useLayoutEffect, useState, type JSX } from "react";

type Theme = "system" | "light" | "dark";
const THEME_KEY = "chronos-inspector-theme";

function initialTheme(): Theme {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === "light" || value === "dark") return value;
  } catch {
    // Storage can be unavailable in an embedded or private browser.
  }
  return "system";
}

export function ThemeSelect(): JSX.Element {
  const [theme, setTheme] = useState(initialTheme);

  useLayoutEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    function applyTheme(): void {
      const effective = theme === "system" ? (media.matches ? "dark" : "light") : theme;
      const root = document.documentElement;
      root.dataset.theme = effective;
      const color = getComputedStyle(root).getPropertyValue("--page").trim();
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
    }
    applyTheme();
    if (theme !== "system") return;
    media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [theme]);

  function changeTheme(value: Theme): void {
    setTheme(value);
    try {
      if (value === "system") localStorage.removeItem(THEME_KEY);
      else localStorage.setItem(THEME_KEY, value);
    } catch {
      // The selection still applies to the current tab.
    }
  }

  return (
    <label className="theme-picker" title="Color theme">
      <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
        <circle cx="10" cy="10" r="7.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10 2.5a7.5 7.5 0 0 0 0 15Z" fill="currentColor" />
      </svg>
      <select aria-label="Color theme" value={theme} onChange={(e) => changeTheme(e.target.value as Theme)}>
        <option value="system">System</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>
    </label>
  );
}
