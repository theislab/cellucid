/**
 * The Session panel's "Open…" button and its File… / Folder… menu, as
 * plain objects for the dataset connection contracts: what
 * `initDatasetConnections` reads from `dom` (`userDataOpenBtn`,
 * `userDataOpenMenu`, `userDataFileItem`, `userDataFolderItem`,
 * `userDataFileInput`, `userDataFolderInput`). `activate()` on an item clicks
 * it, which its menu hears as in a page, and opens that item's file input.
 */
function createFakeDocument() {
  return {
    activeElement: null,
    addEventListener() {},
  };
}

/** `hidden`: the menu waits hidden; its button and items are shown. `within`: the element that holds this one. */
function createElement(ownerDocument, { hidden = false, within = null } = {}) {
  const listeners = new Map();
  return {
    disabled: false,
    hidden,
    ownerDocument,
    within,
    listeners,
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    setAttribute() {},
    getAttribute() {
      return null;
    },
    scrollIntoView() {},
    contains(node) {
      for (let each = node; each; each = each.within) if (each === this) return true;
      return false;
    },
    focus() {
      ownerDocument.activeElement = this;
    },
    activate() {
      for (let each = this; each; each = each.within) each.listeners.get('click')?.({ target: this });
    },
  };
}

function createInput() {
  const listeners = new Map();
  return {
    disabled: false,
    value: '',
    addEventListener(type, listener) {
      listeners.set(type, listener);
    },
    click() {},
  };
}

/**
 * @param {{fileInput?: Object, folderInput?: Object}} [inputs] - The two file
 *   inputs; a plain one stands in for an input the test does not use.
 */
export function createOpenMenuDom({ fileInput = createInput(), folderInput = createInput() } = {}) {
  const ownerDocument = createFakeDocument();
  const menu = createElement(ownerDocument, { hidden: true });
  return {
    userDataOpenBtn: createElement(ownerDocument),
    userDataOpenMenu: menu,
    userDataFileItem: createElement(ownerDocument, { within: menu }),
    userDataFolderItem: createElement(ownerDocument, { within: menu }),
    userDataFileInput: fileInput,
    userDataFolderInput: folderInput,
  };
}
