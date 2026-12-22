// happy-dom has no checkVisibility(). This covers the parts the tests need; real browsers have it.
if (!('checkVisibility' in Element.prototype)) {
  Object.defineProperty(Element.prototype, 'checkVisibility', {
    value(this: Element): boolean {
      if (getComputedStyle(this).visibility !== 'visible' && getComputedStyle(this).visibility) return false;
      for (let el: Element | null = this; el; el = el.parentElement) {
        if (getComputedStyle(el).display === 'none') return false;
      }
      return true;
    },
  });
}
