// Hover text in the app's own look. Every element's `title` is moved to
// `data-tip` the first time the pointer meets it, so the system's plain
// tooltip never shows, and one box shows it beside the pointer instead.

const DELAY = 450;
/** Pixels between the pointer and the box, and the box and the window's edge. */
const GAP = 14;
const EDGE = 8;

export function styledTips(): void {
  const box = document.createElement("div");
  box.className = "tip";
  box.setAttribute("role", "tooltip");
  document.body.append(box);
  let on: HTMLElement | null = null;
  let timer = 0;
  let x = 0;
  let y = 0;

  const hide = () => {
    clearTimeout(timer);
    box.classList.remove("shown");
  };
  const show = () => {
    if (!on?.dataset.tip) return;
    box.textContent = on.dataset.tip;
    const { width, height } = box.getBoundingClientRect();
    const left = Math.max(EDGE, Math.min(x + GAP, innerWidth - width - EDGE));
    const below = y + GAP + height <= innerHeight - EDGE;
    box.style.translate = `${left}px ${below ? y + GAP : Math.max(EDGE, y - GAP - height)}px`;
    box.classList.add("shown");
  };

  document.addEventListener("pointermove", (e) => {
    x = e.clientX;
    y = e.clientY;
  });
  document.addEventListener("pointerover", (e) => {
    const el = (e.target as Element).closest<HTMLElement>("[title], [data-tip]");
    if (el === on) return;
    hide();
    on = el;
    if (!el) return;
    if (el.title) {
      el.dataset.tip = el.title;
      el.removeAttribute("title");
    }
    timer = window.setTimeout(show, DELAY);
  });
  // A press or a scroll means the reader is busy with something else.
  document.addEventListener("pointerdown", hide);
  document.addEventListener("scroll", hide, true);
}
