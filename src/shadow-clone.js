const OWN_HOST = 'MARGIN-SIDEBAR';

/**
 * Return an element's shadow root, closed ones included where the browser lets an extension read them.
 * @param {Element} element
 * @returns {ShadowRoot | null}
 */
export function shadowRootOf (element) {
  try {
    return element.openOrClosedShadowRoot ?? globalThis.chrome?.dom?.openOrClosedShadowRoot?.(element) ?? element.shadowRoot;
  } catch {
    return element.shadowRoot;
  }
}

/**
 * Deep-clone a node as the page renders it: shadow roots replace their host's children and slots take their assigned nodes.
 * Margin's own overlay host is dropped, and so is any element `keep` rejects.
 * @param {Node} node
 * @param {(element: Element) => boolean} [keep]
 * @returns {Node | null}
 */
export function composedClone (node, keep = () => true) {
  if (node.nodeType !== Node.ELEMENT_NODE) {
    return node.nodeType === Node.TEXT_NODE || node.nodeType === Node.CDATA_SECTION_NODE ? node.cloneNode(false) : null;
  }
  if (node.tagName === OWN_HOST || !keep(node)) {
    return null;
  }
  if (node.tagName === 'SLOT' && node.getRootNode() instanceof ShadowRoot) {
    const assigned = node.assignedNodes();
    const fragment = document.createDocumentFragment();
    appendClones(fragment, assigned.length ? assigned : node.childNodes, keep);

    return fragment;
  }
  const copy = node.cloneNode(false);
  appendClones(copy, (shadowRootOf(node) ?? node).childNodes, keep);

  return copy;
}

/**
 * Append the composed clone of each node to a parent.
 * @param {Node} parent
 * @param {Iterable<Node>} nodes
 * @param {(element: Element) => boolean} keep
 */
function appendClones (parent, nodes, keep) {
  for (const child of nodes) {
    const copy = composedClone(child, keep);
    if (copy) {
      parent.append(copy);
    }
  }
}

/**
 * Clone a document with every shadow root flattened into its host, for Readability to parse.
 * A shallow document clone keeps the page URL, so Readability still resolves relative links.
 * @param {Document} doc
 * @returns {Document}
 */
export function composedDocument (doc) {
  const copy = doc.cloneNode(false);
  copy.append(copy.adoptNode(composedClone(doc.documentElement)));

  return copy;
}
