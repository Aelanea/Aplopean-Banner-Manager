# Aplopean Banner Manager 2.1.1

Aplopean Banner Manager is a Game Master workspace for assigning and maintaining custom banner images for World, Module and System compendiums in Foundry Virtual Tabletop.

## Installation

1. Install the module ZIP through Foundry's module installation workflow, or extract it into `Data/modules/aplopean-banner-manager/`.
2. Enable **Aplopean Banner Manager** in the world's Manage Modules screen.
3. Open **Configure Settings → Module Settings → Aplopean Banner Manager → Open Banner Manager** as a Game Master.

## Assigning banners

- Enter an image path directly, use Foundry's native ApplicationV2 FilePicker, or drop a file onto the path field.
- A dropped file assigns the established expected world path `worlds/<world-id>/banners/<filename>`; it does not upload or copy the file.
- Preview changes appear before saving. Thumbnails load from the saved/current path and show an unavailable-image fallback if the file cannot be loaded.
- Use Reset to remove the custom banner assignment.
- Save Changes applies saved values to runtime pack metadata and refreshes the Compendium Directory.

## Classification

Each compendium can use Automatic, World, Module or System classification. Automatic classification reads `pack.metadata.packageType`. Manual overrides affect only the manager's categorization and do not rewrite Foundry package metadata.

## Search, filters and bulk actions

Search by compendium name or identifier and available metadata. Filter by category, banner status and automatic/manual classification. Sort by name, category or configuration status. Switch between grid and list layouts. Select visible cards to assign one banner, change classification, or reset selected banner assignments. Selection is retained when the active filter changes; Clear Selection removes all selected entries. Bulk reset asks for confirmation.

Filtered-out cards remain in the DOM and are included when saving, so search and filters do not delete hidden values.

## Banner Library

Save an existing image path as a reusable reference from a compendium card. Choose a saved reference from another card to apply the same path. Removing a library reference does not remove any compendium's existing assignment. The library stores references only; it does not upload, move or copy image files.

