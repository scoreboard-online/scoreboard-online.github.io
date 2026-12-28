const key = 'scoreboard-language';
export let language = 'en';
try {
  if (localStorage.getItem(key) === 'sk') language = 'sk';
} catch {
  // A language can still be selected for this session.
}

export function t(sk, en) {
  return language === 'sk' ? sk : en;
}

export function setLanguage(next) {
  language = next === 'sk' ? 'sk' : 'en';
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
    element.textContent = t(element.dataset.sk, element.dataset.en);
  }
  for (const element of document.querySelectorAll('[data-aria-en]')) {
    if (!element.dataset.ariaSk) element.dataset.ariaSk = element.getAttribute('aria-label');
    element.setAttribute('aria-label', t(element.dataset.ariaSk, element.dataset.ariaEn));
  }
  for (const button of document.querySelectorAll('[data-language]')) {
    button.setAttribute('aria-pressed', String(button.dataset.language === language));
  }
}
