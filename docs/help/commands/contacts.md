---
title: Contacts
command: [contacts, contact-region]
related: [new-study, fixed-constraint, solve]
---

# Contacts

Set how touching component faces hold together in an assembly study.

Simulation application > Home tab > Loads and Conditions group. Needs an assembly.

![A contact pair of two components](shots/simulation-assembly/assembly-contact-pair.png)

## Contacts

Finds faces of different bodies that touch, and bonds them. **Automatic Detection**: **Tolerance Value**, the largest gap in mm that counts as touching, above 0, 0.01 by default.

## Contact Region

Sets one pair by hand.

- **Contact**: **Select Face**, one side.
- **Target**: **Select Face**, the other side.
- **Definition**: **Type** Bonded (glued) or Frictionless (free to slide and part, not to pass through). Frictionless is for linear statics studies only.

A region found by Contacts opens on its Definition only.
