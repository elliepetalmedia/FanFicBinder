import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import test, { after } from "node:test";
import { installUnsavedChangesNavigationGuard } from "../client/src/lib/unsavedChangesNavigation";

const { window } = new JSDOM("", { url: "https://example.test/tools/epub-metadata-editor/" });
Object.assign(globalThis, {
  window,
  document: window.document,
  location: window.location,
  history: window.history,
  Element: window.Element,
});
after(() => window.close());

test("cancelling a keyboard-style internal link click keeps the editor route", () => {
  window.history.replaceState({ page: "editor" }, "", "/tools/epub-metadata-editor/");
  document.body.innerHTML = '<a href="/tools/"><span>Tools</span></a>';
  const removeGuard = installUnsavedChangesNavigationGuard(() => true, () => false);
  const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0, detail: 0 });
  document.querySelector("span")!.dispatchEvent(event);

  assert.equal(event.defaultPrevented, true);
  assert.equal(location.pathname, "/tools/epub-metadata-editor/");
  removeGuard();
});

test("cancelling supported back and forward traversals leaves the current entry untouched", () => {
  window.history.replaceState({ page: "editor" }, "", "/tools/epub-metadata-editor/");
  const initialLength = window.history.length;
  const originalNavigation = Object.getOwnPropertyDescriptor(window, "navigation");
  const navigation = new window.EventTarget();
  Object.defineProperty(window, "navigation", { configurable: true, value: navigation });
  const removeGuard = installUnsavedChangesNavigationGuard(() => true, () => false);
  try {
    for (const direction of ["back", "forward"]) {
      const event = new window.Event("navigate", { cancelable: true }) as Event & { canIntercept: boolean; navigationType: string };
      Object.defineProperties(event, {
        canIntercept: { value: true },
        navigationType: { value: "traverse" },
        destination: { value: { url: `https://example.test/${direction}/` } },
      });
      navigation.dispatchEvent(event);
      assert.equal(event.defaultPrevented, true);
    }
    const push = new window.Event("navigate", { cancelable: true });
    Object.defineProperties(push, { canIntercept: { value: true }, navigationType: { value: "push" } });
    navigation.dispatchEvent(push);
    assert.equal(push.defaultPrevented, false, "A link already checked by the capture handler is not checked twice");
    assert.equal(location.pathname, "/tools/epub-metadata-editor/");
    assert.equal(window.history.length, initialLength);
  } finally {
    removeGuard();
    if (originalNavigation) Object.defineProperty(window, "navigation", originalNavigation);
    else delete (window as Window & { navigation?: EventTarget }).navigation;
  }
});

test("confirmed internal navigation is allowed", () => {
  window.history.replaceState({ page: "editor" }, "", "/tools/epub-metadata-editor/");
  document.body.innerHTML = '<a href="/tools/"><span>Tools</span></a>';
  const removeGuard = installUnsavedChangesNavigationGuard(() => true, () => true);
  const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  document.querySelector("span")!.dispatchEvent(event);

  assert.equal(event.defaultPrevented, false);
  removeGuard();
});

test("can leave internal clicks to a caller that already gates navigation", () => {
  document.body.innerHTML = '<a href="/tools/"><span>Tools</span></a>';
  const removeGuard = installUnsavedChangesNavigationGuard(() => true, () => false, { guardInternalLinks: false });
  const event = new window.MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
  document.querySelector("span")!.dispatchEvent(event);

  assert.equal(event.defaultPrevented, false);
  removeGuard();
});
