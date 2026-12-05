import { settings } from './settings.js'; // clean: dependency-cycle

export const themeFor = function (locale: string): string {
  return locale === 'ar' ? 'rtl-light' : settings.theme;
};
