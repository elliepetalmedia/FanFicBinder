export function installUnsavedChangesNavigationGuard(
  isDirty: () => boolean,
  confirmNavigation: () => boolean,
  options: { guardInternalLinks?: boolean } = {},
): () => void {
  const navigationApi = (window as Window & {
    navigation?: EventTarget;
  }).navigation;

  const handleInternalClick = (event: MouseEvent) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!(event.target instanceof Element)) return;

    const anchor = event.target.closest<HTMLAnchorElement>("a[href]");
    if (!anchor || anchor.hasAttribute("download") || (anchor.target && anchor.target !== "_self")) return;

    const target = new URL(anchor.href, location.href);
    const currentUrl = `${location.pathname}${location.search}${location.hash}`;
    if (target.origin !== location.origin || `${target.pathname}${target.search}${target.hash}` === currentUrl) return;
    if (!isDirty() || confirmNavigation()) return;

    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const handleNavigation = (event: Event) => {
    const navigateEvent = event as Event & { canIntercept?: boolean; navigationType?: string };
    if (navigateEvent.navigationType !== "traverse" || !event.cancelable
      || navigateEvent.canIntercept === false || !isDirty() || confirmNavigation()) return;
    event.preventDefault();
  };

  if (options.guardInternalLinks !== false) {
    document.addEventListener("click", handleInternalClick, true);
  }
  navigationApi?.addEventListener("navigate", handleNavigation);

  return () => {
    if (options.guardInternalLinks !== false) {
      document.removeEventListener("click", handleInternalClick, true);
    }
    navigationApi?.removeEventListener("navigate", handleNavigation);
  };
}
