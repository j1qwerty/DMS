const DEFAULT_RETURN_PATH = '/files';
const INTERNAL_BASE = new URL('https://recordroom.invalid');

type RouterLocation = Pick<Location, 'pathname' | 'search' | 'hash'>;

function containsControlCharacter(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code <= 0x1f || code === 0x7f;
  });
}

/** Keeps login redirects on this app and preserves a valid internal URL. */
export function safeReturnPath(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.includes('\\') ||
    containsControlCharacter(value)
  ) {
    return DEFAULT_RETURN_PATH;
  }

  try {
    const target = new URL(value, INTERNAL_BASE);
    if (target.origin !== INTERNAL_BASE.origin || target.pathname.startsWith('//'))
      return DEFAULT_RETURN_PATH;
    return `${target.pathname}${target.search}${target.hash}`;
  } catch {
    return DEFAULT_RETURN_PATH;
  }
}

/** Captures the complete in-app location before a signed-out route redirects to login. */
export function returnPathFromLocation(location: RouterLocation): string {
  return safeReturnPath(`${location.pathname}${location.search}${location.hash}`);
}
