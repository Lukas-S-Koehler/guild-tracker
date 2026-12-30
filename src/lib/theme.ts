/**
 * Site colour theme. Dark is the default; light is opt-in and stored per browser.
 * <html> carries class "dark" for dark mode; removing it switches every CSS token to the light palette.
 */
export type Theme = 'dark' | 'light';

export const THEME_STORAGE_KEY = 'dg-theme';

const THEME_COLOR: Record<Theme, string> = { dark: '#080d1a', light: '#f6f8fc' };

/**
 * Runs inline in <head> before paint so a light-mode visitor never sees a dark flash.
 * Kept as a plain string: it must not depend on any bundle.
 */
export const THEME_INIT_SCRIPT = `(function(){try{if(localStorage.getItem('${THEME_STORAGE_KEY}')==='light'){var d=document.documentElement;d.classList.remove('dark');d.style.colorScheme='light';}}catch(e){}})();`;

export function readTheme(): Theme {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
  try {
    if (theme === 'light') localStorage.setItem(THEME_STORAGE_KEY, 'light');
    else localStorage.removeItem(THEME_STORAGE_KEY);
  } catch {
    /* storage blocked: theme still applies for this page view */
  }
}
