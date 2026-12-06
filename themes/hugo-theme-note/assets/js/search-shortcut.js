const searchInput = document.querySelector("#query");
const searchLink = document.querySelector("#site-search-link");

if (searchInput && location.hash === "#query") searchInput.focus();

document.addEventListener("keydown", event => {
  if (!event.ctrlKey || event.altKey || event.shiftKey || event.metaKey ||
      event.isComposing || event.key.toLowerCase() !== "k") return;

  event.preventDefault();
  if (event.repeat) return;
  if (searchInput) searchInput.focus();
  else location.assign(searchLink.href + "#query");
});
