const key = 'scoreboard-language';
export let language = 'en';
try {
  language = supportedLanguage(localStorage.getItem(key)) || 'en';
} catch {
  // A language can still be selected for this session.
}

export function supportedLanguage(value) {
  return ['en', 'sk', 'uk'].includes(value) ? value : null;
}

export function locale() {
  return t('sk-SK', 'en-GB', 'uk-UA');
}

export function t(sk, en, uk = en) {
  return language === 'sk' ? sk : language === 'uk' ? uk : en;
}

export function setLanguage(next) {
  language = supportedLanguage(next) || 'en';
  try {
    localStorage.setItem(key, language);
  } catch {
    // Storage is optional.
  }
}

export function translatePage() {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll('[data-en]')) {
    if (!element.dataset.sk) element.dataset.sk = element.textContent.trim();
    element.textContent = t(element.dataset.sk, element.dataset.en, element.dataset.uk);
  }
  for (const element of document.querySelectorAll('[data-aria-en]')) {
    if (!element.dataset.ariaSk) element.dataset.ariaSk = element.getAttribute('aria-label');
    element.setAttribute('aria-label', t(element.dataset.ariaSk, element.dataset.ariaEn, element.dataset.ariaUk));
  }
  for (const button of document.querySelectorAll('[data-language]')) {
    button.setAttribute('aria-pressed', String(button.dataset.language === language));
  }
}
