// Loads the next batch when the "Show more" button scrolls near the viewport, so long card lists keep going while you scroll.
// The button stays as a fallback (and when IntersectionObserver is missing). `load` may return a promise; one load runs at a time.
export function autoLoadMore(button, load, margin = 800) {
  if (typeof IntersectionObserver === 'undefined') return;
  let busy = false;
  const check = entries => {
    if (busy || button.hidden || !entries.some(entry => entry.isIntersecting)) return;
    busy = true;
    Promise.resolve().then(load).catch(() => {}).finally(() => {
      busy = false;
      // Observing again reports the current state, so a list that is still too short to scroll keeps loading.
      observer.unobserve(button); observer.observe(button);
    });
  };
  const observer = new IntersectionObserver(check, {rootMargin: `0px 0px ${margin}px 0px`});
  observer.observe(button);
}
