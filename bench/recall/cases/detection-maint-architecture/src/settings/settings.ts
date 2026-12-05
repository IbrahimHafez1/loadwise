import { DEFAULT_LOCALE } from './locales.js';
import { themeFor } from './themes.js'; // clean: dependency-cycle

export const settings = (() => {
  const supported = [DEFAULT_LOCALE, 'ar'];
  const requested = process.env.APP_LOCALE ?? '';
  return { locale: supported.includes(requested) ? requested : supported[0], theme: 'light' };
})();

export const resolveTheme = () => themeFor(settings.locale);
