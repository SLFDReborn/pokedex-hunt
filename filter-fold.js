// On a phone a row of filter dropdowns can fill the whole screen. foldFilters() keeps the search box in view and tucks the other filters behind
// a "Filters" button that says how many of them are set. On wide screens the button is hidden and nothing is folded (see .filter-fold in style.css).
export function activeFilters(container) {
  let count = 0;
  for (const select of container.querySelectorAll('select')) if (select.selectedIndex > 0) count++;
  for (const value of container.querySelectorAll('.multiselect-value')) if (value.textContent.trim() && value.textContent.trim() !== 'Any') count++;
  for (const box of container.querySelectorAll('input[type=checkbox][data-default-checked]')) if (box.checked !== (box.dataset.defaultChecked === 'true')) count++;
  return count;
}

export function foldFilters(container) {
  if (!container || container.dataset.folded) return null;
  container.dataset.folded = 'true';
  container.classList.add('filter-fold');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary filter-toggle';
  button.setAttribute('aria-expanded', 'false');
  const search = container.querySelector(':scope > input[type=search]');
  if (search) search.after(button); else container.prepend(button);
  const update = () => {
    const count = activeFilters(container), open = container.classList.contains('filter-open');
    button.setAttribute('aria-expanded', String(open));
    const text = `${open ? '▴' : '▾'} Filters${count ? ` (${count})` : ''}`;
    if (button.textContent !== text) button.textContent = text;
  };
  button.addEventListener('click', () => { container.classList.toggle('filter-open'); update(); });
  container.addEventListener('input', update);
  container.addEventListener('change', update);
  new MutationObserver(update).observe(container, {childList: true, subtree: true, characterData: true});
  update();
  return {update};
}
