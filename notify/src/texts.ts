// Every word a person reads from this service: the three emails and the pages behind their links,
// keyed by language. A language not here falls back to its first part (`pt-BR` to `pt`), then to
// English. `{app}`, `{link}`, `{stop}` and `{email}` are filled in where they stand; nothing else is.

export type Texts = {
  /** The confirmation message. */
  confirmSubject: string
  confirmBody: string
  /** The morning email. */
  newsSubject: string
  newsBody: string
  /** The waitlist's one email, when free face checks open again. */
  waitlistSubject: string
  waitlistBody: string
  /** The page a confirm link opens, its button, and what follows. */
  confirmTitle: string
  confirmAsk: string
  confirmButton: string
  confirmedTitle: string
  confirmedText: string
  /** The page a stop link opens, its button, and what follows. */
  stopTitle: string
  stopAsk: string
  stopButton: string
  stoppedTitle: string
  stoppedText: string
  /** A link that no longer works. */
  deadTitle: string
  deadText: string
}

export const TEXTS: Record<string, Texts> = {
  en: {
    confirmSubject: 'Confirm your email for Forest',
    confirmBody: [
      'Forest was asked to email {email} when there is news for you, at most once a morning.',
      '',
      'To confirm, open this link and press Confirm:',
      '{link}',
      '',
      'If you did not ask, ignore this email: nothing more is sent unless you confirm. The link works for 7 days.',
    ].join('\n'),
    newsSubject: 'You have news in Forest',
    newsBody: [
      'There is something new for you in Forest.',
      '',
      'Open Forest: {app}',
      '',
      'You get at most one of these emails a morning. To stop them: {stop}',
    ].join('\n'),
    waitlistSubject: 'Face checks are open again on Forest',
    waitlistBody: [
      'Face checks are open again on Forest: {app}',
      '',
      'You left this email when free face checks ran out. It is deleted once this message goes.',
    ].join('\n'),
    confirmTitle: 'Confirm your email',
    confirmAsk: 'Forest will email {email} at most once a morning, when there is news for you.',
    confirmButton: 'Confirm',
    confirmedTitle: 'Confirmed',
    confirmedText: 'Forest will email {email} at most once a morning, when there is news for you. You can close this page.',
    stopTitle: 'Stop these emails',
    stopAsk: 'Forest will stop emailing {email} and forget it.',
    stopButton: 'Stop emails',
    stoppedTitle: 'Stopped',
    stoppedText: 'Forest will not email {email} again unless you ask for it in the app. You can close this page.',
    deadTitle: 'This link no longer works',
    deadText: 'It is older than 7 days, a newer one was sent, or the email was removed. You can ask again in the Forest app.',
  },
}

/** The texts for a language, falling back to its first part, then to English. */
export function textsFor(lang: string): Texts {
  return TEXTS[lang] ?? TEXTS[lang.split('-')[0]!] ?? TEXTS.en!
}

/** A text with its `{name}`s filled in. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\{(app|link|stop|email)\}/g, (all, name: string) => values[name] ?? all)
}
