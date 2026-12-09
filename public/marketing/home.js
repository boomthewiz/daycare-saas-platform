const root = document.querySelector(".rj-marketing");
const menu = root.querySelector(".mk-menu-toggle");
const nav = root.querySelector("#mk-mobile-nav");
const mobileViewport = matchMedia("(max-width: 760px)");
function toggleMenu(open) {
  nav.hidden = !open;
  menu.setAttribute("aria-expanded", String(open));
  menu.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
}
menu.addEventListener("click", () => toggleMenu(nav.hidden));
nav.addEventListener("click", event => { if (event.target.closest("a")) toggleMenu(false); });
root.querySelector(".mk-header").addEventListener("keydown", event => {
  if (event.key === "Escape" && !nav.hidden) {
    event.preventDefault();
    toggleMenu(false);
    menu.focus();
  }
});
mobileViewport.addEventListener("change", event => { if (!event.matches) toggleMenu(false); });
const dialog = root.querySelector("dialog");
root.querySelector(".mk-preview-expand").addEventListener("click", () => dialog.showModal());
dialog.querySelector("button").addEventListener("click", () => dialog.close());
