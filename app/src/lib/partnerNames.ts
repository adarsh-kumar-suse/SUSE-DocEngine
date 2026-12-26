const reserved = /^(?:custom|generic|default|common|references|adoc|images|media|build|templates?|manifest|con|prn|aux|nul|com[0-9]|lpt[0-9]|constructor|prototype)$/;

export function normalizePartnerName(value: string) {
  return value.trim().toLowerCase().replace(/ +/g, '-');
}

export function partnerNameError(slug: string) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 63) {
    return 'Use 1–63 letters or digits, with spaces or single hyphens between words.';
  }
  return reserved.test(slug) ? 'This name is reserved. Choose another partner name.' : '';
}

export function eligiblePartners<T extends { doctype: 'gs' | 'rc' | null; comingSoon: boolean }>(
  partners: T[], type: 'gs' | 'rc',
) {
  return partners.filter(p => !p.comingSoon && (p.doctype === null || p.doctype === type));
}
