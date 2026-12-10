const isUrlRegExp = new RegExp(
  '^((https?|ftps?|mailto|rtsp|mms)?://)?' + // user:pass@
  `(([0-9a-z_!~*'().&=+$%-]+:)?[0-9a-z_!~*'().&=+$%-]*@)?` +
  '(' +
  '(\\d{1,3}\\.){3}\\d{1,3}' + // ip
  '|' +
  '([0-9a-z_-]+\\.)*' + // sub-domain: www.
  '[0-9a-z](?:[0-9a-z_-]{0,61}[0-9a-z])?\\.' + // domain-name
  // tld - https://tools.ietf.org/id/draft-liman-tld-names-00.html#rfc.section.2
  '([a-z]{2,61}|xn--[0-9a-z][0-9a-z-]{0,61}[0-9a-z])' +
  ')' + // top level domain.
  '(:[0-9]{1,5})?' + // port
  `([/?#][0-9a-z_!~*'().;:@&=+$,%/?#-]*)?$`, // path
  'i'
)

/**
 * Determines whether the string is a valid url.
 */
export function isUrl(str: string): boolean {
  return !!(str && isUrlRegExp.test(str))
}
