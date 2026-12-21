export function revealFormErrors() {
  setTimeout(() => {
    const message = document.querySelector(".form-page .field-error");
    if (!message) {
      window.scrollTo(0, 0);
      return;
    }
    const field = message.closest(".form-field, .do-line") || message.parentElement;
    field.scrollIntoView({ block: "center" });
    const marked = field.querySelector(".input-error") || field;
    const input = marked.matches("input, textarea, select, button")
      ? marked
      : marked.querySelector("input:not([type='hidden']), textarea, select, button.select-trigger");
    input?.focus({ preventScroll: true });
  }, 0);
}
