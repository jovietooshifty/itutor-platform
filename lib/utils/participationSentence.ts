/**
 * What a tutor's participation answer means, said to the parent as a sentence
 * about their child. "Participation: Yes" on its own does not say what was
 * asked or who it is about. The codes are the four the tutor chooses from
 * (lib/server/feedbackReports PARTICIPATION_VALUES).
 */
export function participationSentence(code: string | null | undefined, childFirstName: string, fallback: string): string {
  const name = childFirstName.trim() || 'Your child';
  switch (code) {
    case 'yes':
      return `${name} does participate in class.`;
    case 'occasionally':
      return `${name} occasionally participates in class.`;
    case 'not_often':
      return `${name} does not often participate in class.`;
    case 'never_recall':
      return `The tutor can’t recall ${name} ever participating in class.`;
    default:
      return fallback;
  }
}
