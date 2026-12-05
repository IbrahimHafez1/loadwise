import { settings } from './settings.js'; // expect: dependency-cycle

export const DEFAULT_LOCALE = 'en';
export const isRightToLeft = settings.locale === 'ar';
