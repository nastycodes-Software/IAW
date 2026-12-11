# ADR 0005 – Permission policy outside the model

**Status:** accepted

**Decision.** Each action is classified from page facts gathered in a preflight: submit buttons, form contents, password and payment fields, button text in English and German, and navigation targets. The classification maps to risk categories. A deterministic `decide()` applies the user's autonomy settings. Purchases, payments and credentials are always confirmed. Facts only ever *raise* caution.

**Consequences.** Prompt injection cannot disable confirmations. False positives are possible: they cost one extra click and are tuned to avoid common cases such as newsletter checkboxes and search forms.
