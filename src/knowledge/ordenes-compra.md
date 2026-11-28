# Process knowledge: purchase orders

## Input package

Each purchase arrives by email with: the purchase request (Excel normalized to `solicitud.json`), the supplier quote (`cotizacion.txt`), the leader's approval email (`aprobacion.json`) and, for retroactive purchases, the invoice (`factura.txt`).

## Master data

| Master | Used for |
|---|---|
| Suppliers (proveedores) | Supplier existence and status (RC1); default payment terms and VAT code (RC6, RC7). |
| Cost centers (centros de costo) | Valid sub-areas (RC4); approvers and their limit (RC2, RC3). |
| VAT codes (indicadores de IVA) | Valid codes (C0 exempt, C1 19 %, C2 5 %). |
| Payment terms (condiciones de pago) | Valid codes (Z000, Z015, Z030, Z060). |

## Control rules

| # | Rule | Effect |
|---|---|---|
| RC1 | The supplier exists (by NIT; without NIT, by normalized name) and is active. | Block |
| RC2 | The approval exists, contains "Aprobado" and comes from an approver of the cost center. | Block |
| RC3 | `valor_total` ≤ the approver's limit in that cost center. Evaluated only if RC2 identified the approver. | Block |
| RC4 | The sub-area belongs to the cost center. | Block |
| RC5 | Quote vs request difference ≤ 2 % of the request value. No quote: confirmation. | Confirmation |
| RC6 | Missing VAT code: derived from the supplier. | Confirmation + derived |
| RC7 | Missing payment terms: derived from the supplier. | Derived, informative only |
| RC8 | Invoice dated before the request: retroactive PO. | Confirmation + flag in control log |
| RC9 | Approval date ≥ request date. | Confirmation |
| RC10 | `cantidad × valor_unitario = valor_total` (± 1). | Block |

## Suggested action per block

| Rule | Suggested action for the analyst |
|---|---|
| RC1 | Request the supplier's registration in SAP or switch to an approved supplier. If inactive, check with purchasing. |
| RC2 | Request approval from an approver of the cost center, or verify the request's cost center is correct. |
| RC3 | Escalate to an approver with a sufficient limit in the cost center. |
| RC4 | Correct the sub-area with the requester. |
| RC10 | Ask the requester to correct quantity, unit price or total. |

## Supplier name normalization (no NIT)

Remove accents, case and punctuation, then trailing legal-entity suffixes: `sas`, `sa`, `ltda`, `limitada`, `sca`, `scs`, `eu`, `bic`, `s en c`. The match must be exact after normalization; more than one candidate is a block.

## Retroactive POs

A PO is retroactive when the invoice arrived before the request: the quote and prior approval were skipped. It may be created with confirmation, but it is flagged `retroactiva = true` in `out/control.csv` so management can measure the deviation.
