# v3.18.1 — Clearer dropdowns and bot settings

Dropdowns in the workspace now look and behave like the rest of the form.

- Every dropdown has a line chevron with room beside it. Long values end in an ellipsis instead of running under the arrow, and hover and disabled states are visible. The colors follow the light and dark themes.
- The engine picker in advisor chat keeps the same chevron at its compact size.
- Reasoning effort shows words instead of codes: Low, Medium, High, Extra high (낮음, 보통, 높음, 최고 in Korean). Where the word differs from the code, the new-advisor dropdown adds the code in parentheses. Saved values are unchanged.
- The model list in the new-advisor form names the provider, as the edit form does.
- In Role skills, the Advisor filter sits next to its label instead of at the far edge.
- Required common skills stay readable. Only their switch is dimmed.

The macOS app embeds these pages. Rebuild with `bash todo/app/install-macos.sh` when upgrading an existing desktop installation.
