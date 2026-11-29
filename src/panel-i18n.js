'use strict';

/* Run after the dialog markup and before its script reads default labels. */
const panelLanguage = window.panelLocale?.language || 'en';
const t = window.panelLocale?.translate || (message => message);

if (panelLanguage !== 'en') {
  document.documentElement.lang = panelLanguage;
  for (const element of document.querySelectorAll('[data-i18n]')) {
    element.textContent = t(element.textContent.trim().replace(/\s+/g, ' '));
  }
  for (const element of document.querySelectorAll('[data-i18n-title]')) {
    element.title = t(element.title);
  }
}
