// Fallback card for an unpatched Pi Web, which ignores the claim's frameUrl: it cannot frame the
// dashboard (the card has no network), so it says where the live browser is.

type Card = { el: HTMLElement; props: { session?: string; port?: number } | undefined; cancel(): boolean };

export default function browserPanelCard(card: Card) {
  const root = document.createElement("div");
  root.style.cssText = "padding:16px;font:13px/1.5 system-ui,sans-serif;color:var(--text)";
  const draw = (props: Card["props"]) => {
    root.textContent = `Browser ${props?.session ?? ""} is running. This Pi Web cannot frame its live view; open agent-browser's dashboard on this host instead.`;
  };
  draw(card.props);
  card.el.appendChild(root);
  return { update(next: Card) { draw(next.props); }, dispose() {} };
}
