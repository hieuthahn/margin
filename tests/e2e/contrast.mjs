/**
 * Measure the contrast of each matching element's text against what is painted behind it, opacity included.
 * @param {import('playwright-core').Frame} frame
 * @param {string} selector
 * @returns {Promise<Array<{ text: string, ratio: number }>>}
 */
export function textContrast (frame, selector, pseudo = null) {
  return frame.evaluate(([query, pseudoElement]) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const paint = canvas.getContext('2d', { willReadFrequently: true });
    const luminance = (channels) => {
      const [r, g, b] = channels.map((value) => {
        const unit = value / 255;

        return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
      });

      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const read = () => [...paint.getImageData(0, 0, 1, 1).data].slice(0, 3);
    const chain = (element) => {
      const list = [];
      for (let node = element; node; node = node.parentElement) {
        list.unshift(node);
      }

      return list;
    };

    return [...document.querySelectorAll(query)].map((element) => {
      const ancestors = chain(element);
      paint.globalAlpha = 1;
      paint.fillStyle = '#fff';
      paint.fillRect(0, 0, 1, 1);
      for (const node of ancestors) {
        paint.fillStyle = getComputedStyle(node).backgroundColor;
        paint.fillRect(0, 0, 1, 1);
      }
      const ground = read();
      const style = getComputedStyle(element, pseudoElement);
      paint.globalAlpha = ancestors.reduce((alpha, node) => alpha * Number(getComputedStyle(node).opacity), 1) * (pseudoElement ? Number(style.opacity) : 1);
      paint.fillStyle = style.color;
      paint.fillRect(0, 0, 1, 1);
      const ink = read();
      const [light, dark] = [luminance(ink), luminance(ground)].sort((left, right) => right - left);
      const label = pseudoElement === '::placeholder' ? element.getAttribute('placeholder') ?? '' : element.textContent;

      return { text: label.trim().slice(0, 40), ratio: Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100 };
    });
  }, [selector, pseudo]);
}
