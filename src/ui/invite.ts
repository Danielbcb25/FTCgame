/**
 * WHAT A LINK SOMEBODY SENT IS INVITING THIS TAB TO. Read once as the app loads (`App.tsx` imports
 * it): the router tidies the address bar long before a lazy screen could look.
 */
const param = (k: string): string => (typeof location === 'undefined' ? '' : (new URLSearchParams(location.search).get(k) ?? ''));

/** a P2P room (`OnlineHub.tsx`) */
export const INVITED_ROOM = param('sala');
/** a P2P group (`GroupPanel.tsx`) */
export const INVITED_GROUP = param('grupo');
