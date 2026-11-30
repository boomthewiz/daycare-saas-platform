const root = document.querySelector(".rj-marketing");
const menu = root.querySelector(".mk-menu-toggle");
const nav = document.createElement("nav");
nav.id = "mk-mobile-nav";
nav.className = "mk-mobile-nav";
nav.setAttribute("aria-label", "Mobile navigation");
nav.hidden = true;
root.querySelectorAll(".mk-header a:not([aria-label])").forEach(link => nav.append(link.cloneNode(true)));
root.querySelector(".mk-header").append(nav);
function toggleMenu(open) {
  nav.hidden = !open;
  menu.setAttribute("aria-expanded", String(open));
  menu.setAttribute("aria-label", open ? "Close navigation" : "Open navigation");
}
menu.addEventListener("click", () => toggleMenu(nav.hidden));
nav.addEventListener("click", event => { if (event.target.closest("a")) toggleMenu(false); });
const dialog = root.querySelector("dialog");
root.querySelector(".mk-preview-expand").addEventListener("click", () => dialog.showModal());
dialog.querySelector("button").addEventListener("click", () => dialog.close());
