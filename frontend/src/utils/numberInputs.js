const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;

function withoutLeadingZeros(text) {
  return text.replace(/^(-?)0+(?=\d)/, "$1");
}

export function trimLeadingZerosInNumberFields(root = document) {
  root.addEventListener(
    "input",
    (event) => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement) || field.type !== "number") return;
      const cleaned = withoutLeadingZeros(field.value);
      if (cleaned === field.value) return;

      setValue.call(field, cleaned);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    },
    true
  );
}
