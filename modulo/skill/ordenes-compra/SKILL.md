---
name: ordenes-compra
description: Periferia's purchase order process - master data, control rules RC1-RC10, retroactive POs and how the PO maps to SAP. Use when preparing, validating or explaining a purchase order.
---

# Process knowledge: purchase orders at Periferia

## The process

Each purchase reaches administration by email with three pieces: the purchase request (an Excel, normalized here to `solicitud.json`), the supplier quote (`cotizacion.txt`) and the leader's approval email (`aprobacion.json`). Sometimes the invoice (`factura.txt`) is already attached. The analyst used to type supplier, description, cost center and sub-area, amount, VAT code, approver and payment terms into SAP by hand, and attach the approval email as a PDF. The agent prepares that same PO, validates it and creates it in a simulated SAP.

## Master data

| Master | What it is | Used for |
|---|---|---|
| Suppliers (`proveedores.json`) | Approved vendors registered in SAP: SAP code, NIT (Colombian tax ID), legal name, default payment terms, default VAT code, active flag. | RC1 (the supplier exists and is active); RC6 and RC7 (defaults when the request omits them). |
| Cost centers (`centros-costo.json`) | Budget units, each with its valid sub-areas and its approvers, each approver with a spending limit (`tope`) for that cost center. | RC2 (who may approve), RC3 (up to what amount), RC4 (valid sub-areas). |
| VAT codes (`indicadores-iva.json`) | SAP tax codes: C0 exempt, C1 19 %, C2 5 %. | VAT code of the PO line. |
| Payment terms (`condiciones-pago.json`) | SAP payment term codes: Z000 immediate, Z015, Z030 and Z060 days from invoice date. | Payment terms of the PO. |

## Control rules

| # | What it checks | Why | Effect |
|---|---|---|---|
| RC1 | The supplier exists in the master (by NIT; without NIT, by normalized name) and is active. | A PO to an unregistered or inactive vendor cannot be paid. | Block |
| RC2 | The approval email exists, contains "Aprobado", and its sender is an approver of the request's cost center. | Only the cost center's leaders can commit its budget. | Block |
| RC3 | The total is within the sender's limit for that cost center. Evaluated only when RC2 identified the approver. | Approval authority is capped by amount. | Block |
| RC4 | The sub-area belongs to the cost center. | A wrong cost assignment is only corrected at accounting close. | Block |
| RC5 | Quote total vs request total differ by at most 2 % of the request. Missing quote also asks. | The approved amount must match what the supplier will charge. | Confirmation |
| RC6 | The request has no VAT code: it is taken from the supplier master. | The tax code changes the cost; a human must accept the default. | Confirmation + derived value |
| RC7 | The request has no payment terms: they are taken from the supplier master. | The agreed terms with that vendor apply. | Derived value, informative only |
| RC8 | The invoice is dated before the request: the PO is retroactive. | See below. | Confirmation + flag in the control log |
| RC9 | The approval is dated on or after the request. | An approval older than the request may belong to another purchase. | Confirmation |
| RC10 | `cantidad × valor_unitario` equals `valor_total` (± 1). | An inconsistent request cannot be trusted. | Block |

Blocks prevent creating the PO. Confirmations allow creating it only after the analyst explicitly confirms. Derived values are completed from master data and must be reported.

## Retroactive POs and why they are measured

A PO is retroactive when the invoice arrived before the purchase request: the purchase happened first and the PO was created afterwards to be able to register the invoice, skipping the quote and the prior approval. This is a known deviation in Periferia's current process. Management wants to know what share of POs are retroactive, so every retroactive PO is created only with explicit confirmation and is flagged `retroactiva = true` in `out/control.csv`. Whether to tolerate or reject them is a policy decision outside the agent: the agent measures them.

## The PO in SAP

Company code and purchasing organization are always `1000`. Each request becomes one PO line (position 10). The short description is limited to 40 characters by SAP; the full text is kept in the traceability file. The approval email is attached as evidence with its sha256 hash.
