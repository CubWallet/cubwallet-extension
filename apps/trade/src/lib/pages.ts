/** Flip to true to restore the Discover home page (`#/`). Components stay in the tree either way. */
export const SHOW_DISCOVER = false;
/** Flip to true to restore the Tokens list page (`#/tokens`). */
export const SHOW_TOKENS = false;

/** Landing hash when Discover is hidden. */
export const homeHref = (): string => (SHOW_DISCOVER ? '#/' : '#/swap');

/** Token-list hash, or Swap when the Tokens page is hidden. */
export const tokensHref = (): string => (SHOW_TOKENS ? '#/tokens' : '#/swap');
