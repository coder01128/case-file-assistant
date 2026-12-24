// Strip anything that looks like an API key (even a masked one) from text
// before it is printed or logged.
export const redact = (s) => String(s ?? '')
  .replace(/\b(sk|rk|pk)-[A-Za-z0-9_\-*]{6,}/g, '[redacted key]')
  .replace(/\bsb_(secret|publishable)_[A-Za-z0-9_\-*]+/g, '[redacted key]')
  .replace(/\beyJ[A-Za-z0-9_\-]{10,}\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/g, '[redacted token]');
