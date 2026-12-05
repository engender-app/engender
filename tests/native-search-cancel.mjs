/** Whether every `type="search"` input under `root` has Chromium's own clear
    cross hidden. getComputedStyle cannot read the cross (asked for
    `::-webkit-search-cancel-button` it answers for the input itself), so
    this walks the rules the page loaded for one that sets `display: none`
    on that pseudo-element through a selector the input matches. Runs in the
    page: the screen contracts call it directly and the guards hand it to
    `page.evaluate`, so it uses nothing from its module.
    @param {ParentNode} [root]
    @returns {boolean} */
export function nativeSearchCancelHidden(root = document) {
  const pseudo = '::-webkit-search-cancel-button';
  /** @param {CSSRuleList} list @returns {CSSStyleRule[]} */
  const flatten = (list) =>
    [...list].flatMap((rule) =>
      rule instanceof CSSStyleRule ? [rule] : rule instanceof CSSGroupingRule ? flatten(rule.cssRules) : []
    );
  const hiding = [...document.styleSheets]
    .flatMap((sheet) => flatten(sheet.cssRules))
    .filter((rule) => rule.style.display === 'none')
    .flatMap((rule) => rule.selectorText.split(','))
    .map((selector) => selector.trim())
    .filter((selector) => selector.endsWith(pseudo))
    .map((selector) => selector.slice(0, -pseudo.length));
  const inputs = [...root.querySelectorAll('input[type="search"]')];
  return inputs.length > 0 && inputs.every((input) => hiding.some((selector) => input.matches(selector)));
}
