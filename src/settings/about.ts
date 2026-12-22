// The About window: the version, which the main process passes in the address, and Escape to close.
const version = decodeURIComponent(location.hash.slice(1));
const el = document.getElementById("version");
if (el && /^[\w.+-]+$/.test(version)) el.textContent = `Version ${version}`;
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.close();
});
